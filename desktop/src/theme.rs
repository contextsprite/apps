//! The look is Sprite's own on every desktop: the colours are the tokens in
//! `ui/app.css`, and the window follows the system only for light or dark.
//! All the page needs from here is which system it is on, because a Mac's
//! window buttons sit inside the sidebar.

use serde_json::{Value, json};

/// The system the window is on.
#[tauri::command]
pub fn theme() -> Value {
    json!({ "os": std::env::consts::OS })
}
