//! Conversations with the box.

use serde_json::{Value, json};
use sprite_core::{ChatRow, ThreadRow};

use crate::{App, off};

fn row(m: ChatRow) -> Value {
    json!({
        "seq": m.seq, "at": m.at, "mine": m.mine, "text": m.text,
        "thinking": m.thinking, "failed": m.failed, "stopped": m.stopped, "doing": m.doing,
        "waits": m.waits.len(),
        "files": m.files.iter().map(|f| json!({ "name": f.name, "kind": f.kind })).collect::<Vec<_>>(),
        // Cards as plain text for now: a title, a main line, what is under it.
        "cards": m.cards.iter().map(|c| json!({ "title": c.title, "headline": c.headline, "text": c.text })).collect::<Vec<_>>(),
    })
}

fn thread_row(t: ThreadRow) -> Value {
    json!({ "id": t.id, "title": t.title, "by_sprite": t.by_sprite, "at": t.at, "last": t.last, "unread": t.unread })
}

#[tauri::command]
pub async fn threads(app: tauri::State<'_, App>) -> Result<Vec<Value>, String> {
    off(&app, |sprite| Ok(sprite.threads()?.into_iter().map(thread_row).collect())).await
}

#[tauri::command]
pub async fn new_thread(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| Ok(thread_row(sprite.new_thread()?))).await
}

#[tauri::command]
pub async fn chat(app: tauri::State<'_, App>, thread: String, before: u64) -> Result<Value, String> {
    off(&app, move |sprite| {
        let page = sprite.chat(thread, before)?;
        Ok(json!({ "messages": page.messages.into_iter().map(row).collect::<Vec<_>>(), "has_model": page.has_model, "seq": page.seq }))
    })
    .await
}

#[tauri::command]
pub async fn say(app: tauri::State<'_, App>, thread: String, text: String) -> Result<Vec<Value>, String> {
    off(&app, move |sprite| Ok(sprite.say(thread, text, vec![])?.into_iter().map(row).collect())).await
}

#[tauri::command]
pub async fn stop(app: tauri::State<'_, App>, thread: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.chat_stop(thread)).await
}

/// Wait for something to change in the conversations; the window asks again each time.
#[tauri::command]
pub async fn wait(app: tauri::State<'_, App>, since: u64) -> Result<Value, String> {
    let alone = app.alone.clone();
    off(&app, move |sprite| {
        let news = sprite.chat_wait(since, 50)?;
        // A window left open for weeks keeps its lease from running out.
        let _ = alone.keep(&sprite, false);
        Ok(json!({ "seq": news.seq, "changed": news.changed }))
    })
    .await
}

fn validate_external_url(url: &str) -> Result<&str, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return Err("invalid link".into());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")) {
        return Err("unsupported link scheme".into());
    }
    Ok(trimmed)
}

fn spawn_opener(program: &str, url: &str) -> Result<(), String> {
    let clean = validate_external_url(url)?;
    let mut child = std::process::Command::new(program)
        .arg(clean)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| format!("could not open link: {e}"))?;
    // Wait for it off to the side: a child nobody waits for stays a zombie until the app exits.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

/// Open an external http(s) or mailto link in the system browser/handler,
/// never inside the app or in a new webview window. The link goes to the opener
/// as one argument, never through a shell: `&` in it must stay part of the link.
#[tauri::command]
pub fn open_link(url: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        spawn_opener("open", &url)
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        spawn_opener("xdg-open", &url)
    }
    #[cfg(not(unix))]
    {
        validate_external_url(&url)?;
        Err("links cannot be opened on this system yet".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_external_url_schemes() {
        assert_eq!(validate_external_url("https://example.com/guide"), Ok("https://example.com/guide"));
        assert_eq!(validate_external_url("http://example.com"), Ok("http://example.com"));
        assert_eq!(validate_external_url("mailto:test@example.com"), Ok("mailto:test@example.com"));
        assert_eq!(validate_external_url("  HTTPS://EXAMPLE.COM/x  "), Ok("HTTPS://EXAMPLE.COM/x"));

        assert!(validate_external_url("").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("file:///etc/passwd").is_err());
        assert!(validate_external_url("data:text/html,hi").is_err());
        assert!(validate_external_url("https://example.com\nfoo").is_err());
        assert!(validate_external_url("--help").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn spawn_opener_passes_url_to_system_handler() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("opened.txt");
        let stub = dir.path().join("xdg-open");
        std::fs::write(&stub, format!("#!/bin/sh\nprintf '%s' \"$1\" > {}\n", out.display())).unwrap();
        std::fs::set_permissions(&stub, std::fs::Permissions::from_mode(0o755)).unwrap();

        spawn_opener(stub.to_str().unwrap(), "https://example.com/guide?a=1&b=2").unwrap();

        let mut got = String::new();
        for _ in 0..40 {
            if let Ok(text) = std::fs::read_to_string(&out) {
                if !text.is_empty() {
                    got = text;
                    break;
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        assert_eq!(got, "https://example.com/guide?a=1&b=2");
        assert!(spawn_opener(stub.to_str().unwrap(), "javascript:alert(1)").is_err());
    }
}
