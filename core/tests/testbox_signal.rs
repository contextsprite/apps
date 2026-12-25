//! The testbox example stops when sent SIGTERM or SIGINT: a script that
//! starts it, reads its "address" and "code" lines, and then kills it does
//! not hang, and nothing of the box is left behind.

use std::io::{BufRead, BufReader};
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

/// A running test box. Dropping it kills and reaps the process, so a
/// failed assertion never leaves one behind.
struct TestBox {
    child: Child,
    address: String,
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
        let tmp = tempfile::tempdir().unwrap();
        let mut child = Command::new(example())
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
        let mut this = TestBox { child, address: String::new(), tmp };
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            // On a panic here `this` is dropped, which kills the box.
            let line = lines.recv_timeout(left).expect("testbox did not print its address and code lines");
            if let Some(address) = line.strip_prefix("address ") {
                this.address = address.to_string();
            } else if line.starts_with("code ") {
                assert!(!this.address.is_empty(), "the code line came before the address line");
                assert!(line.len() > "code ".len(), "the code line is empty");
                return this;
            }
        }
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
    let _held = TcpStream::connect(&testbox.address).expect("connect to the testbox");
    testbox.signal("-TERM");
    testbox.assert_stopped_within(Duration::from_secs(2), "SIGTERM with a connection open");
}

/// A second signal is not swallowed: the box is gone with status 0 and its
/// folder removed, whichever point of stopping the second one lands on.
#[test]
fn testbox_exits_on_a_second_signal() {
    let mut testbox = TestBox::start();
    let _held = TcpStream::connect(&testbox.address).expect("connect to the testbox");
    testbox.signal("-TERM");
    // The process is not reaped yet, so the second kill finds it either way.
    testbox.signal("-INT");
    testbox.assert_stopped_within(Duration::from_secs(1), "a second signal");
}
