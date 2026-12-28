//! Slice 1 through the real app core: a phone claims a fresh box, writes a
//! note offline, an agent edits it over MCP, and the phone ends up showing
//! both changes with its caret where it was.

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use serde_json::json;
use sprite_core::{LockState, ProblemAbout, ProblemKind, SecretStore, Sprite, SpriteError};
use sprite_proto::ClaimLink;
use sprite_testkit::{Agent, wait_until_up};

#[derive(Default)]
struct MemorySecrets(Mutex<BTreeMap<String, Vec<u8>>>);

impl SecretStore for MemorySecrets {
    fn get(&self, name: String) -> Option<Vec<u8>> {
        self.0.lock().unwrap().get(&name).cloned()
    }
    fn set(&self, name: String, value: Vec<u8>) {
        self.0.lock().unwrap().insert(name, value);
    }
    fn remove(&self, name: String) {
        self.0.lock().unwrap().remove(&name);
    }
}

struct TestBox {
    rt: tokio::runtime::Runtime,
    task: tokio::task::JoinHandle<()>,
    addr: SocketAddr,
    data: std::path::PathBuf,
}

impl TestBox {
    fn start(data: &std::path::Path, addr: Option<SocketAddr>) -> Self {
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let addr = addr.unwrap_or_else(|| {
            let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
            format!("127.0.0.1:{port}").parse().unwrap()
        });
        let config = sprited::Config {
            advertised: addr.to_string(),
            ..sprited::Config::new(data, addr)
        };
        let task = rt.spawn(async move { sprited::run(config).await.unwrap() });
        rt.block_on(wait_until_up(addr));
        TestBox {
            rt,
            task,
            addr,
            data: data.to_path_buf(),
        }
    }

    /// Stop the box the hard way, as a power cut would, and wait for it to go.
    fn stop(self) -> (std::path::PathBuf, SocketAddr) {
        self.task.abort();
        let _ = self.rt.block_on(self.task);
        self.rt.shutdown_timeout(std::time::Duration::from_secs(2));
        (self.data, self.addr)
    }

    fn link(&self) -> String {
        std::fs::read_to_string(self.data.join("claim.txt"))
            .unwrap()
            .lines()
            .nth(1)
            .unwrap()
            .to_string()
    }
}

