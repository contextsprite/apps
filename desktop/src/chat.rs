//! Conversations with the box.

use serde_json::{Value, json};
use sprite_core::{ApprovalRow, ChatRow, Sprite, SpriteError, ThreadRow, WorkflowRow};

use crate::{App, dashboard, off};

fn row(m: &ChatRow, waits: Vec<Value>) -> Value {
    json!({
        "seq": m.seq, "at": m.at, "mine": m.mine, "text": m.text,
        "thinking": m.thinking, "failed": m.failed, "stopped": m.stopped, "doing": m.doing,
        "waits": waits,
        "files": m.files.iter().map(|f| json!({ "name": f.name, "kind": f.kind })).collect::<Vec<_>>(),
        "cards": m.cards.iter().map(|c| json!({
            "title": c.title, "headline": c.headline, "text": c.text, "parts": c.parts.iter().map(dashboard::part).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
    })
}

// ---- what an answer left waiting ----
//
// Each is `kind` (`approval`, `workflow` or `run`) and `id`, what is asked
// (`title`, `question`, `facts`, `text`, `note`), the `choices` as word and
// label, whether it is still `open`, and once it is not, the `answer`. A `run`
// names its `workflow`, which is what takes its place once it is answered.

/// Something to be done outside the box: all of it is shown, as on the phone.
pub(crate) fn approval(a: &ApprovalRow) -> Value {
    let mail = a.action == "send" && !a.to.is_empty();
    let to = a.to.join(", ");
    if a.state != "waiting" {
        return json!({
            "kind": "approval", "id": a.id, "open": false,
            "title": a.source_name, "question": if a.subject.is_empty() { &a.about } else { &a.subject },
            "answer": match (a.state.as_str(), mail) {
                ("done", true) => format!("Sent to {to}."),
                ("done", false) => "Done.".into(),
                ("declined", true) => "Not sent. You declined it.".into(),
                ("declined", false) => "Not done. You declined it.".into(),
                ("approved", true) => format!("Sending to {to}…"),
                ("approved", false) => "You allowed it. Under way…".into(),
                (_, true) => format!("Not sent: {}", a.result),
                (_, false) => format!("Not done: {}", a.result),
            },
        });
    }
    let facts = [("From", &a.source_name), ("To", &to), ("Cc", &a.cc.join(", "))].map(|(name, value)| json!([name, value]));
    json!({
        "kind": "approval", "id": a.id, "open": true,
        "title": format!("{} wants to {}", a.asked_by, if mail { "send an email".into() } else { format!("use {}", a.source_name) }),
        "question": if mail { &a.subject } else { &a.about },
        "facts": facts.into_iter().filter(|f| mail && f[1] != "").collect::<Vec<_>>(),
        "text": if mail { &a.body } else { &a.input_json },
        "note": if mail { "This is the whole message. It goes out from your account only if you send it." } else { "It is done only if you allow it." },
        "choices": if mail { [["yes", "Send it"], ["no", "Don't send"]] } else { [["yes", "Allow"], ["no", "Don't allow"]] },
    })
}

/// A workflow written because of an answer: the workflow itself while it
/// waits for a yes, then what its runs ask, or else whether it is on.
fn workflow(w: &WorkflowRow) -> Vec<Value> {
    if w.waiting {
        return vec![json!({
            "kind": "workflow", "id": w.id, "open": true,
            "title": format!("{} wrote a workflow", w.written_by), "question": w.name,
            "text": w.lines.iter().map(|l| "    ".repeat(l.depth.into()) + &l.text).collect::<Vec<_>>().join("\n"),
            "note": format!("It is off until you say yes. It waits because {}.", w.needs_yes.join(", and ")),
            "choices": [["yes", if w.replaces.is_empty() { "Switch it on" } else { "Switch it on in place of the old one" }], ["no", "Decline"]],
        })];
    }
    let asks: Vec<Value> = w
        .recent
        .iter()
        .filter(|r| r.ended_at == 0 && !r.choices.is_empty())
        .map(|r| {
            // Words to choose from come with something it told, not a question.
            let told = r.steps.iter().rev().find_map(|s| s.text.strip_prefix("Told you: ")).unwrap_or(&r.started_by);
            json!({
                "kind": "run", "id": r.id, "workflow": w.id, "open": true, "title": w.name,
                "question": if r.question.is_empty() { told } else { &r.question },
                // The same question asked again is another one.
                "asked": r.steps.last().map(|s| s.at), "steps": r.steps.len(),
                "choices": r.choices.iter().map(|word| [word, word]).collect::<Vec<_>>(),
            })
        })
        .collect();
    if !asks.is_empty() {
        return asks;
    }
    // The box writes the person's answer among the run's steps, in words.
    let said = w.recent.first().and_then(|r| r.steps.iter().rev().find(|s| s.text.starts_with("You said ") || s.text.starts_with("You answered ")));
    let on = if w.enabled { "It is on." } else { "It is off." };
    vec![json!({
        "kind": "workflow", "id": w.id, "open": false, "title": "Workflow", "question": w.name,
        "answer": said.map(|s| s.text.as_str()).unwrap_or(on),
    })]
}

/// The workflow as it is now, or none if it was removed since it was listed.
fn still_there(sprite: &Sprite, id: &str) -> Result<Option<WorkflowRow>, SpriteError> {
    match sprite.workflow(id.into()) {
        Ok(w) => Ok(Some(w)),
        // The box's refusal does not say why, its list does.
        Err(e) if sprite.workflows()?.iter().any(|w| w.id == id) => Err(e),
        Err(_) => Ok(None),
    }
}

fn page(sprite: &Sprite, thread: String, before: u64) -> Result<Value, SpriteError> {
    let page = sprite.chat(thread, before)?;
    let any = |kind: &str| page.messages.iter().any(|m| m.waits.iter().any(|w| w.kind == kind));
    let approvals = if any("approval") { sprite.approvals()? } else { vec![] };
    let workflows = if any("workflow") { sprite.workflows()? } else { vec![] };
    let mut messages = Vec::new();
    for m in &page.messages {
        let mut waits = Vec::new();
        for w in &m.waits {
            let gone = |title: &str, answer: &str| json!({ "kind": w.kind, "id": w.id, "open": false, "title": title, "question": "", "answer": answer });
            match w.kind.as_str() {
                // The box lists all that wait, and only the latest answered.
                "approval" => waits.push(approvals.iter().find(|a| a.id == w.id).map(approval).unwrap_or_else(|| gone("Approval", "Answered earlier."))),
                "workflow" => {
                    let now = if workflows.iter().any(|x| x.id == w.id) { still_there(sprite, &w.id)? } else { None };
                    waits.extend(now.map(|w| workflow(&w)).unwrap_or_else(|| vec![gone("Workflow", "Declined or removed.")]));
                }
                // A page the answer made: nothing in it waits for a yes.
                _ => {}
            }
        }
        messages.push(row(m, waits));
    }
    Ok(json!({ "messages": messages, "has_model": page.has_model, "seq": page.seq }))
}

/// The person's answer to one of `waits`, taken by the box once.
fn answer(sprite: &Sprite, kind: &str, id: String, word: String) -> Result<(), SpriteError> {
    let refused = |reason: &str| Err(SpriteError::Invalid { reason: reason.into() });
    match (kind, word.as_str()) {
        ("run", _) => sprite.reply_run(id, word).map(|_| ()),
        ("approval", "yes" | "no") => sprite.answer_approval(id, word == "yes").map(|_| ()),
        // Declining removes it: never one that was switched on elsewhere meanwhile.
        ("workflow", "yes" | "no") if !sprite.workflow(id.clone())?.waiting => refused("that workflow was already answered"),
        ("workflow", "yes") => sprite.enable_workflow(id, true).map(|_| ()),
        ("workflow", "no") => sprite.remove_workflow(id),
        _ => refused("that is not an answer to it"),
    }
}

fn thread_row(t: ThreadRow) -> Value {
    json!({
        "id": t.id, "title": t.title, "by_sprite": t.by_sprite, "at": t.at, "last": t.last,
        "unread": t.unread, "archived": t.archived, "card": t.card,
    })
}

/// The person's conversations, archived ones too, or those where `find` was
/// said. What goes on on a card is not among them.
#[tauri::command]
pub async fn conversations(app: tauri::State<'_, App>, find: String) -> Result<Vec<Value>, String> {
    off(&app, move |sprite| {
        let all = sprite.conversations(find)?;
        Ok(all.into_iter().filter(|t| t.card.is_empty()).map(thread_row).collect())
    })
    .await
}

#[tauri::command]
pub async fn conversation_archive(app: tauri::State<'_, App>, id: String, archived: bool) -> Result<(), String> {
    off(&app, move |sprite| sprite.archive_conversation(id, archived).map(|_| ())).await
}

/// Gone with all its words, on every device.
#[tauri::command]
pub async fn conversation_delete(app: tauri::State<'_, App>, id: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.forget_chat(id)).await
}

/// Make a conversation of what went on on a card.
#[tauri::command]
pub async fn card_to_conversation(app: tauri::State<'_, App>, thread: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.card_to_conversation(thread).map(|_| ())).await
}

#[tauri::command]
pub async fn new_thread(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| Ok(thread_row(sprite.new_thread()?))).await
}

#[tauri::command]
pub async fn chat(app: tauri::State<'_, App>, thread: String, before: u64) -> Result<Value, String> {
    off(&app, move |sprite| page(&sprite, thread, before)).await
}

#[tauri::command]
pub async fn say(app: tauri::State<'_, App>, thread: String, text: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.say(thread, text, vec![]).map(|_| ())).await
}

#[tauri::command]
pub async fn answer_wait(app: tauri::State<'_, App>, kind: String, id: String, word: String) -> Result<(), String> {
    off(&app, move |sprite| answer(&sprite, &kind, id, word)).await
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
        Ok(json!({ "seq": news.seq, "changed": news.changed || news.asks }))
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
#[path = "chat_tests.rs"]
mod wait_tests;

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
