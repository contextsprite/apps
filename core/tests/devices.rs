//! One person's Sprite on several devices, through the real app core: a
//! phone claims a box, a desktop joins with a code the phone shows, a
//! tablet joins through the person key in the keychain the two share, a
//! device that joins a locked box gets its keys once it is open, and a
//! device that is taken off can do nothing more.

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use sprite_core::{LockState, SECRET_PERSON, SecretStore, Sprite, SpriteError};
use sprite_testkit::wait_until_up;

/// A device's own secrets, and the keychain that syncs between the
/// person's Apple devices: names starting with `synced.` go there.
struct Secrets {
    own: Mutex<BTreeMap<String, Vec<u8>>>,
    synced: Arc<Mutex<BTreeMap<String, Vec<u8>>>>,
}

impl Secrets {
    fn new(synced: &Arc<Mutex<BTreeMap<String, Vec<u8>>>>) -> Arc<Self> {
        Arc::new(Secrets {
            own: Mutex::default(),
            synced: synced.clone(),
        })
    }
    fn map<T>(&self, name: &str, f: impl FnOnce(&mut BTreeMap<String, Vec<u8>>) -> T) -> T {
        if name.starts_with("synced.") {
            f(&mut self.synced.lock().unwrap())
        } else {
            f(&mut self.own.lock().unwrap())
        }
    }
}

impl SecretStore for Secrets {
    fn get(&self, name: String) -> Option<Vec<u8>> {
        self.map(&name, |m| m.get(&name).cloned())
    }
    fn set(&self, name: String, value: Vec<u8>) {
        self.map(&name, |m| m.insert(name.clone(), value));
    }
    fn remove(&self, name: String) {
        self.map(&name, |m| m.remove(&name));
    }
}

struct TestBox {
    rt: tokio::runtime::Runtime,
    addr: SocketAddr,
    data: std::path::PathBuf,
}

impl TestBox {
    fn start(data: &std::path::Path) -> Self {
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
        let config = sprited::Config {
            advertised: addr.to_string(),
            ..sprited::Config::new(data, addr)
        };
        rt.spawn(async move { sprited::run(config).await.unwrap() });
        rt.block_on(wait_until_up(addr));
        TestBox {
            rt,
            addr,
            data: data.to_path_buf(),
        }
    }

    fn link(&self) -> String {
        std::fs::read_to_string(self.data.join("claim.txt"))
            .unwrap()
            .lines()
            .nth(1)
            .unwrap()
            .to_string()
    }
}

