//! What an answer leaves waiting, shown and answered against a real box
//! whose model is a stand-in.

use std::io::{BufRead, BufReader, Read, Write};
use std::sync::Arc;
use std::time::Duration;

use serde_json::{Value, json};
use sprite_core::{ApprovalRow, Sprite, SpriteError};

use super::{answer, approval, page, still_there};
use crate::capture::tests::{Secrets, TestBox};

/// A model that uses the tool the person's words name, as
/// `{"tool": …, "input": …}`, and then says it is done.
fn model() -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = BufReader::new(stream.unwrap());
            let (mut line, mut long) = (String::new(), 0);
            while stream.read_line(&mut line).is_ok_and(|n| n > 2) {
                if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                    long = n.trim().parse().unwrap();
                }
                line.clear();
            }
            let mut asked = vec![0; long];
            stream.read_exact(&mut asked).unwrap();
            let asked: Value = serde_json::from_slice(&asked).unwrap_or_default();
            let last = asked["messages"].as_array().and_then(|m| m.last()).cloned().unwrap_or_default();
            let wish: Option<Value> = last["content"].as_str().and_then(|said| serde_json::from_str(said).ok());
            let said = match wish {
                Some(w) => json!({ "stop_reason": "tool_use", "content": [{ "type": "tool_use", "id": "use_1", "name": w["tool"], "input": w["input"] }] }),
                None => json!({ "id": "a-model", "stop_reason": "end_turn", "content": [{ "type": "text", "text": "Done." }] }),
            }
            .to_string();
            let _ = write!(
                stream.get_mut(),
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{said}",
                said.len()
            );
        }
    });
    url
}

