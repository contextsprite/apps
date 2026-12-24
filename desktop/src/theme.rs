//! The look follows the system. On Omarchy the colours of the theme in use
//! are read and sent to the window again whenever the theme changes.
//! Elsewhere the window follows the system's light or dark setting itself.

use std::path::PathBuf;
use std::time::Duration;

use serde_json::{Map, Value, json};
use tauri::Emitter;

/// Where Omarchy keeps the theme in use. `SPRITE_DESKTOP_THEME_DIR` names
/// another folder with a `colors.toml`, for trying a theme out.
fn colors_file() -> Option<PathBuf> {
    let dir = match std::env::var_os("SPRITE_DESKTOP_THEME_DIR") {
        Some(dir) => PathBuf::from(dir),
        None => PathBuf::from(std::env::var_os("HOME")?).join(".local/state/omarchy/current/theme"),
    };
    Some(dir.join("colors.toml"))
}

/// The file's `name = "value"` lines. It has no tables and no other kinds of value.
fn colours(text: &str) -> Value {
    let mut all = Map::new();
    for line in text.lines() {
        let Some((name, value)) = line.split_once('=') else { continue };
        let (name, value) = (name.trim(), value.trim().trim_matches('"'));
        let plain = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '#');
        if plain(name) && plain(value) && !name.starts_with('#') {
            all.insert(name.into(), value.into());
        }
    }
    Value::Object(all)
}

fn read() -> Option<String> {
    std::fs::read_to_string(colors_file()?).ok()
}

/// How round Hyprland draws its windows' corners, in pixels: the window's
/// own corners follow it. `None` where Hyprland does not answer.
fn rounding() -> Option<u64> {
    let said = std::process::Command::new("hyprctl")
        .args(["getoption", "decoration:rounding", "-j"])
        .output()
        .ok()?;
    serde_json::from_slice::<Value>(&said.stdout).ok()?.get("int")?.as_u64()
}

fn told(text: Option<String>) -> Value {
    let rounding = text.as_ref().and_then(|_| rounding());
    json!({ "os": std::env::consts::OS, "omarchy": text.map(|t| colours(&t)), "rounding": rounding })
}

/// The system the window is on, and Omarchy's colours when it is Omarchy.
#[tauri::command]
pub fn theme() -> Value {
    told(read())
}

/// Look at the theme once a second and tell the window when it changed.
pub fn watch(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut last = read();
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let now = read();
            // A theme being swapped is gone for a moment: wait for the new one.
            if now.is_some() && now != last {
                last = now.clone();
                let _ = app.emit("theme", told(now));
            }
        }
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn reads_the_colours_and_nothing_else() {
        let seen = super::colours("mode = \"dark\"\n\n# a note\naccent = \"#faa968\"\nbad = \"url(x)\"\n");
        assert_eq!(seen, serde_json::json!({ "mode": "dark", "accent": "#faa968" }));
    }
}
