//! Slice 2 through the real app core: the box restarts and the phone
//! unlocks it the way the notification extension does, from nothing but the
//! phone's key store and the network tag a push carries.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use sprite_core::{LeaseOutcome, LockState, SecretStore, Sprite, SpriteError, answer_lease, answer_lease_unwoken};
use sprite_testkit::wait_until_up;

/// An address nothing listens on yet.
fn free_addr() -> std::net::SocketAddr {
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    format!("127.0.0.1:{port}").parse().unwrap()
}

#[derive(Default)]
struct MemorySecrets(Mutex<BTreeMap<String, Vec<u8>>>);

impl SecretStore for MemorySecrets {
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

/// A stand-in push relay: whatever it is asked, it answers with the tag of
/// the network it "sees" the box on.
fn push_relay() -> String {
    push_relay_saying(Arc::new(Mutex::new("net-home".to_string())))
}

/// The same, on a network that can change while the test runs.
fn push_relay_saying(net: Arc<Mutex<String>>) -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            let body = format!(r#"{{"net":"{}"}}"#, net.lock().unwrap());
            let _ = write!(
                stream,
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    url
}

struct TestBox {
    rt: tokio::runtime::Runtime,
    task: tokio::task::JoinHandle<()>,
}

impl TestBox {
    fn start(data: &std::path::Path, addr: SocketAddr, push_url: &str) -> Self {
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let config = sprited::Config {
            advertised: addr.to_string(),
            push_url: push_url.to_string(),
            ..sprited::Config::new(data, addr)
        };
        let task = rt.spawn(async move { sprited::run(config).await.unwrap() });
        rt.block_on(wait_until_up(addr));
        TestBox { rt, task }
    }

    /// Stop the box the hard way, as a power cut would.
    fn stop(self) {
        self.task.abort();
        let _ = self.rt.block_on(self.task);
        self.rt.shutdown_timeout(std::time::Duration::from_secs(2));
    }
}

#[test]
fn a_restarted_box_is_unlocked_by_the_phone_in_the_background() {
    let dir = tempfile::tempdir().unwrap();
    let (data, addr, relay) = (dir.path().join("box"), free_addr(), push_relay());
    let sprite = TestBox::start(&data, addr, &relay);
    let link = std::fs::read_to_string(data.join("claim.txt")).unwrap().lines().nth(1).unwrap().to_string();

    let secrets: Arc<dyn SecretStore> = Arc::new(MemorySecrets::default());
    let phone = Sprite::open(dir.path().join("phone").to_str().unwrap().into(), secrets.clone()).unwrap();
    phone.claim_with_link(link, None, "Samira".into(), "Test phone".into()).unwrap();
    let id = phone.create_note("Call the plumber".into()).unwrap();
    phone.sync().unwrap();

    // Without a lease there is nothing to answer with.
    assert_eq!(answer_lease(secrets.clone(), "net-home".into()), LeaseOutcome::NoLease);

    // ---- the app, open and unlocked: push token and lease ----
    phone.set_push_token("apns".into(), "ab".repeat(32), true).unwrap();
    let expires = phone.lease_renew().unwrap();
    assert!(expires > 29 * 24 * 3600, "thirty days from now");
    assert_eq!(
        answer_lease(secrets.clone(), "net-home".into()),
        LeaseOutcome::AlreadyOpen,
        "a wake-up for an open box only renews"
    );

    // ---- the box restarts; the app is not running ----
    sprite.stop();
    drop(phone);
    let sprite = TestBox::start(&data, addr, &relay);
    assert_eq!(answer_lease(secrets.clone(), "net-home".into()), LeaseOutcome::Unlocked);
    let phone = Sprite::open(dir.path().join("phone").to_str().unwrap().into(), secrets.clone()).unwrap();
    let status = phone.status().unwrap();
    assert_eq!((status.state, status.person_name.as_str()), (LockState::Ready, "Samira"));
    assert!(phone.notes().iter().any(|n| n.id == id));
    phone.sync().unwrap();

    // ---- twice in a row: each answer left the phone holding the next key ----
    sprite.stop();
    let sprite = TestBox::start(&data, addr, &relay);
    assert_eq!(answer_lease(secrets.clone(), "net-home".into()), LeaseOutcome::Unlocked);

    // ---- the box turns up on a network the phone does not know ----
    sprite.stop();
    let sprite = TestBox::start(&data, addr, &relay);
    assert_eq!(answer_lease(secrets.clone(), "net-elsewhere".into()), LeaseOutcome::SomewhereNew);
    assert_eq!(
        answer_lease(secrets.clone(), String::new()),
        LeaseOutcome::SomewhereNew,
        "a push with no network tag is not proof of home"
    );
    assert_eq!(phone.status().unwrap().state, LockState::Locked, "it stays locked until the person unlocks it");
    assert!(matches!(phone.lease_renew(), Err(SpriteError::Locked)));
    phone.unlock().unwrap();
    phone.lease_renew().unwrap();

    // ---- and the lease still works afterwards ----
    sprite.stop();
    let sprite = TestBox::start(&data, addr, &relay);
    assert_eq!(answer_lease(secrets.clone(), "net-home".into()), LeaseOutcome::Unlocked);

    // ---- "Lock now" ends the lease on both sides ----
    phone.lock_now().unwrap();
    assert_eq!(answer_lease(secrets.clone(), "net-home".into()), LeaseOutcome::NoLease);
    assert_eq!(phone.status().unwrap().state, LockState::Locked);

    // ---- updates: this box was started without sprite-init, and says so ----
    phone.unlock().unwrap();
    let update = phone.update_state().unwrap();
    assert!(!update.can_update && update.available.is_none() && update.last_result.is_empty(), "{update:?}");
    assert!(matches!(phone.update_install(), Err(SpriteError::Refused { .. })));
    sprite.stop();
}

/// What the desktop app does while it runs: look at the box now and then,
/// until it is open or it is plain that it will not be.
fn desktop_looks(secrets: &Arc<dyn SecretStore>, until: LeaseOutcome) -> LeaseOutcome {
    let mut last = LeaseOutcome::Offline;
    for _ in 0..50 {
        last = answer_lease_unwoken(secrets.clone());
        if last == until {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
    last
}

#[test]
fn a_restarted_box_is_opened_by_a_desktop_that_holds_a_lease() {
    let dir = tempfile::tempdir().unwrap();
    let net = Arc::new(Mutex::new("net-home".to_string()));
    let (data, addr, relay) = (dir.path().join("box"), free_addr(), push_relay_saying(net.clone()));
    let sprite = TestBox::start(&data, addr, &relay);
    let link = std::fs::read_to_string(data.join("claim.txt")).unwrap().lines().nth(1).unwrap().to_string();
    let open = |name: &str, secrets: &Arc<dyn SecretStore>| Sprite::open(dir.path().join(name).to_str().unwrap().into(), secrets.clone()).unwrap();

    let phone_secrets: Arc<dyn SecretStore> = Arc::new(MemorySecrets::default());
    let phone = open("phone", &phone_secrets);
    phone.claim_with_link(link, None, "Samira".into(), "Test phone".into()).unwrap();
    let id = phone.create_note("Water the plants".into()).unwrap();
    phone.sync().unwrap();

    // ---- a desktop joins with a code and makes its lease at once ----
    // It has no push token: nothing wakes it, it looks by itself.
    let secrets: Arc<dyn SecretStore> = Arc::new(MemorySecrets::default());
    let desktop = open("desktop", &secrets);
    assert_eq!(answer_lease_unwoken(secrets.clone()), LeaseOutcome::NoLease);
    desktop
        .join_with_code(addr.to_string(), phone.add_device().unwrap().code, "Desk".into())
        .unwrap();
    assert_eq!(answer_lease_unwoken(secrets.clone()), LeaseOutcome::NoLease, "joined, but no lease yet");
    desktop.lease_renew().unwrap();
    assert_eq!(
        desktop_looks(&secrets, LeaseOutcome::AlreadyOpen),
        LeaseOutcome::AlreadyOpen,
        "an open box only renews"
    );
    assert!(phone.devices().unwrap().iter().any(|d| d.name == "Desk" && d.leased));

    // ---- the box restarts while the desktop app is open ----
    sprite.stop();
    assert_eq!(answer_lease_unwoken(secrets.clone()), LeaseOutcome::Offline, "the box is down");
    let sprite = TestBox::start(&data, addr, &relay);
    assert_eq!(desktop.status().unwrap().state, LockState::Locked);
    assert_eq!(desktop_looks(&secrets, LeaseOutcome::Unlocked), LeaseOutcome::Unlocked);
    assert_eq!(desktop.status().unwrap().state, LockState::Ready);
    desktop.sync().unwrap();
    assert!(desktop.notes().iter().any(|n| n.id == id));
    // The phone, which was not asked, finds its box open.
    assert_eq!(phone.status().unwrap().state, LockState::Ready);

    // ---- the app was closed over the restart, and answers when it starts ----
    sprite.stop();
    drop(desktop);
    let sprite = TestBox::start(&data, addr, &relay);
    assert_eq!(desktop_looks(&secrets, LeaseOutcome::Unlocked), LeaseOutcome::Unlocked);
    let desktop = open("desktop", &secrets);
    assert_eq!(desktop.status().unwrap().state, LockState::Ready);

    // ---- the box turns up on a network the lease does not know: it stays locked ----
    sprite.stop();
    *net.lock().unwrap() = "net-elsewhere".into();
    let sprite = TestBox::start(&data, addr, &relay);
    std::thread::sleep(std::time::Duration::from_secs(2));
    assert_eq!(answer_lease_unwoken(secrets.clone()), LeaseOutcome::SomewhereNew);
    assert_eq!(desktop.status().unwrap().state, LockState::Locked);
    // The person opens it there, and from then on that place counts as home.
    desktop.unlock().unwrap();
    desktop.lease_renew().unwrap();
    sprite.stop();
    let sprite = TestBox::start(&data, addr, &relay);
    assert_eq!(desktop_looks(&secrets, LeaseOutcome::Unlocked), LeaseOutcome::Unlocked);

    // ---- switched off on the desktop: the lease is gone from both sides ----
    desktop.lease_drop().unwrap();
    assert!(secrets.get("lease".into()).is_none());
    assert!(!phone.devices().unwrap().iter().any(|d| d.name == "Desk" && d.leased));
    sprite.stop();
    let sprite = TestBox::start(&data, addr, &relay);
    assert_eq!(answer_lease_unwoken(secrets.clone()), LeaseOutcome::NoLease);
    assert_eq!(desktop.status().unwrap().state, LockState::Locked);
    sprite.stop();
}
