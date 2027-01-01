//! A call with the box: the app hands over what its microphone hears and
//! is handed the voice to play, with what is said both ways as words.
//! The app owns the microphone and the speaker; this owns the connection.
//!
//! Sound is 16-bit little-endian mono PCM: `call_rate_in` towards the
//! box, `call_rate_out` from it.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, Sender, TryRecvError, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use sprite_proto::{CallHears, CallSays, CallState};
use tungstenite::Message;

use crate::client::Socket;
use crate::{Result, Sprite, client_of};

/// What happens in a call, for the app to show.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum CallEvent {
    /// The call is on: who hears and speaks, and which model answers.
    Ready {
        provider: String,
        model: String,
    },
    Listening,
    /// The person finished saying something and the answer is being worked on.
    Thinking,
    /// The voice began; `after_ms` is how long after the person stopped.
    Speaking {
        after_ms: Option<u64>,
    },
    /// What the person is saying, whole each time; `last` when it is complete.
    Heard {
        text: String,
        last: bool,
    },
    /// A phrase the voice says.
    Said {
        text: String,
    },
    /// Stop playing at once and drop what is waiting to be played. The voice
    /// is at its full loudness again after it.
    Cut,
    /// The person may be starting to talk: the voice is played softly while
    /// `on`, and at its full loudness again when it is not.
    Lower {
        on: bool,
    },
    /// The call cannot go on, and why, in words for the person.
    Failed {
        why: String,
    },
    /// The call is over. Nothing follows.
    Ended,
}

/// The app's side of a call. Both are called from the call's own thread.
#[uniffi::export(with_foreign)]
pub trait CallListener: Send + Sync {
    fn event(&self, event: CallEvent);
    /// More of the voice to play, in order.
    fn sound(&self, pcm: Vec<u8>);
}

enum Tell {
    Sound(Vec<u8>),
    Says(CallSays),
}

/// A call that is on. Dropping it hangs up.
#[derive(uniffi::Object)]
pub struct Call {
    tell: Mutex<Sender<Tell>>,
    muted: AtomicBool,
}

#[uniffi::export]
pub fn call_rate_in() -> u32 {
    sprite_proto::CALL_RATE_IN
}

#[uniffi::export]
pub fn call_rate_out() -> u32 {
    sprite_proto::CALL_RATE_OUT
}

#[uniffi::export]
impl Call {
    /// What the microphone heard. With the microphone off, nothing is sent.
    pub fn sound(&self, pcm: Vec<u8>) {
        if !self.muted.load(Ordering::Relaxed) {
            self.send(Tell::Sound(pcm));
        }
    }

    /// Switch the microphone off or on.
    pub fn mute(&self, on: bool) {
        self.muted.store(on, Ordering::Relaxed);
        self.send(Tell::Says(CallSays::Mute { on }));
    }

    /// The person cut the voice off. The app has stopped playing already;
    /// what was still on its way is not handed over.
    pub fn interrupt(&self) {
        self.send(Tell::Says(CallSays::Interrupt));
    }

    /// Hang up.
    pub fn end(&self) {
        self.send(Tell::Says(CallSays::End));
    }
}

impl Call {
    fn send(&self, tell: Tell) {
        let _ = self.tell.lock().unwrap_or_else(|e| e.into_inner()).send(tell);
    }
}

impl Drop for Call {
    fn drop(&mut self) {
        self.end();
    }
}

#[uniffi::export]
impl Sprite {
    /// Start a call in a conversation; `thread` empty is the main one.
    /// What the box refuses, such as a missing key, comes back at once.
    pub fn call(&self, thread: String, listener: Arc<dyn CallListener>) -> Result<Arc<Call>> {
        let socket = {
            let inner = self.lock();
            client_of(&inner)?.socket(&format!("/v1/voice?thread={thread}"))?
        };
        // Reading gives way every few milliseconds, so that sound goes out meanwhile.
        let _ = socket.get_ref().sock.set_read_timeout(Some(Duration::from_millis(10)));
        let (tell, told) = channel();
        std::thread::Builder::new()
            .name("sprite-call".into())
            .spawn(move || run(socket, told, listener))
            .map_err(crate::SpriteError::storage)?;
        Ok(Arc::new(Call {
            tell: Mutex::new(tell),
            muted: AtomicBool::new(false),
        }))
    }
}

