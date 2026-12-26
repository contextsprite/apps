//! The testbox example stops when sent SIGTERM or SIGINT: a script that
//! starts it, reads its "address" and "code" lines, and then kills it does
//! not hang, and nothing of the box is left behind.

// The ring provider is what this crate already uses; "deprecated" is about
// post-quantum key exchange, which a local test has no need of.
#![allow(deprecated)]

use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::OnceLock;
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// Build the example and say where it is. `cargo test --test` does not
/// build examples, so without this the test would run an old binary or
/// none. Cargo names the file it built; nothing is guessed.
fn example() -> &'static Path {
    static BUILT: OnceLock<PathBuf> = OnceLock::new();
    BUILT.get_or_init(|| {
        let workspace = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let mut build = Command::new(env!("CARGO"));
        build.current_dir(workspace).args([
            "build",
            "--workspace",
            "--locked",
            "--example",
            "testbox",
            "--message-format=json",
        ]);
        if !cfg!(debug_assertions) {
            build.arg("--release");
        }
        let out = build.stderr(Stdio::inherit()).output().expect("run cargo build");
        assert!(out.status.success(), "building the testbox example failed");
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
            .filter(|msg| msg["reason"] == "compiler-artifact" && msg["target"]["name"] == "testbox")
            .find_map(|msg| msg["executable"].as_str().map(PathBuf::from))
            .expect("cargo did not name the testbox binary")
    })
}

type Held = rustls::StreamOwned<rustls::ClientConnection, TcpStream>;

/// The box signs its own certificate; this test is not about who it is.
#[derive(Debug)]
struct AnyBox;

impl rustls::client::danger::ServerCertVerifier for AnyBox {
    fn verify_server_cert(
        &self,
        _: &rustls::pki_types::CertificateDer<'_>,
        _: &[rustls::pki_types::CertificateDer<'_>],
        _: &rustls::pki_types::ServerName<'_>,
        _: &[u8],
        _: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &rustls::pki_types::CertificateDer<'_>,
        _: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }
    fn verify_tls13_signature(
        &self,
        _: &[u8],
        _: &rustls::pki_types::CertificateDer<'_>,
        _: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }
    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        rustls::crypto::ring::default_provider().signature_verification_algorithms.supported_schemes()
    }
}

/// A running test box. Dropping it kills and reaps the process, so a
/// failed assertion never leaves one behind.
struct TestBox {
    child: Child,
    address: String,
    /// What the box prints, line by line.
    lines: mpsc::Receiver<String>,
    /// The box's TMPDIR: whatever it makes, it makes in here.
    tmp: tempfile::TempDir,
}

impl Drop for TestBox {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl TestBox {
    /// Start the example and wait for its "address" and "code" lines.
    fn start() -> TestBox {
        let mut this = TestBox::spawn(&[]);
        let mut address = String::new();
        loop {
            let line = this.line("its address and code lines");
            if let Some(found) = line.strip_prefix("address ") {
                address = found.to_string();
            } else if line.starts_with("code ") {
                assert!(!address.is_empty(), "the code line came before the address line");
                assert!(line.len() > "code ".len(), "the code line is empty");
                this.address = address;
                return this;
            }
        }
    }

