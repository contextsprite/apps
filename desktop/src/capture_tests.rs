//! The hand-over between two starts, and saving against a real box.

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use sprite_core::{SecretStore, Sprite, SpriteError};
use sprite_testkit::wait_until_up;

use super::handover::{self, Ask, Kind, Start};
use super::{keep, keys, send};

#[test]
fn reads_what_a_start_asks_for() {
    let args = |words: &[&str]| words.iter().map(|w| w.to_string()).collect::<Vec<_>>();
    assert_eq!(Ask::parse(&[]), Ok(Ask::Show));
    assert_eq!(Ask::parse(&args(&["capture", "note"])), Ok(Ask::Capture(Kind::Note)));
    assert_eq!(Ask::parse(&args(&["capture", "task"])), Ok(Ask::Capture(Kind::Task)));
    assert!(Ask::parse(&args(&["capture"])).is_err());
    assert!(Ask::parse(&args(&["capture", "file"])).is_err());
    assert!(Ask::parse(&args(&["capture", "note", "more"])).is_err());
}

#[cfg(unix)]
#[test]
fn a_second_start_hands_its_request_to_the_first() {
    use std::io::{BufRead, BufReader, Write};
    use std::os::unix::fs::PermissionsExt;

    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("run").join("capture.sock");

    // The first start finds nobody and becomes the app.
    let Start::First(listener) = handover::start(&path, Ask::Capture(Kind::Note)).unwrap() else {
        panic!("nobody was running")
    };
    let mode = |p: &std::path::Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
    assert_eq!((mode(path.parent().unwrap()), mode(&path)), (0o700, 0o600));
    let (tell, told) = mpsc::channel();
    listener.serve(move |ask| tell.send(ask).unwrap());

    // Later starts hand over and are told it was taken, each in turn.
    for ask in [Ask::Capture(Kind::Task), Ask::Capture(Kind::Note), Ask::Show] {
        assert!(matches!(handover::start(&path, ask).unwrap(), Start::Handed));
        assert_eq!(told.recv_timeout(Duration::from_secs(5)).unwrap(), ask);
    }

    // Something else that reaches the socket opens nothing.
    let mut other = std::os::unix::net::UnixStream::connect(&path).unwrap();
    writeln!(other, "capture file").unwrap();
    let mut answer = String::new();
    BufReader::new(other).read_line(&mut answer).unwrap();
    assert_eq!(answer.trim(), "not understood");
    assert!(told.try_recv().is_err());
}

#[cfg(unix)]
#[test]
fn a_socket_left_by_an_app_that_is_gone_is_taken_over() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("capture.sock");
    drop(std::os::unix::net::UnixListener::bind(&path).unwrap());
    assert!(path.exists());
    assert!(matches!(handover::start(&path, Ask::Show).unwrap(), Start::First(_)));
}

#[test]
fn the_shortcut_file_names_keys_or_leaves_the_usual_ones() {
    let keys_of = |file: &str| keys::wanted(file).map(|(_, keys)| keys);
    assert_eq!(keys_of(""), ["Ctrl+Alt+N", "Ctrl+Alt+T"]);
    assert_eq!(keys_of("task  Cmd+Shift+Y\n"), ["Ctrl+Alt+N", "Cmd+Shift+Y"]);
}

#[derive(Default)]
pub(crate) struct Secrets(Mutex<BTreeMap<String, Vec<u8>>>);

impl SecretStore for Secrets {
    fn get(&self, name: String) -> Option<Vec<u8>> {
        self.0.lock().unwrap().get(&name).cloned()
    }
    fn set(&self, name: String, value: Vec<u8>) {
        self.0.lock().unwrap().insert(name, value);
    }
    fn remove(&self, name: String) {
        self.0.lock().unwrap().remove(&name);
    }
}

/// A real box on this machine, as in `core/tests/common`.
pub(crate) struct TestBox {
    _rt: tokio::runtime::Runtime,
    pub(crate) addr: SocketAddr,
    data: std::path::PathBuf,
}

