//! A device that gets no pushes, such as a desktop, is told of the box's
//! notices on a connection it holds while its app runs. The box counts it
//! among the person's devices for a notice for as long as it holds one:
//! told there alone when it is the device in use, with the others when
//! none is.
//!
//! For that the box has to know when the person is at this device, and an
//! app that stays open asks the box for things on its own all the time. So
//! such an app says when it was touched, and what it asks at other times is
//! marked as asked on its own.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

use tungstenite::Message;

use crate::{Sprite, SpriteError, client_of};

/// On a request the app makes on its own; the box does not take it for use
/// of the device.
pub(crate) const H_OWN: &str = "x-sprite-own";

/// For how long after a touch what the app asks counts as the person's.
const AT_HAND_SECS: u64 = 60;

static WATCHED: AtomicBool = AtomicBool::new(false);
static TOUCHED: AtomicU64 = AtomicU64::new(0);

/// From now on, only what is asked shortly after a touch counts as the
/// person using this device. An app that never says this counts always, as
/// a phone's does: it asks only while it is in front of them.
pub fn watch_touches() {
    WATCHED.store(true, Ordering::Relaxed);
}

/// The person did something in the app just now.
pub fn touched() {
    TOUCHED.store(crate::now(), Ordering::Relaxed);
}

/// Whether a request made now is the app's own and not the person's.
pub(crate) fn on_its_own() -> bool {
    WATCHED.load(Ordering::Relaxed) && crate::now().saturating_sub(TOUCHED.load(Ordering::Relaxed)) > AT_HAND_SECS
}

/// A notice the box told of on the held connection, with its words.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HeldNotice {
    pub number: u64,
    pub title: String,
    pub text: String,
    /// Whether it is from a conversation, and which; empty is the main one.
    pub from_chat: bool,
    pub thread: String,
}

pub trait HeldListener: Send + Sync {
    fn notice(&self, notice: HeldNotice);
}

/// The connection is held until this is let go of.
pub struct Hold {
    over: Arc<AtomicBool>,
}

impl Drop for Hold {
    fn drop(&mut self) {
        self.over.store(true, Ordering::Relaxed);
    }
}

/// The box pings every 25 s; a connection that has been silent this long is dead.
const SILENT: Duration = Duration::from_secs(70);

impl Sprite {
    /// Hold a connection to the box and hear of its notices on it. It is
    /// made again whenever it drops, and waits while this device is not
    /// paired or the box is out of reach.
    pub fn hold(self: &Arc<Self>, listener: Arc<dyn HeldListener>) -> Hold {
        let over = Arc::new(AtomicBool::new(false));
        let (sprite, stop) = (self.clone(), over.clone());
        let _ = std::thread::Builder::new().name("sprite-held".into()).spawn(move || {
            let mut wait = Duration::from_secs(2);
            while !stop.load(Ordering::Relaxed) {
                let held = sprite.held_once(&*listener, &stop);
                // A connection that was up starts over quickly; a box that
                // cannot be reached, or an older one that has no such
                // connection, is asked less and less often.
                wait = if held {
                    Duration::from_secs(2)
                } else {
                    (wait * 2).min(Duration::from_secs(300))
                };
                let until = Instant::now() + wait;
                while Instant::now() < until && !stop.load(Ordering::Relaxed) {
                    std::thread::sleep(Duration::from_millis(200));
                }
            }
        });
        Hold { over }
    }

    /// One connection, for as long as it lasts. False when there was none.
    fn held_once(&self, listener: &dyn HeldListener, stop: &AtomicBool) -> bool {
        let client = match client_of(&self.lock()) {
            Ok(client) => client.clone(),
            Err(_) => return false,
        };
        let Ok(mut socket) = client.socket("/v1/held") else { return false };
        let _ = socket.get_ref().sock.set_read_timeout(Some(Duration::from_millis(500)));
        let mut heard = Instant::now();
        while !stop.load(Ordering::Relaxed) && heard.elapsed() < SILENT {
            match socket.read() {
                Ok(Message::Text(text)) => {
                    heard = Instant::now();
                    let Some(number) = serde_json::from_str::<serde_json::Value>(&text).ok().and_then(|v| v["notice"].as_u64()) else {
                        continue;
                    };
                    // Its words are asked for as a phone does after a push.
                    let asked: Result<sprite_proto::Notice, SpriteError> = client.get(&format!("/v1/notices/{number}"));
                    if let Ok(notice) = asked {
                        listener.notice(HeldNotice {
                            number,
                            from_chat: notice.by.starts_with("chat:"),
                            thread: notice.by.strip_prefix("chat:").unwrap_or("").to_string(),
                            title: notice.title,
                            text: notice.text,
                        });
                    }
                }
                Ok(Message::Close(_)) | Err(tungstenite::Error::ConnectionClosed | tungstenite::Error::AlreadyClosed) => break,
                Ok(_) => heard = Instant::now(),
                Err(tungstenite::Error::Io(e)) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {
                    // The answer to a ping goes out with the next thing written.
                    let _ = socket.flush();
                }
                Err(_) => break,
            }
        }
        let _ = socket.close(None);
        true
    }
}
