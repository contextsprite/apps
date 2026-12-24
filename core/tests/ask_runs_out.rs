//! A device that waits to be allowed and gets no answer is turned away,
//! and may ask again. By itself in this file: the box is told to wait two
//! seconds instead of ten minutes, which is set for the whole process.

use std::sync::Arc;
use std::time::Duration;

use sprite_core::{JoinWait, Sprite};

mod common;
use common::{Secrets, TestBox};

#[test]
fn a_device_nobody_answers_about_is_turned_away_and_may_ask_again() {
    // Before the box starts: nothing else in this process reads it yet.
    unsafe { std::env::set_var("SPRITE_TEST_ASK_SECS", "2") };
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let open = |name: &str, secrets: Arc<Secrets>| Sprite::open(tmp.path().join(name).to_string_lossy().into_owned(), secrets).unwrap();
    let icloud = Arc::default();

    let phone = open("phone", Secrets::new(&icloud));
    phone.claim_with_link(sprite_box.link(), None, "Samira".into(), "iPhone".into()).unwrap();
    assert!(phone.carry(true).unwrap());

    let tablet = open("tablet", Secrets::new(&icloud));
    tablet.join_carried("iPad".into()).unwrap();
    assert_eq!(tablet.join_wait().unwrap(), JoinWait::Waiting);
    assert!(phone.devices().unwrap().iter().any(|d| d.waiting));

    std::thread::sleep(Duration::from_secs(4));
    assert_eq!(tablet.join_wait().unwrap(), JoinWait::TurnedAway);
    assert!(!tablet.is_paired() && !tablet.join_waiting());
    assert_eq!(phone.devices().unwrap().len(), 1);
    assert!(phone.notices(20).unwrap().iter().all(|n| n.choices.is_empty()));

    // The same device asks again, and this time is let in.
    tablet.join_carried("iPad".into()).unwrap();
    assert_eq!(tablet.join_wait().unwrap(), JoinWait::Waiting);
    let waiting = phone.devices().unwrap().into_iter().find(|d| d.waiting).unwrap();
    phone.allow_device(waiting.id).unwrap();
    assert_eq!(tablet.join_wait().unwrap(), JoinWait::Joined);
    assert!(tablet.is_paired());

    sprite_box.rt.shutdown_timeout(Duration::from_secs(2));
}
