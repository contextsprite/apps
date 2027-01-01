//! The Mind page: what a workflow asks is on it, sorted into what can be
//! answered in a word and what Sprite waits to be handed.

use std::sync::Arc;

use serde_json::json;
use sprite_core::Sprite;
use sprite_testkit::Agent;

mod common;
use common::{Secrets, TestBox};

#[test]
fn questions_are_on_the_page_and_answered_there() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let phone = Sprite::open(tmp.path().join("phone").to_string_lossy().into_owned(), Secrets::new(&Arc::default())).unwrap();
    phone.claim_with_link(sprite_box.link(), None, "Samira".into(), "iPhone".into()).unwrap();
    let empty = phone.mind().unwrap();
    assert!(empty.things.is_empty() && empty.told.is_empty() && !empty.how.is_empty(), "{empty:?}");

    let setup = phone.add_agent("claude".into()).unwrap();
    let config: serde_json::Value = serde_json::from_str(&setup.config_json).unwrap();
    let agent = sprite_box
        .rt
        .block_on(Agent::connect(sprite_box.addr, config["cert_pem"].as_str().unwrap(), &setup.token));
    for (name, words) in [("Did it arrive?", vec!["yes", "no"]), ("The statement", vec!["skip"])] {
        let events: serde_json::Map<String, serde_json::Value> = words.iter().map(|w| (w.to_string(), json!({ "reply": w }))).collect();
        let on: Vec<_> = words.iter().map(|w| json!({ "event": w, "target": "DONE" })).collect();
        let def = json!({ "name": name, "start": { "now": true }, "events": events, "initial": "ASK", "states": {
            "ASK": { "entry": [{ "tell": name, "text": "Tell me.", "choices": words }], "on": on, "stale": { "after": "2d", "target": "DONE" } },
            "DONE": { "final": true } } });
        let made = sprite_box.rt.block_on(agent.call("workflow_propose", json!({ "workflow": def })));
        phone
            .enable_workflow(made["id"].as_str().unwrap_or_else(|| panic!("{made}")).into(), true)
            .unwrap();
    }
    let wait = |things: usize, missing: usize| {
        for _ in 0..100 {
            let page = phone.mind().unwrap();
            if (page.things.len(), page.missing.len()) == (things, missing) {
                return page;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        panic!("not {things} and {missing}: {:?}", phone.mind());
    };
    let page = wait(1, 1);
    let asked = &page.things[0];
    assert_eq!((asked.line.as_str(), asked.think.as_str(), asked.own), ("Did it arrive?", "Tell me.", false));
    assert_eq!(page.missing[0].line, "The statement");
    assert_eq!(phone.answer_mind(asked.id.clone(), "yes".into(), vec![]).unwrap(), "");
    wait(0, 1);
    phone.answer_mind(page.missing[0].id.clone(), "skip".into(), vec![]).unwrap();
    wait(0, 0);
    // What is no longer there is not answered.
    assert!(phone.answer_mind("mnd_gone".into(), "yes".into(), vec![]).is_err());
    assert!(phone.put_away_mind("mnd_gone".into()).is_err());
    assert!(phone.later_mind("mnd_gone".into()).is_err());

    sprite_box.rt.shutdown_timeout(std::time::Duration::from_secs(2));
}

#[test]
fn a_workflow_that_comes_with_the_box_is_switched_on() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let phone = Sprite::open(tmp.path().join("phone").to_string_lossy().into_owned(), Secrets::new(&Arc::default())).unwrap();
    phone.claim_with_link(sprite_box.link(), None, "Samira".into(), "iPhone".into()).unwrap();
    let ready = phone.ready_workflows().unwrap();
    let (now, later) = (ready.first().unwrap(), ready.last().unwrap());
    assert!(now.missing.is_empty() && !now.replaces && !later.missing.is_empty(), "{ready:?}");
    phone.turn_on_ready(now.id.clone()).unwrap();
    assert!(phone.turn_on_ready(later.id.clone()).is_err());
    assert!(phone.workflows().unwrap().iter().any(|w| w.name == now.name && w.enabled));
    assert_eq!(phone.ready_workflows().unwrap().len(), ready.len() - 1);
    sprite_box.rt.shutdown_timeout(std::time::Duration::from_secs(2));
}

