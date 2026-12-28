//! A shop's page on the phone: what is open, and a note to write in.

use std::sync::Arc;

use serde_json::json;
use sprite_core::Sprite;
use sprite_testkit::Agent;

mod common;
use common::{Secrets, TestBox};

#[test]
fn a_shop_is_found_and_written_about() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let phone = Sprite::open(tmp.path().join("phone").to_string_lossy().into_owned(), Secrets::new(&Arc::default())).unwrap();
    phone.claim_with_link(sprite_box.link(), None, "Samira".into(), "iPhone".into()).unwrap();
    assert!(phone.people(String::new()).unwrap().is_empty());

    let setup = phone.add_agent("claude".into()).unwrap();
    let config: serde_json::Value = serde_json::from_str(&setup.config_json).unwrap();
    let agent = sprite_box
        .rt
        .block_on(Agent::connect(sprite_box.addr, config["cert_pem"].as_str().unwrap(), &setup.token));
    let def = json!({ "name": "Shipped", "start": { "now": true }, "initial": "KEEP", "states": { "KEEP": { "final": true,
        "entry": [{ "record": "parcel", "key": "lamp", "title": "A lamp", "fields": { "shop": "Lamp & Co", "item": "A lamp", "status": "On its way" } }] } } });
    let made = sprite_box.rt.block_on(agent.call("workflow_propose", json!({ "workflow": def })));
    phone
        .enable_workflow(made["id"].as_str().unwrap_or_else(|| panic!("{made}")).into(), true)
        .unwrap();
    let shop = (0..100)
        .find_map(|_| {
            std::thread::sleep(std::time::Duration::from_millis(100));
            phone.people("lamp & co".into()).unwrap().pop()
        })
        .expect("the shop is not listed");
    assert_eq!(
        (shop.name.as_str(), shop.line.as_str(), shop.organisation),
        ("Lamp & Co", "A lamp: On its way", true)
    );
    assert!(phone.people("vase".into()).unwrap().is_empty());

    let page = phone.someone(shop.id.clone()).unwrap();
    assert_eq!((page.sections[0].title.as_str(), page.note.as_str()), ("Still open", ""));
    let page = phone.write_about(shop.id.clone()).unwrap();
    assert!(!page.note.is_empty());
    assert_eq!(phone.write_about(shop.id).unwrap().note, page.note);
    phone.sync().unwrap();
    assert!(phone.someone("999999".into()).is_err());
    phone.open_note(page.note).unwrap();
}
