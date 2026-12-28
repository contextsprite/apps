//! A box is backed up from the app, lost, and brought back by a new phone.

use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use sprite_core::{LockState, Sprite, SpriteError};
use sprite_testkit::cloud::cloud;
use sprite_testkit::wait_until_up;

mod common;
use common::Secrets;

/// A box that starts again when it stops, as its container has it do.
fn start(rt: &tokio::runtime::Runtime, data: &Path, backup_url: String) -> String {
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    let config = || sprited::Config {
        advertised: addr.to_string(),
        backup_url: backup_url.clone(),
        ..sprited::Config::new(data, addr)
    };
    let (first, next) = (config(), config());
    rt.spawn(async move {
        sprited::run(first).await.unwrap();
        sprited::run(next).await.unwrap();
    });
    rt.block_on(wait_until_up(addr));
    std::fs::read_to_string(data.join("claim.txt")).unwrap().lines().nth(1).unwrap().to_string()
}

fn phone(dir: &Path) -> Arc<Sprite> {
    Sprite::open(dir.to_string_lossy().into_owned(), Secrets::new(&Arc::default())).unwrap()
}

#[test]
fn a_new_phone_brings_a_lost_box_back() {
    let tmp = tempfile::tempdir().unwrap();
    let at = |name: &str| tmp.path().join(name);
    let clouds = tokio::runtime::Runtime::new().unwrap();
    let store = clouds.block_on(cloud());
    let url = store.lock().unwrap().url.clone();

    let rt = tokio::runtime::Runtime::new().unwrap();
    let old = phone(&at("old phone"));
    old.claim_with_link(start(&rt, &at("old box"), url.clone()), None, "Samira".into(), "iPhone".into()).unwrap();
    let note = old.create_note("The spare key is with Noor".into()).unwrap();
    old.sync().unwrap();
    assert!(!old.backup().unwrap().on);
    assert!(old.start_backup("one".into(), "wrong".into()).unwrap_err().to_string().contains("does not accept"));
    let code = old.start_backup("one".into(), "secret".into()).unwrap();
    let made = (0..200)
        .find_map(|_| {
            std::thread::sleep(Duration::from_millis(50));
            old.backup().ok().filter(|b| !b.running && b.last_ok > 0)
        })
        .expect("a backup is made");
    assert_eq!((made.bucket.as_str(), made.copies, made.error.as_str()), ("sprite-copies", 1, ""));
    rt.shutdown_timeout(Duration::from_secs(2));

    // Another box and another phone: only the code and the key are left.
    let rt = tokio::runtime::Runtime::new().unwrap();
    let link = start(&rt, &at("new box"), url);
    let new = phone(&at("new phone"));
    assert!(new.link_has_address(link.clone()).unwrap());
    let restore = |code: &str| new.restore_with_link(link.clone(), None, code.into(), "one".into(), "secret".into(), "New iPhone".into());
    assert!(matches!(restore("ABCD"), Err(SpriteError::Invalid { .. })));
    assert!(!new.is_paired());
    assert_eq!(restore(&code).unwrap(), made.last_ok);

    // Nothing kept the keys here, so the box waits for the phone's.
    if new.status().unwrap().state == LockState::Locked {
        new.unlock().unwrap();
    }
    let status = new.status().unwrap();
    assert_eq!((status.person_name.as_str(), status.role.as_str()), ("Samira", "admin"));
    new.sync().unwrap();
    let note = new.notes().into_iter().find(|n| n.id == note).expect("the note is back");
    assert_eq!(note.title, "The spare key is with Noor");
    assert!(new.backup().unwrap().on);
    rt.shutdown_timeout(Duration::from_secs(2));
}