/// The latest answer, once it is as wanted.
fn until(sprite: &Sprite, what: &str, ready: impl Fn(&Value) -> bool) -> Value {
    let mut last = Value::Null;
    for _ in 0..150 {
        let shown = page(sprite, String::new(), 0).unwrap();
        last = shown["messages"].as_array().unwrap().last().cloned().unwrap_or_default();
        if last["thinking"] == false && ready(&last) {
            return last;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    panic!("waited for {what}: {last:#}");
}

fn ask(sprite: &Sprite, tool: &str, input: Value) -> Value {
    sprite.say(String::new(), json!({ "tool": tool, "input": input }).to_string(), vec![]).unwrap();
    until(sprite, tool, |m| m["mine"] == false)
}

fn id(wait: &Value) -> String {
    wait["id"].as_str().unwrap().to_string()
}

#[test]
fn what_an_answer_left_waiting_is_shown_whole_and_answered_once() {
    let tmp = tempfile::tempdir().unwrap();
    // A mail plugin with nothing in it: an approved message goes nowhere.
    let plugins = tmp.path().join("plugins");
    std::fs::create_dir(&plugins).unwrap();
    let mail = json!({
        "id": "mail", "name": "Mail", "writes": ["email"], "settings": [{ "name": "user", "label": "Address" }],
        "actions": [{ "name": "send", "about": "Send an email.", "approval": "always", "input": { "type": "object" } }],
    });
    std::fs::write(plugins.join("mail.json"), mail.to_string()).unwrap();
    std::fs::write(plugins.join("mail.wasm"), b"empty").unwrap();
    // No other test in this program has a model to ask.
    unsafe { std::env::set_var("SPRITE_MODEL_URL", model()) };
    let sprite_box = TestBox::start_with(&tmp.path().join("box"), |config| config.connectors = plugins);
    let open = |name: &str| Sprite::open(tmp.path().join(name).to_string_lossy().into_owned(), Arc::new(Secrets::default())).unwrap();
    let desktop = open("desktop");
    desktop.claim_with_link(sprite_box.link(), None, "Samira".into(), "Desk".into()).unwrap();
    let phone = open("phone");
    phone.join_with_code(sprite_box.addr.to_string(), desktop.add_device().unwrap().code, "Phone".into()).unwrap();
    desktop.set_model_key("a-key".into()).unwrap();
    desktop.add_source("mail".into(), "Home mail".into(), [("user".to_string(), "samira@example.org".to_string())].into()).unwrap();

    // ---- a card, with its parts ----
    let rows = json!([{ "lead": "Fri", "title": "A bell", "detail": "The Bike Shop", "figure": "DHL" }]);
    let m = ask(&desktop, "card_show", json!({ "title": "Parcels", "headline": "1 on the way", "sections": [{ "title": "This week", "rows": rows }] }));
    assert_eq!(m["waits"], json!([]));
    assert_eq!(m["cards"][0]["parts"], json!([{ "title": "This week", "empty": "", "lines": rows }]));

    // ---- an approval: all of it is shown, and it is answered once ----
    let message = json!({ "to": ["sam@example.org"], "cc": ["kim@example.org"], "subject": "Saturday", "body": "Shall we say ten?" });
    let m = ask(&desktop, "send_email", message.clone());
    let wait = &m["waits"][0];
    assert_eq!((wait["kind"].as_str(), wait["open"].as_bool()), (Some("approval"), Some(true)));
    assert_eq!(wait["question"], "Saturday");
    assert_eq!(wait["facts"], json!([["From", "Home mail"], ["To", "sam@example.org"], ["Cc", "kim@example.org"]]));
    assert_eq!((wait["text"].as_str(), wait["choices"][0][0].as_str()), (Some("Shall we say ten?"), Some("yes")));
    // Only a plain yes is one: anything else leaves it waiting.
    for word in ["Yes", "ok", ""] {
        assert!(answer(&desktop, "approval", id(wait), word.into()).is_err());
    }
    assert!(page(&desktop, String::new(), 0).unwrap()["messages"].as_array().unwrap().last().unwrap()["waits"][0]["open"] == true);
    answer(&desktop, "approval", id(wait), "no".into()).unwrap();
    let after = until(&desktop, "the refusal", |m| m["waits"][0]["open"] == false);
    assert_eq!(after["waits"][0]["answer"], "Not sent. You declined it.");
    assert!(answer(&desktop, "approval", id(wait), "yes".into()).unwrap_err().to_string().contains("already answered"));

    // Answered on the phone, the conversation here hears of it and shows it.
    let wait = ask(&desktop, "send_email", message)["waits"][0].clone();
    let from = page(&desktop, String::new(), 0).unwrap()["seq"].as_u64().unwrap();
    phone.answer_approval(id(&wait), true).unwrap();
    assert!(desktop.chat_wait(from, 10).unwrap().asks);
    let after = until(&desktop, "the result", |m| m["waits"][0]["answer"].as_str().is_some_and(|a| a.starts_with("Not sent: ")));
    assert_eq!(after["waits"][0]["question"], "Saturday");

    // ---- a plain workflow is on at once, and its run asks yes or no ----
    let asks = json!({
        "name": "Office", "events": {}, "start": { "now": true }, "initial": "ASK",
        "states": { "ASK": { "ask": { "question": "Log the office?", "yes": "END", "no": "END", "no_answer": "END", "within": "1h" } }, "END": { "final": true } },
    });
    ask(&desktop, "workflow_propose", json!({ "workflow": asks }));
    let m = until(&desktop, "the question", |m| m["waits"][0]["kind"] == "run");
    let wait = &m["waits"][0];
    assert_eq!((&wait["title"], &wait["question"]), (&json!("Office"), &json!("Log the office?")));
    assert_eq!(wait["choices"], json!([["yes", "yes"], ["no", "no"]]));
    assert!(answer(&desktop, "run", id(wait), "perhaps".into()).is_err());
    answer(&desktop, "run", id(wait), "yes".into()).unwrap();
    let after = until(&desktop, "the answer", |m| m["waits"][0]["open"] == false);
    assert_eq!((&after["waits"][0]["question"], &after["waits"][0]["answer"]), (&json!("Office"), &json!("You said yes.")));
    assert_eq!(after["waits"][0]["id"], wait["workflow"]);

    // ---- a choice of words ----
    let words = json!({
        "name": "Bins", "events": { "DONE": { "reply": "done" }, "LATER": { "reply": "later" } }, "start": { "now": true }, "initial": "TOLD",
        "states": {
            "TOLD": { "entry": [{ "tell": "Put the bins out", "choices": ["done", "later"] }], "on": [{ "event": "DONE", "target": "END" }, { "event": "LATER", "target": "END" }], "stale": { "after": "1h", "target": "END" } },
            "END": { "final": true },
        },
    });
    ask(&desktop, "workflow_propose", json!({ "workflow": words }));
    let m = until(&desktop, "the choice", |m| m["waits"][0]["kind"] == "run");
    let wait = &m["waits"][0];
    assert_eq!((&wait["question"], &wait["choices"]), (&json!("Put the bins out"), &json!([["done", "done"], ["later", "later"]])));
    answer(&desktop, "run", id(wait), "later".into()).unwrap();
    let after = until(&desktop, "the answer", |m| m["waits"][0]["open"] == false);
    assert_eq!(after["waits"][0]["answer"], "You answered “later”.");

    // ---- a workflow that waits for a yes ----
    let old = id(&after["waits"][0]);
    let waiting = |name: &str| {
        let mut new = words.clone();
        new["name"] = name.into();
        // It starts by itself where the old one did not: one that does no more is changed without asking.
        new["start"] = json!({ "every": { "freq": "daily", "at": "07:00" } });
        let m = ask(&desktop, "workflow_propose", json!({ "workflow": new, "replaces": old }));
        let wait = m["waits"][0].clone();
        assert_eq!((&wait["kind"], &wait["open"], &wait["question"]), (&json!("workflow"), &json!(true), &json!(name)));
        assert!(wait["text"].as_str().unwrap().contains("Put the bins out"), "{wait:#}");
        assert!(wait["note"].as_str().unwrap().contains("takes the place of “Bins”"), "{wait:#}");
        wait
    };
    let wait = waiting("Bins, twice");
    answer(&desktop, "workflow", id(&wait), "no".into()).unwrap();
    let after = until(&desktop, "the refusal", |m| m["waits"][0]["open"] == false);
    assert_eq!(after["waits"][0]["answer"], "Declined or removed.");
    // Removed just after it was listed: gone, not a failure of the whole page.
    assert!(still_there(&desktop, &id(&wait)).unwrap().is_none());
    assert!(still_there(&desktop, &old).unwrap().is_some());
    let wait = waiting("Bins, again");
    answer(&desktop, "workflow", id(&wait), "yes".into()).unwrap();
    // A late "Decline" does not remove what is on by now.
    assert!(matches!(answer(&desktop, "workflow", id(&wait), "no".into()), Err(SpriteError::Invalid { .. })));
    assert!(desktop.workflow(id(&wait)).unwrap().enabled);
}

#[test]
fn an_action_that_is_no_message_shows_its_whole_input() {
    let lock = ApprovalRow {
        id: "ask_1".into(),
        source_name: "Front door".into(),
        action: "send".into(),
        about: "Unlock the door.".into(),
        asked_by: "Sprite".into(),
        asked_at: 1,
        state: "waiting".into(),
        result: String::new(),
        to: vec![],
        cc: vec![],
        subject: String::new(),
        body: String::new(),
        input_json: "{ \"lock\": \"front\" }".into(),
    };
    let shown = approval(&lock);
    assert_eq!((&shown["title"], &shown["question"]), (&json!("Sprite wants to use Front door"), &json!("Unlock the door.")));
    assert_eq!((&shown["text"], &shown["facts"], &shown["choices"][0]), (&json!(lock.input_json), &json!([]), &json!(["yes", "Allow"])));
}
