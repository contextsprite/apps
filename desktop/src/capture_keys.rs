//! Shortcuts that work from any app, for systems where the window manager
//! binds no keys to commands: macOS. Off unless the person asks for them
//! with a file `capture-keys` in the app's folder. On Linux the window
//! manager runs `sprite-desktop capture note|task` itself (see README.md).

use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use super::{Kind, open};
use crate::App;

const NOTE: &str = "Ctrl+Alt+N";
const TASK: &str = "Ctrl+Alt+T";

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new().build()
}

/// The keys the file asks for: `note <keys>` and `task <keys>` lines, and
/// the usual keys for a kind it does not name.
pub fn wanted(file: &str) -> [(Kind, String); 2] {
    let named = |kind: Kind, usual: &str| {
        let keys = file
            .lines()
            .filter_map(|line| line.trim().split_once(char::is_whitespace))
            .find(|(name, _)| *name == kind.name())
            .map(|(_, keys)| keys.trim().to_string());
        (kind, keys.unwrap_or_else(|| usual.to_string()))
    };
    [named(Kind::Note, NOTE), named(Kind::Task, TASK)]
}

pub fn register(app: &AppHandle) {
    // Only where it is needed: on Linux these would be taken from every other app on X11
    // and do nothing on Wayland.
    if !cfg!(target_os = "macos") {
        return;
    }
    let Ok(file) = std::fs::read_to_string(app.state::<App>().alone.dir.join("capture-keys")) else {
        return;
    };
    for (kind, keys) in wanted(&file) {
        let done = app.global_shortcut().on_shortcut(keys.as_str(), move |app, _, event| {
            if event.state == ShortcutState::Pressed {
                open(app, kind);
            }
        });
        if let Err(e) = done {
            eprintln!("sprite-desktop: the shortcut `{keys}` could not be set: {e}");
        }
    }
}
