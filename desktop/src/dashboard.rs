//! The dashboard: what the box shows today and what waits for the person.

use serde_json::{Value, json};

use crate::{App, off};

/// Everything the dashboard shows, in one answer. The cards decide whether
/// the box was reached; a part an older box does not have comes back empty.
#[tauri::command]
pub async fn dashboard(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| {
        let cards = sprite.cards()?;
        Ok(json!({
            "cards": cards.into_iter().map(|c| json!({
                "workflow_id": c.workflow_id, "name": c.name, "headline": c.headline, "text": c.text,
                "urgent": c.urgent, "at": c.at, "run": c.run, "choices": c.choices,
                "parts": c.parts.into_iter().map(|p| json!({
                    "title": p.title, "empty": p.empty,
                    "lines": p.lines.into_iter().map(|l| json!({ "lead": l.lead, "title": l.title, "detail": l.detail, "figure": l.figure })).collect::<Vec<_>>(),
                })).collect::<Vec<_>>(),
            })).collect::<Vec<_>>(),
            "approvals": sprite.approvals().unwrap_or_default().into_iter().filter(|a| a.state == "waiting").map(|a| json!({
                "id": a.id, "source": a.source_name, "action": a.action, "about": a.about, "asked_by": a.asked_by, "at": a.asked_at,
            })).collect::<Vec<_>>(),
            "todo": sprite.todo().unwrap_or_default().into_iter().map(|t| json!({
                "id": t.id, "kind": t.kind, "title": t.title, "due_at": t.due_at, "every": t.every,
            })).collect::<Vec<_>>(),
            "goals": sprite.goals().unwrap_or_default().into_iter().map(|g| json!({
                "id": g.id, "title": g.title, "per": g.per, "target": g.target, "at_most": g.at_most, "value": g.value, "state": g.state,
            })).collect::<Vec<_>>(),
            "notices": sprite.notices(8).unwrap_or_default().into_iter().map(|n| json!({
                "seq": n.seq, "at": n.at, "title": n.title, "text": n.text,
            })).collect::<Vec<_>>(),
            "views": sprite.views().unwrap_or_default().into_iter().map(|v| json!({
                "id": v.id, "title": v.title, "about": v.about, "updated_at": v.updated_at,
            })).collect::<Vec<_>>(),
        }))
    })
    .await
}

#[tauri::command]
pub async fn todo_done(app: tauri::State<'_, App>, id: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.todo_done(id)).await
}

/// Answer a card that asks, with one of its words.
#[tauri::command]
pub async fn reply_run(app: tauri::State<'_, App>, run: String, word: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.reply_run(run, word).map(|_| ())).await
}

/// A view drawn now as a standalone HTML document.
#[tauri::command]
pub async fn view_page(app: tauri::State<'_, App>, id: String) -> Result<String, String> {
    off(&app, move |sprite| sprite.view_page(id)).await
}