fn run(mut socket: Socket, told: Receiver<Tell>, listener: Arc<dyn CallListener>) {
    // Sound of a generation before this one is dropped. After the person
    // cut the voice off, all of it is, until the box says where it is.
    let mut from = 0u32;
    let mut deaf = false;
    let mut failed = false;
    let why = 'call: loop {
        loop {
            let sent = match told.try_recv() {
                Ok(Tell::Sound(pcm)) => socket.send(Message::binary(pcm)),
                Ok(Tell::Says(says)) => {
                    deaf |= says == CallSays::Interrupt;
                    socket.send(Message::text(serde_json::to_string(&says).unwrap_or_default()))
                }
                Err(TryRecvError::Empty) => break,
                // Nobody holds the call any more: hang up.
                Err(TryRecvError::Disconnected) => {
                    let _ = socket.send(Message::text(serde_json::to_string(&CallSays::End).unwrap_or_default()));
                    break 'call None;
                }
            };
            if sent.is_err() {
                break 'call Some("The connection to your Sprite was lost.");
            }
        }
        match socket.read() {
            Ok(Message::Binary(frame)) if frame.len() > 4 => {
                let generation = u32::from_le_bytes([frame[0], frame[1], frame[2], frame[3]]);
                if !deaf && generation >= from {
                    listener.sound(frame[4..].to_vec());
                }
            }
            Ok(Message::Text(text)) => match serde_json::from_str::<CallHears>(&text) {
                Ok(CallHears::Ready { provider, model }) => listener.event(CallEvent::Ready { provider, model }),
                Ok(CallHears::State { state, after_ms }) => listener.event(match state {
                    CallState::Listening => CallEvent::Listening,
                    CallState::Thinking => CallEvent::Thinking,
                    CallState::Speaking => CallEvent::Speaking { after_ms },
                }),
                Ok(CallHears::Caption { who, text, last }) => listener.event(if who == "you" {
                    CallEvent::Heard { text, last }
                } else {
                    CallEvent::Said { text }
                }),
                Ok(CallHears::Cut { generation }) => {
                    from = generation;
                    deaf = false;
                    listener.event(CallEvent::Cut);
                }
                Ok(CallHears::Failed { why }) => {
                    failed = true;
                    listener.event(CallEvent::Failed { why });
                }
                Ok(CallHears::Ended) => break None,
                // Something a newer box says. That the voice is to be lowered is
                // read by hand until the box's own words for it are taken in here.
                Err(_) => {
                    if let Some(on) = lower(&text) {
                        listener.event(CallEvent::Lower { on });
                    }
                }
            },
            Ok(Message::Close(_)) | Err(tungstenite::Error::ConnectionClosed | tungstenite::Error::AlreadyClosed) => break None,
            Ok(_) => {}
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
            Err(_) => break Some("The connection to your Sprite was lost."),
        }
    };
    if let (Some(why), false) = (why, failed) {
        listener.event(CallEvent::Failed { why: why.into() });
    }
    let _ = socket.close(None);
    listener.event(CallEvent::Ended);
}

/// Whether what the box says is that the voice is to be played softly, or at
/// its full loudness again.
fn lower(says: &str) -> Option<bool> {
    let says: serde_json::Value = serde_json::from_str(says).ok()?;
    (says["type"] == "lower").then(|| says["on"].as_bool().unwrap_or(false))
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_box_says_when_the_voice_is_to_be_soft() {
        assert_eq!(super::lower(r#"{"type":"lower","on":true}"#), Some(true));
        assert_eq!(super::lower(r#"{"type":"lower","on":false}"#), Some(false));
        assert_eq!(super::lower(r#"{"type":"something_newer"}"#), None);
        assert_eq!(super::lower("not json"), None);
    }
}
