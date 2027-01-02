//! A call with the box from an app: what the microphone hears goes to the
//! box, and the voice comes back with what was said both ways in words.
//! The model and the voice services are the hub's stand-ins: sound is the
//! text of what is said.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use sprite_core::call::{CallEvent, CallListener};
use sprite_core::{Sprite, SpriteError};

mod common;
use common::{Secrets, TestBox};

#[derive(Default)]
struct Heard {
    events: Mutex<Vec<CallEvent>>,
    sounds: Mutex<Vec<String>>,
}

impl CallListener for Heard {
    fn event(&self, event: CallEvent) {
        self.events.lock().unwrap().push(event);
    }
    fn sound(&self, pcm: Vec<u8>) {
        self.sounds.lock().unwrap().push(String::from_utf8_lossy(&pcm).trim_end().to_string());
    }
}

impl Heard {
    fn wait(&self, what: &str, done: impl Fn(&[CallEvent], &[String]) -> bool) {
        let until = Instant::now() + Duration::from_secs(10);
        while !done(&self.events.lock().unwrap(), &self.sounds.lock().unwrap()) {
            assert!(
                Instant::now() < until,
                "never {what}: {:?} {:?}",
                self.events.lock().unwrap(),
                self.sounds.lock().unwrap()
            );
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

#[test]
fn an_app_talks_with_the_box_out_loud() {
    let tmp = tempfile::tempdir().unwrap();
    let sprite_box = TestBox::start(&tmp.path().join("box"));
    let services = sprite_box.rt.block_on(sprite_testkit::voice::voice_services(Default::default()));
    // This file holds the one test, so the box it starts is the only reader.
    unsafe {
        std::env::set_var("SPRITE_MODEL_URL", format!("http://{services}"));
        std::env::set_var("SPRITE_MISTRAL_URL", format!("http://{services}"));
    }
    let app = Sprite::open(tmp.path().join("app").to_string_lossy().into_owned(), Secrets::new(&Default::default())).unwrap();
    app.claim_with_link(sprite_box.link(), None, "Samira".into(), "Desk".into()).unwrap();

    // Without a key the box says what is missing, before any call is on.
    let heard = Arc::new(Heard::default());
    let refused = app.call(String::new(), heard.clone()).err().expect("no call without a key");
    assert!(
        matches!(&refused, SpriteError::Refused { reason } if reason.contains("model key")),
        "{refused:?}"
    );
    app.choose_model("mistral-5-flash".into()).unwrap();
    app.set_model_key("m-key".into()).unwrap();

    let call = app.call(String::new(), heard.clone()).unwrap();
    heard.wait("ready", |events, _| events.contains(&CallEvent::Listening));
    assert_eq!(
        heard.events.lock().unwrap()[0],
        CallEvent::Ready {
            provider: "Mistral".into(),
            model: "mistral-5-flash".into()
        }
    );

    call.sound(b"Am I free on Saturday afternoon?".to_vec());
    heard.wait("answered", |_, sounds| sounds.iter().any(|s| s.contains("walk")));
    assert_eq!(
        *heard.sounds.lock().unwrap(),
        ["Let me look at Saturday.", "Your afternoon is clear.", "How about a walk after lunch?"]
    );
    {
        let events = heard.events.lock().unwrap();
        let at = |event: &CallEvent| events.iter().position(|e| e == event).unwrap_or_else(|| panic!("no {event:?} in {events:?}"));
        let said = at(&CallEvent::Heard {
            text: "Am I free on Saturday afternoon?".into(),
            last: true,
        });
        assert!(said < at(&CallEvent::Thinking));
        assert!(at(&CallEvent::Thinking) < events.iter().position(|e| matches!(e, CallEvent::Speaking { after_ms: Some(_) })).unwrap());
        assert!(events.contains(&CallEvent::Said {
            text: "Your afternoon is clear.".into()
        }));
    }
    // It is in the conversation like anything typed.
    let chat = app.chat(String::new(), 0).unwrap();
    assert_eq!(chat.messages[0].text, "Am I free on Saturday afternoon?");

    // What takes a while puts shapes on its mind, before the answer.
    call.sound(b"Take your time, is the shop open?".to_vec());
    heard.wait("answered slowly", |_, sounds| sounds.last().is_some_and(|s| s == "Okay."));
    {
        let events = heard.events.lock().unwrap();
        let shapes: Vec<_> = events
            .iter()
            .filter_map(|e| match e {
                CallEvent::Shape { shape } => Some((shape.like.as_str(), shape.parts[0].path.len(), shape.parts[0].about.map(|at| at.y))),
                _ => None,
            })
            .collect();
        assert_eq!(shapes, [("a box", 3, None), ("a ball", 1, Some(1.0))], "{events:?}");
    }

    // The person cuts the voice off: nothing more of it is handed over,
    // and what is said next is.
    call.sound(b"Tell me a long story.".to_vec());
    heard.wait("telling", |_, sounds| sounds.iter().any(|s| s.contains("story")));
    call.interrupt();
    heard.wait("cut off", |events, _| events.contains(&CallEvent::Cut));
    let before = heard.sounds.lock().unwrap().len();
    call.sound(b"Thanks, that will do.".to_vec());
    heard.wait("answered again", |_, sounds| sounds.last().is_some_and(|s| s == "Okay."));
    assert_eq!(heard.sounds.lock().unwrap()[before..], ["Okay."]);

    // With the microphone off nothing goes to the box. Hanging up ends it, once.
    call.mute(true);
    call.sound(b"Can you hear this?".to_vec());
    std::thread::sleep(Duration::from_millis(500));
    call.end();
    heard.wait("ended", |events, _| events.last() == Some(&CallEvent::Ended));
    let events = heard.events.lock().unwrap();
    assert_eq!(events.iter().filter(|e| **e == CallEvent::Ended).count(), 1);
    assert!(!format!("{events:?}").contains("hear this"), "{events:?}");
    assert!(!events.iter().any(|e| matches!(e, CallEvent::Failed { .. })), "{events:?}");
}
