//! Slice 2 through the real app core: the box restarts and the phone
//! unlocks it the way the notification extension does, from nothing but the
//! phone's key store and the network tag a push carries.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use sprite_core::{LeaseOutcome, LockState, SecretStore, Sprite, SpriteError, answer_lease};
use sprite_testkit::{free_addr, wait_until_up};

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
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            let body = r#"{"net":"net-home"}"#;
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
        let rt = tokio::runtime::Builder::new_multi_thread()
            .enable_all()
            .build()
            .unwrap();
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
    let link = std::fs::read_to_string(data.join("claim.txt"))
        .unwrap()
        .lines()
        .nth(1)
        .unwrap()
        .to_string();

    let secrets: Arc<dyn SecretStore> = Arc::new(MemorySecrets::default());
    let phone = Sprite::open(
        dir.path().join("phone").to_str().unwrap().into(),
        secrets.clone(),
    )
    .unwrap();
    phone
        .claim_with_link(link, None, "Samira".into(), "Test phone".into())
        .unwrap();
    let id = phone.create_note("Call the plumber".into()).unwrap();
    phone.sync().unwrap();

    // Without a lease there is nothing to answer with.
    assert_eq!(
        answer_lease(secrets.clone(), "net-home".into()),
        LeaseOutcome::NoLease
    );

    // ---- the app, open and unlocked: push token and lease ----
    phone
        .set_push_token("apns".into(), "ab".repeat(32), true)
        .unwrap();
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
    assert_eq!(
        answer_lease(secrets.clone(), "net-home".into()),
        LeaseOutcome::Unlocked
    );
    let phone = Sprite::open(
        dir.path().join("phone").to_str().unwrap().into(),
        secrets.clone(),
    )
    .unwrap();
    let status = phone.status().unwrap();
    assert_eq!(
        (status.state, status.person_name.as_str()),
        (LockState::Ready, "Samira")
    );
    assert!(phone.notes().iter().any(|n| n.id == id));
    phone.sync().unwrap();

    // ---- twice in a row: each answer left the phone holding the next key ----
    sprite.stop();
    let sprite = TestBox::start(&data, addr, &relay);
    assert_eq!(
        answer_lease(secrets.clone(), "net-home".into()),
        LeaseOutcome::Unlocked
    );

    // ---- the box turns up on a network the phone does not know ----
    sprite.stop();
    let sprite = TestBox::start(&data, addr, &relay);
    assert_eq!(
        answer_lease(secrets.clone(), "net-elsewhere".into()),
        LeaseOutcome::SomewhereNew
    );
    assert_eq!(
        answer_lease(secrets.clone(), String::new()),
        LeaseOutcome::SomewhereNew,
        "a push with no network tag is not proof of home"
    );
    assert_eq!(
        phone.status().unwrap().state,
        LockState::Locked,
        "it stays locked until the person unlocks it"
    );
    assert!(matches!(phone.lease_renew(), Err(SpriteError::Locked)));
    phone.unlock().unwrap();
    phone.lease_renew().unwrap();

    // ---- and the lease still works afterwards ----
    sprite.stop();
    let sprite = TestBox::start(&data, addr, &relay);
    assert_eq!(
        answer_lease(secrets.clone(), "net-home".into()),
        LeaseOutcome::Unlocked
    );

    // ---- "Lock now" ends the lease on both sides ----
    phone.lock_now().unwrap();
    assert_eq!(
        answer_lease(secrets.clone(), "net-home".into()),
        LeaseOutcome::NoLease
    );
    assert_eq!(phone.status().unwrap().state, LockState::Locked);

    // ---- updates: this box was started without sprite-init, and says so ----
    phone.unlock().unwrap();
    let update = phone.update_state().unwrap();
    assert!(
        !update.can_update && update.available.is_none() && update.last_result.is_empty(),
        "{update:?}"
    );
    assert!(matches!(
        phone.update_install(),
        Err(SpriteError::Refused { .. })
    ));
    sprite.stop();
}
