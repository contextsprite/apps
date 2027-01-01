//! Conversations are named for what was said, archived, found and brought
//! back. The model is a stand-in.

use std::io::{Read, Write};

use sprite_core::{SharedFile, Sprite, share_to_chat};

mod common;
use common::{Secrets, TestBox};

/// A model that says the same to everything.
fn model() -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let (mut stream, mut got, mut buf) = (stream.unwrap(), Vec::new(), [0; 8192]);
            // The whole request, so the other side is done writing.
            loop {
                let n = stream.read(&mut buf).unwrap_or(0);
                got.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&got).to_lowercase();
                let Some((head, _)) = text.split_once("\r\n\r\n") else {
                    if n == 0 { break } else { continue }
                };
                let length = head.lines().find_map(|l| l.strip_prefix("content-length:")?.trim().parse().ok()).unwrap_or(0);
                if n == 0 || got.len() >= head.len() + 4 + length {
                    break;
                }
            }
            let body =
                r#"{"id":"a-model","usage":{"input_tokens":1,"output_tokens":1},"stop_reason":"end_turn","content":[{"type":"text","text":"In the shed."}]}"#;
            let _ = write!(
                stream,
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    url
}

#[test]
fn a_conversation_is_named_archived_found_and_deleted() {
    // SAFETY: the only test in this program, before it starts anything that reads it.
    unsafe { std::env::set_var("SPRITE_MODEL_URL", model()) };
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let secrets = Secrets::new(&Default::default());
    let desk = Sprite::open(tmp.path().join("desk").to_string_lossy().into_owned(), secrets.clone()).unwrap();
    desk.claim_with_link(sprite_box.link(), None, "Samira".into(), "Desk".into()).unwrap();
    // Nobody said anything yet, so there is none, not even the first one.
    assert_eq!(desk.conversations(String::new()).unwrap(), vec![]);

    desk.set_model_key("a-key".into()).unwrap();
    let made = desk.new_thread().unwrap();
    desk.say(made.id.clone(), "Where is the bike & the pump?".into(), vec![]).unwrap();
    let answered = (0..100).any(|_| {
        std::thread::sleep(std::time::Duration::from_millis(100));
        desk.chat(made.id.clone(), 0).unwrap().messages.iter().any(|m| m.text == "In the shed.")
    });
    assert!(answered, "{:?}", desk.chat(made.id.clone(), 0));
    let all = desk.conversations(String::new()).unwrap();
    assert_eq!(all.len(), 1, "{all:?}");
    assert!(
        all[0].title.starts_with("Where is the bike") && !all[0].archived && all[0].card.is_empty(),
        "{all:?}"
    );

    assert!(desk.archive_conversation(made.id.clone(), true).unwrap().archived);
    // It is out of the way, and still found by what was said in it.
    assert!(desk.conversations(String::new()).unwrap()[0].archived);
    assert_eq!(desk.conversations("bike & the".into()).unwrap()[0].id, made.id);
    assert_eq!(desk.conversations("accordion".into()).unwrap(), vec![]);
    assert!(!desk.archive_conversation(made.id.clone(), false).unwrap().archived);

    desk.forget_chat(made.id).unwrap();
    assert_eq!(desk.conversations(String::new()).unwrap(), vec![]);

    // What is shared from another app is a conversation of its own.
    let list = SharedFile {
        name: "list.txt".into(),
        data: b"Bread, tea".to_vec(),
    };
    assert_eq!(share_to_chat(secrets.clone(), "What is missing here?".into(), vec![list]), "");
    let all = desk.conversations(String::new()).unwrap();
    assert_eq!(all.len(), 1, "{all:?}");
    assert!(!all[0].id.is_empty());
    let said = desk.chat(all[0].id.clone(), 0).unwrap().messages;
    assert_eq!((said[0].text.as_str(), said[0].files.len()), ("What is missing here?", 1));
    assert_eq!(desk.chat(String::new(), 0).unwrap().messages, vec![]);

    // One that could not be said leaves no empty conversation behind.
    assert_ne!(share_to_chat(secrets, String::new(), vec![]), "");
    assert_eq!(desk.conversations(String::new()).unwrap().len(), 1);
    sprite_box.rt.shutdown_timeout(std::time::Duration::from_secs(2));
}
