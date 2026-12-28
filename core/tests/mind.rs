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
    assert_eq!(phone.mind().unwrap(), Default::default());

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
    assert_eq!(phone.answer_mind(asked.id.clone(), "yes".into()).unwrap(), "");
    wait(0, 1);
    phone.answer_mind(page.missing[0].id.clone(), "skip".into()).unwrap();
    wait(0, 0);
    // What is no longer there is not answered.
    assert!(phone.answer_mind("mnd_gone".into(), "yes".into()).is_err());
    assert!(phone.put_away_mind("mnd_gone".into()).is_err());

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