    /// Start the example with these workflow files and wait for nothing.
    fn spawn(workflows: &[&Path]) -> TestBox {
        let tmp = tempfile::tempdir().unwrap();
        let mut child = Command::new(example())
            .args(workflows)
            .env("TMPDIR", tmp.path())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("start the testbox example");
        // Read on a thread: a box that prints nothing must not hold the
        // test. The thread ends when the box closes its stdout.
        let stdout = BufReader::new(child.stdout.take().unwrap());
        let (tx, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in stdout.lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        TestBox { child, address: String::new(), lines, tmp }
    }

    /// The next line the box prints. On a panic here the box is dropped,
    /// which kills it.
    fn line(&mut self, expecting: &str) -> String {
        self.lines.recv_timeout(Duration::from_secs(30)).unwrap_or_else(|_| panic!("testbox did not print {expecting}"))
    }

    /// Wait until sprited says it heard a signal.
    fn wait_until_stopping(&mut self) {
        while self.line("that it is stopping") != "sprited: stopping" {}
    }

    /// A connection the box is in the middle of serving: the handshake
    /// is done and half a request has been sent. The box answers no data
    /// before the request ends, so the reply to the handshake having come
    /// back is the proof that the box took the connection up.
    fn connect(&self) -> Held {
        let config = rustls::ClientConfig::builder_with_provider(rustls::crypto::ring::default_provider().into())
            .with_safe_default_protocol_versions()
            .unwrap()
            .dangerous()
            .with_custom_certificate_verifier(std::sync::Arc::new(AnyBox))
            .with_no_client_auth();
        let name = rustls::pki_types::ServerName::try_from("localhost").unwrap();
        let session = rustls::ClientConnection::new(config.into(), name).unwrap();
        let socket = TcpStream::connect(&self.address).expect("connect to the testbox");
        socket.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        let mut held = rustls::StreamOwned::new(session, socket);
        while held.conn.is_handshaking() {
            held.conn.complete_io(&mut held.sock).expect("handshake with the testbox");
        }
        held.write_all(b"GET /v1/status HTTP/1.1\r\nHost: localhost\r\n").expect("send half a request");
        held.flush().unwrap();
        // Time for the box to read what was sent.
        std::thread::sleep(Duration::from_millis(200));
        held
    }

    fn signal(&self, signal: &str) {
        let status = Command::new("kill").arg(signal).arg(self.child.id().to_string()).status().expect("run kill");
        assert!(status.success(), "kill {signal} failed");
    }

    /// The exit status, or None if the box is still alive after `limit`.
    fn exit_within(&mut self, limit: Duration) -> Option<ExitStatus> {
        let deadline = Instant::now() + limit;
        loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                return Some(status);
            }
            if Instant::now() >= deadline {
                return None;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// The box is gone within `limit`, with status 0, its folder removed
    /// and its port closed.
    fn assert_stopped_within(&mut self, limit: Duration, after: &str) {
        let Some(status) = self.exit_within(limit) else {
            panic!("testbox still alive {limit:?} after {after}");
        };
        assert!(status.success(), "testbox exited with {status} after {after}");
        let left: Vec<_> = std::fs::read_dir(self.tmp.path()).unwrap().map(|e| e.unwrap().path()).collect();
        assert!(left.is_empty(), "testbox left files behind after {after}: {left:?}");
        assert!(TcpStream::connect(&self.address).is_err(), "testbox port still open after {after}");
    }
}

#[test]
fn testbox_exits_on_sigterm() {
    let mut testbox = TestBox::start();
    testbox.signal("-TERM");
    testbox.assert_stopped_within(Duration::from_secs(2), "SIGTERM");
}

#[test]
fn testbox_exits_on_sigint() {
    let mut testbox = TestBox::start();
    testbox.signal("-INT");
    testbox.assert_stopped_within(Duration::from_secs(2), "SIGINT");
}

/// An app that is still connected, as the desktop app is when a script
/// kills everything at once, does not keep the box alive.
#[test]
fn testbox_exits_with_a_connection_open() {
    let mut testbox = TestBox::start();
    let _held = testbox.connect();
    testbox.signal("-TERM");
    testbox.assert_stopped_within(Duration::from_secs(2), "SIGTERM with a connection open");
}

/// The example's ordinary wait for open connections after one signal.
/// Keep in step with WIND_DOWN in core/examples/testbox.rs.
const WIND_DOWN: Duration = Duration::from_millis(500);

/// A second signal cuts the wind-down short. First show that the held
/// connection does make one signal wait out the whole wind-down; then that
/// with a second signal the box is gone well inside it.
#[test]
fn a_second_signal_cuts_the_wait_short() {
    let mut waited = TestBox::start();
    let _held = waited.connect();
    waited.signal("-TERM");
    let sent = Instant::now();
    waited.assert_stopped_within(Duration::from_secs(2), "SIGTERM with a connection open");
    let ordinary = sent.elapsed();
    assert!(ordinary >= WIND_DOWN, "the held connection did not hold the box: gone in {ordinary:?}, so this test shows nothing");

    let mut hurried = TestBox::start();
    let _held = hurried.connect();
    hurried.signal("-TERM");
    // The first signal has been heard, so the next one is a second one.
    hurried.wait_until_stopping();
    assert!(hurried.exit_within(Duration::from_millis(100)).is_none(), "the box did not wait for the open connection");
    hurried.signal("-INT");
    let sent = Instant::now();
    hurried.assert_stopped_within(Duration::from_secs(1), "a second signal");
    let took = sent.elapsed();
    assert!(took < WIND_DOWN / 2, "a second signal took {took:?}; without one the box takes {ordinary:?}");
}

/// A signal is heard while the box is still getting ready. The workflow
/// here is a FIFO whose writer never writes, so the box never gets to its
/// "address" line; it must stop all the same.
#[test]
fn testbox_exits_on_a_signal_while_starting() {
    for second in [false, true] {
        let outside = tempfile::tempdir().unwrap();
        let fifo = outside.path().join("workflow.json");
        assert!(Command::new("mkfifo").arg(&fifo).status().expect("run mkfifo").success());
        let mut testbox = TestBox::spawn(&[&fifo]);
        // Opening a FIFO to write returns once the box has opened it to
        // read: from then on the box is stuck in that read, since nothing
        // is written and the writer stays open.
        let (tx, opened) = mpsc::channel();
        std::thread::spawn({
            let fifo = fifo.clone();
            move || {
                let writer = std::fs::OpenOptions::new().write(true).open(fifo);
                let _ = tx.send(());
                std::thread::sleep(Duration::from_secs(60));
                drop(writer);
            }
        });
        opened.recv_timeout(Duration::from_secs(30)).expect("testbox did not open its workflow file");
        std::thread::sleep(Duration::from_millis(100));
        assert!(testbox.exit_within(Duration::ZERO).is_none(), "testbox ended while reading its workflow");
        testbox.signal("-TERM");
        if second {
            testbox.wait_until_stopping();
            testbox.signal("-TERM");
        }
        let Some(status) = testbox.exit_within(Duration::from_secs(2)) else {
            panic!("testbox still alive two seconds after SIGTERM while starting (second signal: {second})");
        };
        assert!(status.success(), "testbox exited with {status} after SIGTERM while starting");
        let left: Vec<_> = std::fs::read_dir(testbox.tmp.path()).unwrap().map(|e| e.unwrap().path()).collect();
        assert!(left.is_empty(), "testbox left files behind: {left:?}");
    }
}
