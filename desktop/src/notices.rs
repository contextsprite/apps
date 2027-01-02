//! What the box has to say, on this desktop. Nothing pushes to a desktop,
//! so the app holds a connection to its box while it runs and hears of
//! notices on it. One is shown as a notification of the system when the
//! window is not in front, and in the window when it is.
//!
//! The box tells the device in use only. For that it has to know when the
//! person is at this one: the page says when it was touched, and what the
//! app asks at other times is marked as asked on its own.

use std::sync::Arc;

use sprite_core::Sprite;
use sprite_core::held::{HeldListener, HeldNotice, Hold};
use tauri::{Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

/// The connection, kept for as long as the app runs.
pub struct Holding(#[allow(dead_code)] Hold);

struct Told(tauri::AppHandle);

/// Where a notice is shown.
#[derive(Debug, PartialEq, Eq)]
enum Shown {
    /// As a notification of the system.
    System,
    /// In the window, which is in front.
    Window,
    /// Not at all: it is an answer in a conversation, and the window with
    /// the conversations is in front.
    Nowhere,
}

fn shown(focused: bool, from_chat: bool) -> Shown {
    match (focused, from_chat) {
        (false, _) => Shown::System,
        (true, false) => Shown::Window,
        (true, true) => Shown::Nowhere,
    }
}

impl HeldListener for Told {
    fn notice(&self, notice: HeldNotice) {
        let focused = self.0.get_webview_window("main").and_then(|w| w.is_focused().ok()).unwrap_or(false);
        match shown(focused, notice.from_chat) {
            Shown::System => {
                let _ = self.0.notification().builder().title(&notice.title).body(&notice.text).show();
            }
            Shown::Window => {
                let _ = self.0.emit("notice", serde_json::json!({ "title": notice.title, "text": notice.text }));
            }
            Shown::Nowhere => {}
        }
    }
}

/// Start hearing of notices. The app was just opened by the person.
pub fn setup(app: &tauri::AppHandle, sprite: &Arc<Sprite>) {
    sprite_core::held::watch_touches();
    sprite_core::held::touched();
    app.manage(Holding(sprite.hold(Arc::new(Told(app.clone())))));
}

/// The person did something in the window: a key, a click, a scroll.
#[tauri::command]
pub fn touched() {
    sprite_core::held::touched();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_notice_is_shown_where_the_person_is() {
        assert_eq!(shown(false, false), Shown::System);
        assert_eq!(shown(false, true), Shown::System);
        assert_eq!(shown(true, false), Shown::Window);
        assert_eq!(shown(true, true), Shown::Nowhere);
    }
}
