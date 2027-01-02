//! A desktop holds a connection to its box and hears of notices on it; and
//! what its app asks on its own is not the person using it.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::json;
use sprite_core::Sprite;
use sprite_core::held::{HeldListener, HeldNotice, touched, watch_touches};
use sprite_testkit::Agent;

mod common;
use common::{Secrets, TestBox};

#[derive(Default)]
struct Heard(Mutex<Vec<HeldNotice>>);

impl HeldListener for Heard {
    fn notice(&self, notice: HeldNotice) {
        self.0.lock().unwrap().push(notice);
    }
}

#[test]
fn a_desktop_hears_of_notices_and_its_own_asking_is_not_use() {
    let tmp = tempfile::tempdir().unwrap();
    // A device stays in use for two seconds here, not five minutes.
    let sprite_box = TestBox::start_with(&tmp.path().join("box"), |config| config.in_use_secs = 2);
    let desk = Arc::new(Sprite::open(tmp.path().join("desk").to_string_lossy().into_owned(), Secrets::new(&Arc::default())).unwrap());
    desk.claim_with_link(sprite_box.link(), None, "Samira".into(), "Desk".into()).unwrap();
    let setup = desk.add_agent("claude".into()).unwrap();
    let config: serde_json::Value = serde_json::from_str(&setup.config_json).unwrap();
    let agent = sprite_box
        .rt
        .block_on(Agent::connect(sprite_box.addr, config["cert_pem"].as_str().unwrap(), &setup.token));

    // ---- a notice the box has is told on the connection, with its words ----
    let heard = Arc::new(Heard::default());
    let hold = desk.hold(heard.clone());
    std::thread::sleep(Duration::from_secs(1));
    let def = json!({ "name": "Bins", "start": { "now": true }, "initial": "TELL", "states": { "TELL": {
        "entry": [{ "tell": "Bins out tonight", "text": "The green one." }], "final": true } } });
    let made = sprite_box.rt.block_on(agent.call("workflow_propose", json!({ "workflow": def })));
    let id = made["id"].as_str().unwrap_or_else(|| panic!("{made}")).to_string();
    if made["state"] != "on" {
        desk.enable_workflow(id, true).unwrap();
    }
    let bins = |heard: &Heard| heard.0.lock().unwrap().iter().find(|n| n.title == "Bins out tonight").cloned();
    let until = Instant::now() + Duration::from_secs(15);
    while bins(&heard).is_none() {
        assert!(Instant::now() < until, "the desktop never heard of the notice: {:?}", heard.0.lock().unwrap());
        std::thread::sleep(Duration::from_millis(50));
    }
    let got = bins(&heard).unwrap();
    assert_eq!((got.text.as_str(), got.from_chat), ("The green one.", false));

    // ---- an app that watches for touches: what it asks untouched is its own ----
    let this = |desk: &Sprite| desk.devices().unwrap().into_iter().find(|d| d.this).unwrap();
    assert!(this(&desk).in_use);
    watch_touches();
    std::thread::sleep(Duration::from_secs(3));
    assert!(!this(&desk).in_use);
    assert!(!this(&desk).in_use, "asking on its own made the device look used");
    touched();
    let _ = this(&desk);
    assert!(this(&desk).in_use);

    drop(hold);
    sprite_box.rt.shutdown_timeout(Duration::from_secs(2));
}
