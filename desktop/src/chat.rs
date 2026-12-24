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
