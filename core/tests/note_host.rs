//! The host of the bound editor (editor/BINDING.md) on a note held by the
//! core, against a real box: the editor's edits reach the box, a second
//! writer's edits come back as small changes with a counter, an edit made
//! before a change it had not seen lands on its letters, and a refused edit
//! is an error.

use std::sync::Arc;
use std::time::Instant;

use serde_json::{Value, json};
use sprite_core::Sprite;
use sprite_core::note_host::NoteHost;

mod common;
use common::{Secrets, TestBox};

#[test]
fn the_editor_and_a_second_writer_share_a_note_through_the_box() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let open = |name: &str| Sprite::open(tmp.path().join(name).to_string_lossy().into_owned(), Secrets::new(&Arc::default())).unwrap();
    let phone = open("phone");
    phone.claim_with_link(sprite_box.link(), None, "Sam".into(), "Phone".into()).unwrap();
    let desktop = open("desktop");
    desktop
        .join_with_code(sprite_box.addr.to_string(), phone.add_device().unwrap().code, "Desk".into())
        .unwrap();

    // The desktop makes a note and opens it in the editor.
    let id = desktop.create_note("First paragraph.".into()).unwrap();
    let host = NoteHost::new(desktop.clone().open_note(id.clone()).unwrap());
    let opened = host.open();
    assert_eq!((opened["counter"].as_u64(), opened["applied"].as_u64()), (Some(0), Some(0)));
    let first = opened["blocks"][0]["id"].as_str().unwrap().to_string();
    assert_eq!(opened["blocks"][0]["marks"], json!([]));

    // The person types, and splits the block: the new block has the editor's name.
    host.apply(
        &[
            json!({ "op": "insert_text", "block": first, "offset": 16, "text": " Typed here." }),
            json!({ "op": "insert_block", "at": { "after": first }, "id": "made-by-editor", "kind": "task", "level": 0, "checked": false, "text": "Buy milk" }),
        ],
        0,
    )
    .unwrap();
    assert!(host.unsent());
    let started = Instant::now();
    assert_eq!(host.sync().unwrap(), None, "nobody else wrote");
    println!("one sync with the box on this machine: {:.1} ms", started.elapsed().as_secs_f64() * 1000.0);
    assert!(!host.unsent());

    // The phone has it, and writes before the caret in the first block and in a block of its own.
    phone.sync().unwrap();
    let theirs = phone.clone().open_note(id.clone()).unwrap();
    assert_eq!(
        theirs.blocks().iter().map(|b| b.text.clone()).collect::<Vec<_>>(),
        ["First paragraph. Typed here.", "Buy milk"]
    );
    theirs.insert_text(theirs.blocks()[0].id.clone(), 0, "[phone] ".into()).unwrap();
    theirs.add_block(None, "paragraph".into(), "From the phone.".into()).unwrap();
    theirs.sync().unwrap();

    // Before the desktop hears of it, the person types after "First" (offset 5).
    host.apply(&[json!({ "op": "insert_text", "block": first, "offset": 5, "text": "!" })], 0)
        .unwrap();
    let batch = host.sync().unwrap().expect("the phone's edits change what the editor shows");
    assert_eq!((batch["counter"].as_u64(), batch["applied"].as_u64()), (Some(1), Some(2)));
    let changes = batch["changes"].as_array().unwrap();
    assert_eq!(
        changes[0],
        json!({ "op": "insert_text", "block": first, "offset": 0, "text": "[phone] " }),
        "{changes:?}"
    );
    assert!(
        changes
            .iter()
            .any(|c| c["op"] == "insert_block" && c["text"] == "From the phone." && c["at"] == json!({ "after": "made-by-editor" })),
        "{changes:?}"
    );
    // That sync also carried the "!" up: it was typed before the box was asked.
    assert!(!host.unsent());

    // An edit the editor made without having seen that batch (seen 0): it is moved past the phone's text.
    host.apply(&[json!({ "op": "insert_text", "block": first, "offset": 6, "text": "?" })], 0)
        .unwrap();
    // One made after seeing it (seen 1) is taken as it is.
    host.apply(&[json!({ "op": "insert_text", "block": "made-by-editor", "offset": 8, "text": "." })], 1)
        .unwrap();
    let texts = |blocks: &Value| {
        blocks
            .as_array()
            .unwrap()
            .iter()
            .map(|b| b["text"].as_str().unwrap().to_string())
            .collect::<Vec<_>>()
    };
    assert_eq!(
        texts(&host.open()["blocks"]),
        ["[phone] First!? paragraph. Typed here.", "Buy milk.", "From the phone."]
    );

    // A refused edit is an error, and the note is as it was.
    let why = host
        .apply(
            &[json!({ "op": "set_mark", "block": first, "start": 0, "end": 5, "name": "bold", "value": true })],
            1,
        )
        .unwrap_err();
    assert!(why.contains("formatting"), "{why}");
    assert!(
        host.apply(&[json!({ "op": "insert_text", "block": first, "offset": 9999, "text": "x" })], 1)
            .is_err()
    );
    let again = host.open();
    assert_eq!((again["counter"].as_u64(), again["applied"].as_u64()), (Some(1), Some(6)));
    assert_eq!(texts(&again["blocks"])[0], "[phone] First!? paragraph. Typed here.");

    // Both ends agree.
    assert_eq!(host.sync().unwrap(), None);
    theirs.sync().unwrap();
    assert_eq!(theirs.blocks().iter().map(|b| b.text.clone()).collect::<Vec<_>>(), texts(&again["blocks"]));
    assert!(
        desktop
            .notes()
            .iter()
            .any(|n| n.id == id && !n.unsynced && n.title.starts_with("[phone] First"))
    );
}
