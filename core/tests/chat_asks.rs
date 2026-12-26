//! What waits for the person can be answered on any of their devices: a
//! conversation open on another one hears of it.

use sprite_core::Sprite;
use sprite_testkit::Phone;

mod common;
use common::{Secrets, TestBox};

#[test]
fn an_open_conversation_hears_of_a_workflow_changed_elsewhere() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let desktop = Sprite::open(tmp.path().join("desktop").to_string_lossy().into_owned(), Secrets::new(&Default::default())).unwrap();
    desktop.claim_with_link(sprite_box.link(), None, "Samira".into(), "Desk".into()).unwrap();
    let code = desktop.add_device().unwrap().code;

    // Something else that is written is no news to a conversation.
    let from = desktop.chat(String::new(), 0).unwrap().seq;
    desktop.create_note("Bread".into()).unwrap();
    desktop.sync().unwrap();
    let news = desktop.chat_wait(from, 5).unwrap();
    assert!(news.seq > from && !news.changed && !news.asks);

    let plain = serde_json::json!({
        "name": "Hello", "events": {}, "start": { "now": true }, "initial": "END", "states": { "END": { "final": true } },
    });
    sprite_box.rt.block_on(async {
        let phone = Phone::join(sprite_box.addr, &code.replace('-', ""), "Phone").await.unwrap();
        let _: serde_json::Value = phone.post("/v1/workflows", plain).await;
    });
    let news = desktop.chat_wait(news.seq, 5).unwrap();
    assert!(!news.changed && news.asks);
}
