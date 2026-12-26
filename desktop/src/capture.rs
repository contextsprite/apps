//! Capture from anywhere: `sprite-desktop capture note|task` opens a small
//! window to write in. Ctrl+Enter saves what was written on the box and
//! closes the window; Escape closes it without saving.
//!
//! A start of the binary while the app runs hands its request to the app
//! and exits (`capture_handover.rs`). A start with `capture` and no app
//! running becomes the app, with its own window hidden.

use std::sync::Arc;

use serde_json::{Value, json};
use sprite_core::{Sprite, SpriteError};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::{App, said};

#[path = "capture_handover.rs"]
mod handover;
#[path = "capture_keys.rs"]
mod keys;
#[cfg(test)]
#[path = "capture_tests.rs"]
pub(crate) mod tests;

pub use handover::{Ask, Kind};

/// The capture window's title. A window manager's rule matches it to float the window.
pub const TITLE: &str = "Sprite capture";
const LABEL: &str = "capture";

/// This start is the app: what it was asked for, and the socket later starts reach it on.
pub struct Started {
    ask: Ask,
    listener: handover::Listener,
}

/// Before anything else in `main`: read the arguments, and leave it to the
/// running app when there is one. Returns only in the start that is the app.
pub fn begin() -> Started {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let ask = match Ask::parse(&args) {
        Ok(ask) => ask,
        Err(usage) => {
            eprintln!("{usage}");
            std::process::exit(2);
        }
    };
    match handover::start(&handover::socket_path(), ask) {
        Ok(handover::Start::Handed) => std::process::exit(0),
        Ok(handover::Start::First(listener)) => Started { ask, listener },
        Err(e) => {
            eprintln!("sprite-desktop: {}: {e}", handover::socket_path().display());
            std::process::exit(1);
        }
    }
}

/// In the app's setup: do what this start was asked for, and listen for later starts.
pub fn setup(app: &AppHandle, started: Started) {
    if let Ask::Capture(kind) = started.ask {
        // Started for a capture: the app's own window stays out of sight
        // until a start without arguments asks for it.
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.hide();
        }
        open(app, kind);
    }
    keys::register(app);
    let handle = app.clone();
    started.listener.serve(move |ask| match ask {
        Ask::Show => show_main(&handle),
        Ask::Capture(kind) => open(&handle, kind),
    });
}

/// The shortcuts that work from any app, where the system has them. Registered in `main`.
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    keys::plugin()
}

fn show_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}

/// Open the capture window, or turn the one that is open to `kind`.
pub fn open(app: &AppHandle, kind: Kind) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.emit("capture-kind", kind.name());
        let _ = window.set_focus();
        return;
    }
    let made = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("capture.html".into()))
        .title(TITLE)
        .inner_size(520.0, 230.0)
        .min_inner_size(520.0, 230.0)
        .max_inner_size(520.0, 230.0)
        .center()
        .always_on_top(true)
        .focused(true)
        .initialization_script(format!("window.__captureKind = '{}';", kind.name()))
        .build();
    match made {
        Ok(window) => {
            let _ = window.set_focus();
        }
        Err(e) => eprintln!("sprite-desktop: the capture window could not be opened: {e}"),
    }
}

/// Keep what was written on this device. The box has no call to make a
/// task of its own, so a task is a note whose lines are boxes to tick.
pub fn keep(sprite: &Arc<Sprite>, kind: Kind, text: &str) -> Result<String, SpriteError> {
    let text = text.trim();
    if text.is_empty() {
        return Err(SpriteError::Invalid {
            reason: "Nothing is written yet".into(),
        });
    }
    match kind {
        Kind::Note => sprite.create_note(text.to_string()),
        Kind::Task => {
            let id = sprite.create_note(String::new())?;
            let note = sprite.clone().open_note(id.clone())?;
            let empty = note.blocks().into_iter().next().map(|b| b.id);
            let mut after = empty.clone();
            for line in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
                after = Some(note.add_block(after, "task".into(), line.to_string())?);
            }
            if let Some(empty) = empty {
                note.delete_block(empty)?;
            }
            Ok(id)
        }
    }
}

/// Send what this device has kept to the box.
pub fn send(sprite: &Sprite) -> Result<(), SpriteError> {
    sprite.sync().map(|_| ())
}

/// Save what was written. `id` is a capture that was kept here before but
/// did not reach the box: it is sent again and not written a second time.
/// `Err` is nothing saved at all. Otherwise `sent` says whether the box has it.
#[tauri::command]
pub async fn capture_save(app: tauri::State<'_, App>, kind: String, text: String, id: Option<String>) -> Result<Value, String> {
    let kind = Kind::named(&kind).ok_or("Unknown kind of capture")?;
    let (sprite, alone) = (app.sprite.clone(), app.alone.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let id = match id {
            Some(id) => id,
            None => keep(&sprite, kind, &text).map_err(said)?,
        };
        let mut sent = send(&sprite);
        // A box that restarted is opened here, as the app's own window does.
        if matches!(sent, Err(SpriteError::Locked)) && alone.answer() {
            sent = send(&sprite);
        }
        Ok(match sent {
            Ok(()) => json!({ "id": id, "sent": true }),
            Err(e) => json!({ "id": id, "sent": false, "why": e.to_string() }),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Close the capture window. The app keeps running.
#[tauri::command]
pub fn capture_close(window: tauri::WebviewWindow) {
    if window.label() == LABEL {
        let _ = window.close();
    }
}