impl TestBox {
    fn start(data: &std::path::Path) -> Self {
        Self::start_with(data, |_| ())
    }

    pub(crate) fn start_with(data: &std::path::Path, change: impl FnOnce(&mut sprited::Config)) -> Self {
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
        let mut config = sprited::Config {
            advertised: addr.to_string(),
            ..sprited::Config::new(data, addr)
        };
        change(&mut config);
        rt.spawn(async move { sprited::run(config).await.unwrap() });
        rt.block_on(wait_until_up(addr));
        TestBox {
            _rt: rt,
            addr,
            data: data.to_path_buf(),
        }
    }

    pub(crate) fn link(&self) -> String {
        std::fs::read_to_string(self.data.join("claim.txt"))
            .unwrap()
            .lines()
            .nth(1)
            .unwrap()
            .to_string()
    }
}

#[test]
fn a_captured_note_and_task_reach_the_box_and_another_device() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let open = |name: &str| Sprite::open(tmp.path().join(name).to_string_lossy().into_owned(), Arc::new(Secrets::default())).unwrap();

    let desktop = open("desktop");
    // Not paired: nothing is kept, and it says why.
    assert!(matches!(keep(&desktop, Kind::Note, "Too early"), Err(SpriteError::NotPaired)));
    desktop.claim_with_link(sprite_box.link(), None, "Samira".into(), "Desktop".into()).unwrap();

    assert!(matches!(keep(&desktop, Kind::Note, "  \n "), Err(SpriteError::Invalid { .. })));
    assert!(desktop.notes().is_empty());

    let note = keep(&desktop, Kind::Note, "Ring the dentist\nbefore Friday\n").unwrap();
    let task = keep(&desktop, Kind::Task, "Buy stamps\n\n  Post the parcel ").unwrap();
    assert!(desktop.notes().iter().all(|n| n.unsynced));
    send(&desktop).unwrap();
    assert!(desktop.notes().iter().all(|n| !n.unsynced));

    // Another of the person's devices gets both from the box.
    let phone = open("phone");
    let made = desktop.add_device().unwrap();
    phone.join_with_code(sprite_box.addr.to_string(), made.code, "Phone".into()).unwrap();
    phone.sync().unwrap();
    let read = |id: &str| {
        let note = phone.clone().open_note(id.to_string()).unwrap();
        (note.title(), note.blocks().into_iter().map(|b| (b.kind, b.checked, b.text)).collect::<Vec<_>>())
    };
    let line = |kind: &str, text: &str| (kind.to_string(), false, text.to_string());
    assert_eq!(
        read(&note),
        (
            "Ring the dentist".into(),
            vec![line("paragraph", "Ring the dentist"), line("paragraph", "before Friday")]
        )
    );
    assert_eq!(
        read(&task),
        ("Buy stamps".into(), vec![line("task", "Buy stamps"), line("task", "Post the parcel")])
    );
}

#[test]
fn a_capture_the_box_did_not_get_is_kept_and_sent_later() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path().join("box");
    let sprite_box = TestBox::start(&data);
    let desktop = Sprite::open(tmp.path().join("desktop").to_string_lossy().into_owned(), Arc::new(Secrets::default())).unwrap();
    desktop.claim_with_link(sprite_box.link(), None, "Samira".into(), "Desktop".into()).unwrap();

    // The box goes away: what is written stays here, and the reason is said.
    drop(sprite_box);
    let id = keep(&desktop, Kind::Task, "Water the plants").unwrap();
    let why = send(&desktop).unwrap_err();
    assert!(matches!(why, SpriteError::Offline { .. }), "{why}");
    assert!(!why.to_string().is_empty());
    assert_eq!(desktop.notes().iter().map(|n| (n.id.clone(), n.unsynced)).collect::<Vec<_>>(), [(id, true)]);
}
