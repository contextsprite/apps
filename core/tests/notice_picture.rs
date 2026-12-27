//! A notice with a picture, such as who rang: the notification extension
//! gets the picture with the words, and the app gets its id.

use std::sync::Arc;

use serde_json::json;
use sprite_core::{Sprite, notice_text};
use sprite_testkit::Agent;

mod common;
use common::{Secrets, TestBox};

const GIF: &[u8] =
    b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;";

#[test]
fn a_notice_brings_its_picture() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let secrets = Secrets::new(&Arc::default());
    let phone = Sprite::open(tmp.path().join("phone").to_string_lossy().into_owned(), secrets.clone()).unwrap();
    phone.claim_with_link(sprite_box.link(), None, "Samira".into(), "iPhone".into()).unwrap();
    let photo = phone.attach("front-door.gif".into(), GIF.to_vec(), String::new()).unwrap();

    let setup = phone.add_agent("claude".into()).unwrap();
    let config: serde_json::Value = serde_json::from_str(&setup.config_json).unwrap();
    let agent = sprite_box
        .rt
        .block_on(Agent::connect(sprite_box.addr, config["cert_pem"].as_str().unwrap(), &setup.token));
    for (name, picture) in [("With", photo.id.as_str()), ("Without", "not-there")] {
        let def = json!({ "name": name, "start": { "now": true }, "initial": "TELL", "states": { "TELL": {
            "entry": [{ "tell": name, "text": "Someone rang.", "picture": picture }], "final": true } } });
        let made = sprite_box.rt.block_on(agent.call("workflow_propose", json!({ "workflow": def })));
        phone
            .enable_workflow(made["id"].as_str().unwrap_or_else(|| panic!("{made}")).into(), true)
            .unwrap();
    }

    let mut told = Vec::new();
    for _ in 0..100 {
        told = phone.notices(20).unwrap();
        if told.len() >= 2 {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let of = |title: &str| told.iter().find(|n| n.title == title).unwrap_or_else(|| panic!("no notice {title}"));
    assert_eq!(of("With").picture, photo.id);
    let shown = notice_text(secrets.clone(), of("With").seq).unwrap();
    assert_eq!((shown.text.as_str(), shown.picture_name.as_str()), ("Someone rang.", "front-door.gif"));
    assert_eq!(shown.picture, GIF);
    // One that is not on the box: the words come without it.
    assert!(of("Without").picture.is_empty());
    let shown = notice_text(secrets, of("Without").seq).unwrap();
    assert_eq!((shown.text.as_str(), shown.picture.len()), ("Someone rang.", 0));

    sprite_box.rt.shutdown_timeout(std::time::Duration::from_secs(2));
}