#[test]
fn phone_note_agent_edit_merge_and_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"), None);
    let phone_dir = tmp.path().join("phone").to_string_lossy().into_owned();
    let secrets = Arc::new(MemorySecrets::default());
    let phone = Sprite::open(phone_dir.clone(), secrets.clone()).unwrap();
    assert!(!phone.is_paired());

    // ---- pair by the link in the box's log ----
    let link = sprite_box.link();
    let preview = phone.read_claim_link(link.clone()).unwrap();
    assert_eq!(preview.addr, sprite_box.addr.to_string());
    assert_eq!(preview.box_key, phone.box_key_at(preview.addr.clone()).unwrap());

    // A link whose fingerprint belongs to some other box is refused before
    // any code is sent.
    let mut forged = ClaimLink::parse(&link).unwrap();
    forged.fingerprint = "00".repeat(32);
    let err = phone.claim_with_link(forged.to_url(), None, "Samira".into(), "iPhone".into()).unwrap_err();
    assert!(matches!(err, SpriteError::Refused { .. }), "{err}");
    let err = phone
        .claim_with_code(preview.addr.clone(), "AAAA-AAAA".into(), "Samira".into(), "iPhone".into())
        .unwrap_err();
    assert!(err.to_string().contains("wrong claim code"), "{err}");

    phone.claim_with_link(link, None, "Samira".into(), "iPhone".into()).unwrap();
    assert!(phone.is_paired());
    let status = phone.status().unwrap();
    assert_eq!(
        (status.state, status.person_name.as_str(), status.role.as_str()),
        (LockState::Ready, "Samira", "admin")
    );

    // The box says what machine it is on; the model was asked nothing yet.
    let machine = phone.machine().unwrap();
    assert!(machine.cores >= 1 && machine.memory_mb > 0, "{machine:?}");
    assert!(phone.model_use(30).unwrap().is_empty() && phone.model_calls(50).unwrap().is_empty());
    assert!(phone.model_call(1).is_err());

    // ---- this broke for me ----
    // Nothing reported yet; the box lists request recording, off.
    assert!(phone.problems(50).unwrap().is_empty());
    let experiments = phone.experiments().unwrap();
    assert!(experiments.iter().any(|e| e.name == "request_recording" && !e.on), "{experiments:?}");
    // A report made with nothing on keeps no experiment.
    let plain = phone
        .report_problem("Today".into(), ProblemAbout::Nothing, ProblemKind::Slower, "  ".into())
        .unwrap();
    assert_eq!((plain.place.as_str(), plain.kind, plain.said.as_str()), ("Today", ProblemKind::Slower, ""));
    assert!(plain.experiments.is_empty() && !plain.seen && plain.about == ProblemAbout::Nothing);
    // One made about an answer while an experiment is on keeps its name.
    let on = phone.set_experiment("request_recording".into(), true).unwrap();
    assert!(on.iter().any(|e| e.name == "request_recording" && e.on));
    let about = ProblemAbout::Answer { thread: "t1".into(), seq: 7 };
    let answer = phone
        .report_problem("chat".into(), about.clone(), ProblemKind::WrongAnswer, " It named the wrong day. ".into())
        .unwrap();
    assert_eq!(answer.experiments, ["Request recording"]);
    assert_eq!((answer.about.clone(), answer.said.as_str()), (about.clone(), "It named the wrong day."));
    // Switching it off later does not change what the report says was on.
    phone.set_experiment("request_recording".into(), false).unwrap();
    let run = phone
        .report_problem(
            "workflow".into(),
            ProblemAbout::Run { id: "run-1".into() },
            ProblemKind::RefusedOrStuck,
            String::new(),
        )
        .unwrap();
    assert!(run.experiments.is_empty());
    let all = phone.problems(50).unwrap();
    assert_eq!(all.iter().map(|p| p.id).collect::<Vec<_>>(), [run.id, answer.id, plain.id], "newest first");
    assert_eq!(all[0].about, ProblemAbout::Run { id: "run-1".into() });
    assert_eq!(
        (all[1].experiments.clone(), all[1].about.clone()),
        (vec!["Request recording".to_string()], about)
    );
    // Looked at: only that one.
    phone.problem_seen(answer.id).unwrap();
    let seen: Vec<bool> = phone.problems(50).unwrap().iter().map(|p| p.seen).collect();
    assert_eq!(seen, [false, true, false]);
    assert!(phone.problem_seen(9999).is_err());
    assert!(phone.set_experiment("no_such".into(), true).is_err());
    // The newest only, when that is all that is asked for.
    assert_eq!(phone.problems(1).unwrap().len(), 1);

    // ---- write a quick note and sync it ----
    let id = phone.create_note("Buy milk\nCall the plumber about the boiler".into()).unwrap();
    assert!(phone.notes()[0].unsynced);
    phone.sync().unwrap();
    assert_eq!(
        phone.notes(),
        [sprite_core::NoteRow {
            id: id.clone(),
            kind: "note".into(),
            title: "Buy milk".into(),
            updated_at: phone.notes()[0].updated_at,
            unsynced: false
        }]
    );

    // ---- an agent connects with the config the phone hands out ----
    let setup = phone.add_agent("claude".into()).unwrap();
    let config: serde_json::Value = serde_json::from_str(&setup.config_json).unwrap();
    let agent = sprite_box
        .rt
        .block_on(Agent::connect(sprite_box.addr, config["cert_pem"].as_str().unwrap(), &setup.token));
    let read = sprite_box.rt.block_on(agent.call("get", json!({ "id": id })));

    // ---- the note is open on the phone, caret after "milk" ----
    let open = phone.clone().open_note(id.clone()).unwrap();
    let blocks = open.blocks();
    let caret = open.anchor(blocks[0].id.clone(), 8).unwrap();
    open.insert_text(blocks[0].id.clone(), 8, " and eggs".into()).unwrap();

    // ---- meanwhile the agent edits what it read ----
    sprite_box.rt.block_on(agent.call(
        "update",
        json!({
            "id": id,
            "version": read["version"],
            "edits": [
                { "op": "insert_block", "at": "start", "kind": "heading", "level": 1, "text": "Saturday" },
                { "op": "replace_text", "block": blocks[0].id, "find": "Buy", "replace": "Buy oat" },
                { "op": "replace_text", "block": blocks[1].id, "find": "plumber", "replace": "plumber (020 555 0100)" },
                { "op": "insert_block", "at": { "after": blocks[1].id }, "kind": "task", "text": "Ask for a quote" }
            ]
        }),
    ));

    // ---- the phone hears about it and merges ----
    let changed = phone.wait_for_changes(5).unwrap();
    assert_eq!(changed, [id.clone()]);
    let changes = open.sync().unwrap();
    // `wait_for_changes` synced the stored copy; the open editor catches up
    // from the box on its own sync.
    assert!(changes.structure && changes.blocks.contains(&blocks[0].id), "{changes:?}");
    let merged = "# Saturday\n\nBuy oat milk and eggs\n\nCall the plumber (020 555 0100) about the boiler\n\n- [ ] Ask for a quote";
    assert_eq!(open.markdown(), merged, "the phone shows both changes merged");
    let on_box = sprite_box.rt.block_on(agent.call("get", json!({ "id": id })));
    assert_eq!(on_box["markdown"], merged, "and the box agrees");
    assert_eq!(open.writers().len(), 2);

    // The caret is still right after "milk": the agent's "oat " before it
    // moved it by four, and nothing else did.
    let now = open.resolve(caret).unwrap();
    assert_eq!((now.block.as_str(), now.offset), (blocks[0].id.as_str(), 12));
    assert_eq!(phone.notes()[0].title, "Saturday");

    // ---- the agent saves a task; the phone picks it up ----
    sprite_box.rt.block_on(agent.call("save", json!({ "type": "task", "title": "Renew passport" })));
    assert_eq!(phone.wait_for_changes(5).unwrap().len(), 1);
    assert_eq!(phone.notes().len(), 2);
    assert!(phone.access_log(10).unwrap().iter().any(|e| e.agent == "claude" && e.tool == "save"));

    // ---- the editor: what a line is, where it is, and the title ----
    let mine = phone.create_note("Packing\nsocks\nshoes".into()).unwrap();
    let list = phone.clone().open_note(mine.clone()).unwrap();
    let ids: Vec<String> = list.blocks().into_iter().map(|b| b.id).collect();
    list.set_kind(ids[0].clone(), "heading".into(), 2).unwrap();
    list.set_kind(ids[1].clone(), "task".into(), 0).unwrap();
    list.set_kind(ids[2].clone(), "task".into(), 1).unwrap();
    assert!(list.set_kind(ids[2].clone(), "table".into(), 0).is_err());
    list.move_line(ids[2].clone(), false).unwrap();
    list.move_line(ids[1].clone(), true).unwrap();
    assert_eq!(list.markdown(), "## Packing\n\n  - [ ] shoes\n- [ ] socks");
    list.move_line(ids[2].clone(), true).unwrap();
    assert_eq!(list.markdown(), "## Packing\n\n- [ ] socks\n  - [ ] shoes");
    assert_eq!(list.own_title(), "");
    list.set_title("Trip".into()).unwrap();
    assert_eq!(list.own_title(), "Trip");
    list.sync().unwrap();
    // Put away, it is off the lists here and for good; back, it is as it was.
    let there = |phone: &Sprite| phone.notes().iter().any(|n| n.id == mine);
    phone.archive_note(mine.clone(), true).unwrap();
    phone.sync().unwrap();
    assert!(!there(&phone));
    phone.archive_note(mine.clone(), false).unwrap();
    phone.sync().unwrap();
    assert!(there(&phone));
    phone.archive_note(mine.clone(), true).unwrap();

    // ---- a photo and a voice note handed to the box come back as they went ----
    let photo = [b"\x89PNG\r\n\x1a\n".as_slice(), &[7; 32]].concat();
    let kept = phone.attach("IMG_1".into(), photo.clone(), String::new()).unwrap();
    assert_eq!((kept.kind.as_str(), kept.heard.as_str()), ("photo", ""));
    let back = phone.file(kept.id).unwrap();
    assert_eq!((back.kind.as_str(), back.data), ("photo", photo));
    let note = phone.attach("Voice note.m4a".into(), vec![0, 1, 2], "Call Sam".into()).unwrap();
    assert_eq!((note.kind.as_str(), note.heard.as_str()), ("voice note", "Call Sam"));

    // ---- the box goes away: the phone keeps working offline ----
    drop(agent);
    let (data, addr) = sprite_box.stop();
    open.add_block(None, "paragraph".into(), "Book the dentist".into()).unwrap();
    assert!(matches!(open.sync().unwrap_err(), SpriteError::Offline { .. }));
    let offline_id = phone.create_note("Written with the box off".into()).unwrap();
    assert_eq!(phone.notes().iter().filter(|n| n.unsynced).count(), 2);

    // The app restarts too, and finds everything where it left it.
    drop(open);
    drop(phone);
    let phone = Sprite::open(phone_dir, secrets).unwrap();
    assert!(phone.is_paired());
    assert_eq!(phone.notes().len(), 3);

    // ---- the box comes back locked; the phone unlocks it and catches up ----
    let sprite_box = TestBox::start(&data, Some(addr));
    assert_eq!(phone.status().unwrap().state, LockState::Locked);
    assert!(matches!(phone.sync().unwrap_err(), SpriteError::Locked));
    phone.unlock().unwrap();
    phone.sync().unwrap();
    assert!(phone.notes().iter().all(|n| !n.unsynced));

    let agent = sprite_box
        .rt
        .block_on(Agent::connect(sprite_box.addr, config["cert_pem"].as_str().unwrap(), &setup.token));
    let after = sprite_box.rt.block_on(agent.call("get", json!({ "id": id })));
    assert_eq!(
        after["markdown"],
        format!("{merged}\n\nBook the dentist"),
        "notes survive a restart and offline edits land"
    );
    let offline = sprite_box.rt.block_on(agent.call("get", json!({ "id": offline_id })));
    assert_eq!(offline["markdown"], "Written with the box off");
}
