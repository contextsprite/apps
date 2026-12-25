//! "Ask me on another device first", through the real app core against a
//! real box: a tablet that joins through the keychain waits, the phone
//! allows it or refuses it, and a code from the phone lets it in at once.

use std::sync::Arc;

use sprite_core::{JoinWait, LockState, Sprite, answer_run};

mod common;
use common::{Secrets, TestBox};

#[test]
fn a_device_that_joins_through_the_keychain_waits_to_be_allowed() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let open = |name: &str, secrets: Arc<Secrets>| Sprite::open(tmp.path().join(name).to_string_lossy().into_owned(), secrets).unwrap();
    let icloud = Arc::default();

    let phone_secrets = Secrets::new(&icloud);
    let phone = open("phone", phone_secrets.clone());
    phone.claim_with_link(sprite_box.link(), None, "Samira".into(), "iPhone".into()).unwrap();
    // The switch is on from the start, before the keychain carries
    // anything, and carrying the Sprite leaves it on.
    assert!(phone.ask_first().unwrap());
    assert!(phone.carry(true).unwrap());
    assert!(phone.ask_first().unwrap());

    // ---- allowed ----
    let tablet_secrets = Secrets::new(&icloud);
    let tablet = open("tablet", tablet_secrets.clone());
    tablet.join_carried("iPad".into()).unwrap();
    assert!(!tablet.is_paired() && tablet.join_waiting());
    assert_eq!(tablet.join_wait().unwrap(), JoinWait::Waiting);
    // Nothing it asks for is done, and the box says why.
    let err = tablet.status().unwrap_err();
    assert!(err.to_string().contains("waits for one of your other devices"), "{err}");
    // It still waits after the app was closed and opened again.
    drop(tablet);
    let tablet = open("tablet", tablet_secrets);
    assert!(tablet.join_waiting());
    assert_eq!(tablet.join_wait().unwrap(), JoinWait::Waiting);

    let devices = phone.devices().unwrap();
    let shown: Vec<_> = devices.iter().map(|d| (d.name.as_str(), d.how.as_str(), d.waiting)).collect();
    assert_eq!(shown, [("iPhone", "claim", false), ("iPad", "icloud", true)]);
    let asked = phone.notices(20).unwrap();
    let ask = asked.iter().find(|n| n.title == "Allow a new device?").expect("the phone is asked");
    assert_eq!(ask.run, format!("device:{}", devices[1].id));
    assert_eq!(ask.choices, ["allow", "refuse"]);

    phone.allow_device(devices[1].id.clone()).unwrap();
    assert_eq!(tablet.join_wait().unwrap(), JoinWait::Joined);
    assert!(tablet.is_paired() && !tablet.join_waiting() && !tablet.needs_keys());
    assert_eq!(tablet.join_wait().unwrap(), JoinWait::Joined, "asking again changes nothing");
    let status = tablet.status().unwrap();
    assert_eq!(
        (status.state, status.person_name.as_str(), status.needs_keys),
        (LockState::Ready, "Samira", false)
    );
    assert!(phone.devices().unwrap().iter().all(|d| !d.waiting));
    // The question is closed: nothing is left to answer.
    assert!(phone.notices(20).unwrap().iter().all(|n| n.choices.is_empty()));
    // Allowing it twice is refused: nothing waits under that name.
    assert!(phone.allow_device(devices[1].id.clone()).is_err());

    // ---- refused, from the notification's button ----
    let second = open("second", Secrets::new(&icloud));
    second.join_carried("Old iPad".into()).unwrap();
    assert_eq!(second.join_wait().unwrap(), JoinWait::Waiting);
    let waiting = phone.devices().unwrap().into_iter().find(|d| d.waiting).unwrap();
    assert_eq!(waiting.name, "Old iPad");
    assert!(!answer_run(phone_secrets.clone(), format!("device:{}", waiting.id), "maybe".into()));
    assert!(answer_run(phone_secrets.clone(), format!("device:{}", waiting.id), "refuse".into()));
    assert_eq!(second.join_wait().unwrap(), JoinWait::TurnedAway);
    // It has forgotten the box, and the keychain still offers the Sprite.
    assert!(!second.is_paired() && !second.join_waiting());
    assert!(second.join_wait().is_err());
    assert!(second.carried_sprite().is_some());
    assert!(phone.devices().unwrap().iter().all(|d| d.name != "Old iPad"));

    // ---- allowed while the box is locked: in, and the keys follow ----
    let third = open("third", Secrets::new(&icloud));
    third.join_carried("Mac".into()).unwrap();
    assert_eq!(third.join_wait().unwrap(), JoinWait::Waiting);
    let waiting = phone.devices().unwrap().into_iter().find(|d| d.waiting).unwrap();
    phone.allow_device(waiting.id).unwrap();
    phone.lock_now().unwrap();
    assert_eq!(third.join_wait().unwrap(), JoinWait::Locked);
    assert!(third.is_paired() && third.needs_keys());
    phone.unlock().unwrap();
    assert_eq!(third.join_wait().unwrap(), JoinWait::Joined);
    assert!(!third.needs_keys());

    // ---- a code from the phone is a yes: no more waiting ----
    let fourth = open("fourth", Secrets::new(&icloud));
    fourth.join_carried("Laptop".into()).unwrap();
    assert!(fourth.join_waiting());
    let made = phone.add_device().unwrap();
    fourth.join_with_link(made.link, None, "Laptop".into()).unwrap();
    assert!(fourth.is_paired() && !fourth.join_waiting() && !fourth.needs_keys());
    assert_eq!(fourth.status().unwrap().person_name, "Samira");
    assert!(phone.devices().unwrap().iter().all(|d| !d.waiting));

    // ---- switched off: in at once ----
    assert!(!phone.set_ask_first(false).unwrap());
    let fifth = open("fifth", Secrets::new(&icloud));
    fifth.join_carried("Watch".into()).unwrap();
    assert!(fifth.is_paired() && !fifth.join_waiting());
    assert_eq!(fifth.join_wait().unwrap(), JoinWait::Joined);

    sprite_box.rt.shutdown_timeout(std::time::Duration::from_secs(2));
}
