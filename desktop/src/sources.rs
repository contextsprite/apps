//! Sources: what brings the person's things into the box.

use serde_json::{Value, json};
use sprite_core::SourceRow;

use crate::{App, off};

fn row(s: SourceRow) -> Value {
    json!({
        "id": s.id, "connector": s.connector, "name": s.name, "state": s.state, "paused": s.paused,
        "last_ok": s.last_ok, "error": s.error, "items": s.items, "log": s.log,
    })
}

/// The connected sources, and the kinds of source the box can connect.
#[tauri::command]
pub async fn sources(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| {
        let sources = sprite.sources()?;
        let kinds = sprite.connectors().unwrap_or_default();
        Ok(json!({
            "sources": sources.into_iter().map(row).collect::<Vec<_>>(),
            "kinds": kinds.into_iter().map(|c| json!({
                "id": c.id, "name": c.name, "about": c.about, "version": c.version, "writes": c.writes,
            })).collect::<Vec<_>>(),
        }))
    })
    .await
}

/// One source with its newest log lines.
#[tauri::command]
pub async fn source(app: tauri::State<'_, App>, id: String) -> Result<Value, String> {
    off(&app, move |sprite| sprite.source(id).map(row)).await
}

#[tauri::command]
pub async fn pause_source(app: tauri::State<'_, App>, id: String, paused: bool) -> Result<Value, String> {
    off(&app, move |sprite| sprite.pause_source(id, paused).map(row)).await
}

#[tauri::command]
pub async fn refresh_source(app: tauri::State<'_, App>, id: String) -> Result<Value, String> {
    off(&app, move |sprite| sprite.refresh_source(id).map(row)).await
}