#[test]
fn a_desktop_joins_with_a_code_and_a_tablet_through_the_keychain() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let addr = sprite_box.addr.to_string();
    let open = |name: &str, secrets: Arc<Secrets>| Sprite::open(tmp.path().join(name).to_string_lossy().into_owned(), secrets).unwrap();
    let icloud = Arc::default();
    let nothing_synced = Arc::default();

    let phone = open("phone", Secrets::new(&icloud));
    phone.claim_with_link(sprite_box.link(), None, "Samira".into(), "iPhone".into()).unwrap();
    assert_eq!(phone.devices().unwrap().len(), 1);

    // ---- a desktop, with the code the phone shows typed in ----
    let desktop = open("desktop", Secrets::new(&nothing_synced));
    let err = desktop.join_with_code(addr.clone(), "ABCD-EFGH".into(), "Desk".into()).unwrap_err();
    assert!(err.to_string().contains("twelve"), "{err}");
    let err = desktop.join_with_code(addr.clone(), "ABCD-EFGH-JKMN".into(), "Desk".into()).unwrap_err();
    assert!(matches!(err, SpriteError::Refused { .. }) && err.to_string().contains("does not work"), "{err}");
    assert!(!desktop.is_paired());

    let made = phone.add_device().unwrap();
    let seen = desktop.read_join_link(made.link.clone()).unwrap();
    assert_eq!((seen.addr.as_str(), seen.code.as_str()), (addr.as_str(), made.code.as_str()));
    assert_eq!(seen.box_key, desktop.box_key_at(addr.clone()).unwrap());
    desktop
        .join_with_code(addr.clone(), made.code.to_lowercase().replace('-', " "), "Desk".into())
        .unwrap();
    assert!(desktop.is_paired() && !desktop.needs_keys());
    let status = desktop.status().unwrap();
    assert_eq!(
        (status.state, status.person_name.as_str(), status.needs_keys),
        (LockState::Ready, "Samira", false)
    );

    // The same things on both: a note written on the phone is on the desktop.
    let note = phone.create_note("Bread".into()).unwrap();
    phone.sync().unwrap();
    desktop.sync().unwrap();
    assert!(desktop.notes().iter().any(|n| n.id == note));

    let devices = phone.devices().unwrap();
    let shown: Vec<_> = devices.iter().map(|d| (d.name.as_str(), d.how.as_str(), d.this)).collect();
    assert_eq!(shown, [("iPhone", "claim", true), ("Desk", "code", false)]);
    // A code is for one device, and a link from another box is refused.
    let second = open("second", Secrets::new(&nothing_synced));
    assert!(second.join_with_link(made.link.clone(), None, "Second".into()).is_err());
    let forged = phone
        .add_device()
        .unwrap()
        .link
        .replace(&made.link[made.link.find("fp=").unwrap()..][3..67], &"00".repeat(32));
    let err = second.join_with_link(forged, None, "Second".into()).unwrap_err();
    assert!(err.to_string().contains("not the Sprite this code came from"), "{err}");

    // ---- a tablet on the same Apple account: no code ----
    let tablet = open("tablet", Secrets::new(&icloud));
    assert!(tablet.carried_sprite().is_none(), "nothing is carried until the phone switches it on");
    assert!(!phone.carried_on().unwrap());
    assert!(phone.carry(true).unwrap());
    assert!(phone.carried_on().unwrap());
    // The desktop does not share that keychain: it leaves the box's key alone.
    assert!(!desktop.carry(true).unwrap());

    let found = tablet.carried_sprite().expect("the keychain carries the Sprite");
    assert_eq!((found.addr.as_str(), found.box_key.as_str()), (addr.as_str(), seen.box_key.as_str()));
    tablet.join_carried("iPad".into()).unwrap();
    assert_eq!(tablet.status().unwrap().person_name, "Samira");
    assert!(tablet.carried_sprite().is_none(), "paired now");
    let shown: Vec<_> = phone.devices().unwrap().into_iter().map(|d| (d.name, d.how)).collect();
    assert_eq!(shown[2], ("iPad".to_string(), "icloud".to_string()));

    // ---- joining a locked box: in, and the keys follow ----
    phone.lock_now().unwrap();
    let watch = open("watch", Secrets::new(&icloud));
    watch.join_carried("Second iPad".into()).unwrap();
    assert!(watch.needs_keys());
    let status = watch.status().unwrap();
    assert_eq!((status.state, status.needs_keys), (LockState::Locked, true));
    let err = watch.unlock().unwrap_err();
    assert!(err.to_string().contains("other devices"), "{err}");
    phone.unlock().unwrap();
    let status = watch.status().unwrap();
    assert_eq!((status.state, status.needs_keys), (LockState::Ready, false));
    assert!(!watch.needs_keys());
    // With its own keys it opens the box by itself from now on.
    phone.lock_now().unwrap();
    watch.unlock().unwrap();
    assert_eq!(phone.status().unwrap().state, LockState::Ready);

    // ---- taking devices off ----
    let desk = phone.devices().unwrap().into_iter().find(|d| d.name == "Desk").unwrap();
    phone.rename_device(desk.id.clone(), "Desk upstairs".into()).unwrap();
    phone.remove_device(desk.id.clone(), false).unwrap();
    assert!(desktop.status().is_err(), "a device that was taken off is refused");
    assert!(phone.carried_on().unwrap(), "an ordinary removal leaves the keychain on");
    // "It is lost": the keychain no longer lets anyone in.
    let pad = phone.devices().unwrap().into_iter().find(|d| d.name == "iPad").unwrap();
    phone.remove_device(pad.id, true).unwrap();
    assert!(!phone.carried_on().unwrap());
    assert!(icloud.lock().unwrap().get(SECRET_PERSON).is_none());
    // Forgetting a device leaves the keychain's item to the others.
    assert!(phone.carry(true).unwrap());
    watch.forget().unwrap();
    assert!(icloud.lock().unwrap().get(SECRET_PERSON).is_some());
    assert!(watch.carried_sprite().is_some());

    sprite_box.rt.shutdown_timeout(std::time::Duration::from_secs(2));
}