#[test]
fn how_i_like_things_is_a_note_to_write_in() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let phone = Sprite::open(tmp.path().join("phone").to_string_lossy().into_owned(), Secrets::new(&Arc::default())).unwrap();
    phone.claim_with_link(sprite_box.link(), None, "Samira".into(), "iPhone".into()).unwrap();
    let how = phone.mind().unwrap().how;
    phone.sync().unwrap();
    let row = phone.notes().into_iter().find(|n| n.id == how).unwrap();
    assert_eq!((row.kind.as_str(), row.title.as_str()), ("memory", "How I like things"));

    // Written as the editor does it: from an empty note, a line at a time.
    let note = phone.clone().open_note(how.clone()).unwrap();
    let shown = note.apply_lines(note.blocks(), vec!["Chase a refund after a week".into()]).unwrap();
    note.apply_lines(shown, vec!["Chase a refund after a week".into(), "Nothing after ten".into()])
        .unwrap();
    note.sync().unwrap();
    let page = phone.mind().unwrap();
    let told: Vec<&str> = page.told.iter().map(|t| t.text.as_str()).collect();
    assert_eq!(told, ["Chase a refund after a week", "Nothing after ten"]);

    // Forgotten on the page, it leaves the note as well.
    phone.put_away_mind(page.told[0].id.clone()).unwrap();
    note.sync().unwrap();
    assert_eq!(note.blocks().iter().map(|b| b.text.as_str()).collect::<Vec<_>>(), ["Nothing after ten"]);
    sprite_box.rt.shutdown_timeout(std::time::Duration::from_secs(2));
}

#[test]
fn what_was_answered_on_a_card_is_in_what_was_done() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let desk = Sprite::open(tmp.path().join("desk").to_string_lossy().into_owned(), Secrets::new(&Default::default())).unwrap();
    desk.claim_with_link(sprite_box.link(), None, "Samira".into(), "Desk".into()).unwrap();
    assert_eq!(desk.done_today().unwrap(), vec![]);

    let setup = desk.add_agent("claude".into()).unwrap();
    let config: serde_json::Value = serde_json::from_str(&setup.config_json).unwrap();
    let agent = sprite_box
        .rt
        .block_on(Agent::connect(sprite_box.addr, config["cert_pem"].as_str().unwrap(), &setup.token));
    let def = json!({ "name": "Did it arrive?", "start": { "now": true }, "events": { "yes": { "reply": "yes" }, "no": { "reply": "no" } }, "initial": "ASK", "states": {
        "ASK": { "entry": [{ "tell": "Did it arrive?", "text": "Tell me.", "choices": ["yes", "no"] }], "on": [{ "event": "yes", "target": "DONE" }, { "event": "no", "target": "DONE" }], "stale": { "after": "2d", "target": "DONE" } },
        "DONE": { "final": true } } });
    let made = sprite_box.rt.block_on(agent.call("workflow_propose", json!({ "workflow": def })));
    desk.enable_workflow(made["id"].as_str().unwrap_or_else(|| panic!("{made}")).into(), true)
        .unwrap();
    let asked = (0..100)
        .find_map(|_| {
            std::thread::sleep(std::time::Duration::from_millis(100));
            desk.mind().unwrap().things.into_iter().next()
        })
        .expect("nothing was asked");
    assert_eq!(asked.talk, Default::default());
    desk.answer_mind(asked.id.clone(), "yes".into(), vec![]).unwrap();
    let done = desk.done_today().unwrap();
    assert_eq!(
        (done.len(), done[0].id.as_str(), done[0].word.as_str()),
        (1, asked.id.as_str(), "yes"),
        "{done:?}"
    );
    // A workflow that went on is not taken back.
    assert!(!done[0].undo && desk.undo_done(asked.id).is_err());
    sprite_box.rt.shutdown_timeout(std::time::Duration::from_secs(2));
}
