//! Notes: the list, and the host of the block editor (editor/BINDING.md).
//!
//! The note document stays in the core (`sprite_core::note_host`). The page
//! shows blocks, sends small edits with `notes_apply`, and is told other
//! writers' changes by the `note-changed` event after a sync merged them.
//! One note is open per window.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use sprite_core::note_host::NoteHost;
use sprite_core::{Sprite, SpriteError};
use tauri::{Emitter, Manager};

use crate::{App, off, said};

/// The note open in the window.
#[derive(Default)]
pub struct Open {
    note: Mutex<Option<Arc<NoteHost>>>,
    /// The person was told that closing now leaves edits off the box.
    told: AtomicBool,
}

impl Open {
    fn now(&self) -> Option<Arc<NoteHost>> {
        self.note.lock().unwrap().clone()
    }
}

/// Whose a note is: `sprite` for one Sprite keeps for itself (its memory)
/// or writes from this desktop (the Work summary), `mine` for the rest.
fn whose(kind: &str, id: &str, written_here: &str) -> &'static str {
    if kind == "memory" || (!written_here.is_empty() && id == written_here) {
        "sprite"
    } else {
        "mine"
    }
}

fn list(sprite: &Sprite, written_here: &str) -> Vec<Value> {
    sprite
        .notes()
        .into_iter()
        .filter(|n| n.kind == "note" || n.kind == "memory")
        .map(|n| json!({ "id": n.id, "title": n.title, "at": n.updated_at, "unsent": n.unsynced, "by": whose(&n.kind, &n.id, written_here) }))
        .collect()
}

/// The notes on this desktop. With `fetch`, the box is asked first: notes
/// written here while it was away go up, and its new ones come down.
#[tauri::command]
pub async fn notes_list(app: tauri::State<'_, App>, work: tauri::State<'_, Arc<crate::work::Work>>, fetch: bool) -> Result<Value, String> {
    let written_here = work.note_id();
    off(&app, move |sprite| {
        let offline = match fetch.then(|| sprite.sync()) {
            Some(Err(SpriteError::Offline { .. })) => true,
            Some(Err(e)) => return Err(e),
            _ => false,
        };
        Ok(json!({ "notes": list(&sprite, &written_here), "offline": offline }))
    })
    .await
}

#[tauri::command]
pub async fn notes_create(app: tauri::State<'_, App>) -> Result<String, String> {
    off(&app, |sprite| sprite.create_note(String::new())).await
}

/// Open a note in the editor: `{ id, title, counter, applied, blocks }`.
/// Asked again for the note that is open (after a refused edit), it answers
/// from the same host, so the counter and the block names go on.
#[tauri::command]
pub async fn notes_open(app: tauri::State<'_, App>, open: tauri::State<'_, Open>, id: String) -> Result<Value, String> {
    let host = match open.now().filter(|host| host.id() == id) {
        Some(host) => host,
        None => {
            let host = off(&app, move |sprite| Ok(NoteHost::new(sprite.open_note(id)?))).await?;
            *open.note.lock().unwrap() = Some(host.clone());
            open.told.store(false, Ordering::SeqCst);
            host
        }
    };
    let mut answer = host.open();
    answer["id"] = json!(host.id());
    answer["title"] = json!(host.title());
    Ok(answer)
}

/// The editor's edits, made when it had seen changes up to `seen`. An edit
/// the note did not take is an error: the editor reads the note again.
#[tauri::command]
pub async fn notes_apply(open: tauri::State<'_, Open>, note: String, edits: Vec<Value>, seen: u64) -> Result<(), String> {
    let host = open.now().filter(|host| host.id() == note).ok_or("That note is not open")?;
    // New edits: the person is told again if these cannot be sent at closing.
    open.told.store(false, Ordering::SeqCst);
    tauri::async_runtime::spawn_blocking(move || host.apply(&edits, seen))
        .await
        .map_err(|e| e.to_string())?
}

/// Exchange the open note with the box. Says `sent` (the box has everything
/// typed so far) or `offline`; what another writer changed goes to the page
/// as a `note-changed` event before this answers.
#[tauri::command]
pub async fn notes_sync(window: tauri::Window, open: tauri::State<'_, Open>) -> Result<Value, String> {
    let Some(host) = open.now() else {
        return Ok(json!({ "sent": true, "offline": false }));
    };
    tauri::async_runtime::spawn_blocking(move || {
        let offline = match host.sync() {
            Ok(Some(mut changes)) => {
                changes["note"] = json!(host.id());
                let _ = window.emit("note-changed", changes);
                false
            }
            Ok(None) => false,
            Err(SpriteError::Offline { .. }) => true,
            Err(e) => return Err(said(e)),
        };
        Ok(json!({ "note": host.id(), "sent": !host.unsent(), "offline": offline, "title": host.title() }))
    })
    .await
    .map_err(|e| e.to_string())?
    .inspect(|answer| {
        // The box has everything: an earlier "not sent" warning no longer stands.
        if answer["sent"] == true {
            open.told.store(false, Ordering::SeqCst);
        }
    })
}

/// The note is being left: send what is pending. `sent` false says it is
/// kept on this desktop only, for the page to tell the person.
#[tauri::command]
pub async fn notes_close(open: tauri::State<'_, Open>) -> Result<Value, String> {
    let Some(host) = open.note.lock().unwrap().take() else {
        return Ok(json!({ "sent": true }));
    };
    tauri::async_runtime::spawn_blocking(move || {
        if host.unsent() {
            let _ = host.sync();
        }
        Ok(json!({ "sent": !host.unsent() }))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The window Notes lives in. Tauri names the window of tauri.conf.json
/// "main"; the capture window (capture.rs) and any other are not it.
const MAIN: &str = "main";

/// Closing this window is leaving the open note. Closing any other window
/// (the capture window) is not, and must not send or hold anything.
fn holds_the_note(label: &str) -> bool {
    label == MAIN
}

/// The window is closing with a note open that the box does not have all
/// of: send it first. If that fails the window stays, the page says so
/// (`note-unsent`), and closing again closes it; the edits are on this
/// desktop either way and go up when the box is back.
pub fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    let tauri::WindowEvent::CloseRequested { api, .. } = event else { return };
    if !holds_the_note(window.label()) {
        return;
    }
    let open = window.state::<Open>();
    let Some(host) = open.now() else { return };
    if !host.unsent() || open.told.swap(false, Ordering::SeqCst) {
        return;
    }
    api.prevent_close();
    let window = window.clone();
    std::thread::spawn(move || {
        if host.sync().is_ok() && !host.unsent() {
            let _ = window.destroy();
        } else {
            window.state::<Open>().told.store(true, Ordering::SeqCst);
            let _ = window.emit("note-unsent", ());
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sprites_own_notes_and_the_one_written_from_here_are_marked_as_its() {
        assert_eq!(whose("memory", "n1", ""), "sprite");
        assert_eq!(whose("note", "n2", "n2"), "sprite");
        assert_eq!(whose("note", "n3", "n2"), "mine");
        assert_eq!(whose("note", "", ""), "mine");
    }

    #[test]
    fn only_the_main_window_runs_the_send_pending_step_at_closing() {
        assert!(holds_the_note("main"));
        // The capture window's label (capture.rs, LABEL).
        assert!(!holds_the_note("capture"));
        assert!(!holds_the_note(""));
        // The main window has no label in tauri.conf.json, so Tauri calls it "main".
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let windows = conf["app"]["windows"].as_array().unwrap();
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].get("label").and_then(Value::as_str).unwrap_or("main"), MAIN);
    }
}
