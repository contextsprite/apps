//! Memory against a real box: the device makes its own assistant and
//! reads, searches and changes what the box holds through it.
mod common;

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use common::{Secrets, TestBox};
use serde_json::{Value, json};
use sprite_core::{Sprite, SpriteError};

fn ask(sprite: &Sprite, tool: &str, args: Value) -> Value {
    serde_json::from_str(&sprite.memory(tool.into(), args.to_string()).unwrap()).unwrap()
}

#[test]
fn memory_reads_and_changes_what_the_box_holds() {
    let dir = tempfile::tempdir().unwrap();
    let the_box = TestBox::start(&dir.path().join("box"));
    let synced = Arc::new(Mutex::new(BTreeMap::new()));
    let sprite = Sprite::open(dir.path().join("desk").to_str().unwrap().into(), Secrets::new(&synced)).unwrap();
    sprite.claim_with_link(the_box.link(), Some(the_box.addr.to_string()), "Person".into(), "Desk".into()).unwrap();

    sprite.memory_reach().unwrap();
    let saved = ask(&sprite, "save", json!({ "type": "note", "title": "Kettle", "text": "Descale it in March.", "fields": { "status": "open" } }));
    let id = saved["id"].as_str().unwrap().to_string();

    // The types come with counts.
    let schema = ask(&sprite, "schema", json!({}));
    let note = schema["types"].as_array().unwrap().iter().find(|t| t["type"] == "note").unwrap();
    assert_eq!(note["count"], 1);

    // Search finds it, newest first, and `query` pages.
    let found = ask(&sprite, "search", json!({ "query": "descale", "types": ["note"] }));
    assert_eq!(found["results"][0]["id"], id.as_str());
    let listed = ask(&sprite, "query", json!({ "sql": "SELECT id, title, updated FROM note ORDER BY updated DESC LIMIT 5 OFFSET 0" }));
    assert_eq!(listed["rows"][0][1], "Kettle");

    // One in full, then a change that sends the version that was read.
    let got = ask(&sprite, "get", json!({ "id": id }));
    assert_eq!(got["fields"]["status"], "open");
    let version = got["version"].as_str().unwrap();
    let changed = ask(&sprite, "update", json!({ "id": id, "version": version, "edits": [{ "op": "set_title", "title": "Kettle and iron" }] }));
    assert_ne!(changed["version"], version);
    assert_eq!(ask(&sprite, "get", json!({ "id": id }))["title"], "Kettle and iron");

    // What the box refuses is said, and only the tools Memory uses are asked for.
    assert!(matches!(sprite.memory("get".into(), json!({ "id": "nope" }).to_string()), Err(SpriteError::Refused { .. })));
    assert!(matches!(sprite.memory("send_email".into(), "{}".into()), Err(SpriteError::Invalid { .. })));

    // Only one assistant was made for all of that; removing it on the box
    // makes the next call set up a new one.
    let assistants = sprite.assistants().unwrap();
    assert_eq!(assistants.len(), 1);
    sprite.revoke_assistant(assistants[0].agent_id.clone()).unwrap();
    assert_eq!(ask(&sprite, "get", json!({ "id": id }))["title"], "Kettle and iron");
}
