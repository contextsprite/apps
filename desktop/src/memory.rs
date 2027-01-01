//! Memory: what the box holds about the person, by type, to look through
//! and put right.

use serde_json::{Value, json};
use sprite_core::{Sprite, SpriteError};

use crate::{App, off};

/// How many records one page of a list holds.
const PAGE: u64 = 50;

fn ask(sprite: &Sprite, tool: &str, args: Value) -> Result<Value, SpriteError> {
    let text = sprite.memory(tool.into(), args.to_string())?;
    serde_json::from_str(&text).map_err(|e| SpriteError::Refused { reason: format!("Sprite sent an answer this app can't read: {e}") })
}

/// A type's name is also a table's name in what is asked of the box.
fn plain(kind: &str) -> Result<(), SpriteError> {
    let ok = !kind.is_empty() && kind.len() <= 64 && kind.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
    if ok { Ok(()) } else { Err(SpriteError::Invalid { reason: "That is not a type on this box".into() }) }
}

/// The person's own types are written here; the rest come from a source,
/// a workflow or a table, and are only read.
fn own(columns: &Value) -> bool {
    columns.as_array().is_some_and(|c| c.iter().any(|name| name == "updated"))
}

/// The types the box has, each with how many there are.
#[tauri::command]
pub async fn memory_types(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| {
        sprite.memory_reach()?;
        let schema = ask(&sprite, "schema", json!({}))?;
        let types: Vec<Value> = schema["types"]
            .as_array()
            .map(|all| {
                all.iter()
                    .map(|t| {
                        let from = match &t["source"] {
                            Value::Array(names) => names.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "),
                            other => other.as_str().unwrap_or("").to_string(),
                        };
                        json!({ "type": t["type"], "count": t["count"], "own": own(&t["columns"]), "from": from, "about": t["about"] })
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(json!({ "types": types }))
    })
    .await
}

/// One page of a type's records, newest first; or, with words to look
/// for, what the box's search finds among them.
#[tauri::command]
pub async fn memory_list(app: tauri::State<'_, App>, kind: String, own: bool, query: String, page: u64) -> Result<Value, String> {
    off(&app, move |sprite| {
        // Words with no type are looked for in all of them.
        let all = kind.is_empty() && !query.trim().is_empty();
        if !all {
            plain(&kind)?;
        }
        if !query.trim().is_empty() {
            let mut args = json!({ "query": query.trim(), "limit": PAGE });
            if !all {
                args["types"] = json!([kind]);
            }
            let found = ask(&sprite, "search", args)?;
            let rows: Vec<Value> = found["results"]
                .as_array()
                .map(|all| {
                    all.iter()
                        .map(|r| json!({ "id": r["id"], "type": r["type"], "title": r["title"], "at": r.get("updated_at").or(r.get("at")), "snippet": r["snippet"] }))
                        .collect()
                })
                .unwrap_or_default();
            return Ok(json!({ "rows": rows, "more": false }));
        }
        let stamp = if own { "updated" } else { "at" };
        // One more than a page, to know whether another follows.
        let sql = format!("SELECT id, title, {stamp} FROM \"{kind}\" ORDER BY {stamp} DESC, id LIMIT {} OFFSET {}", PAGE + 1, page * PAGE);
        let answer = ask(&sprite, "query", json!({ "sql": sql }))?;
        let mut rows: Vec<Value> = answer["rows"]
            .as_array()
            .map(|all| all.iter().map(|r| json!({ "id": r[0], "title": r[1], "at": r[2] })).collect())
            .unwrap_or_default();
        let more = rows.len() as u64 > PAGE;
        rows.truncate(PAGE as usize);
        Ok(json!({ "rows": rows, "more": more }))
    })
    .await
}

fn record(sprite: &Sprite, id: &str) -> Result<Value, SpriteError> {
    let mut got = ask(sprite, "get", json!({ "id": id }))?;
    if got.get("blocks").is_some() {
        got["own"] = json!(true);
        // When it was made is not in what `get` says.
        let kind = got["type"].as_str().unwrap_or("").to_string();
        let safe = id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
        if plain(&kind).is_ok() && safe {
            let made = ask(sprite, "query", json!({ "sql": format!("SELECT created FROM \"{kind}\" WHERE id = '{id}'") }));
            got["created_at"] = made.map(|m| m["rows"][0][0].clone()).unwrap_or(Value::Null);
        }
    } else {
        got["own"] = json!(false);
        // Which source brought it in, by the name the person gave it.
        let from = got["source"].as_str().unwrap_or("").to_string();
        let name = match from.as_str() {
            "records" => Some("A workflow".to_string()),
            _ => sprite.sources().ok().and_then(|all| all.into_iter().find(|s| s.id == from).map(|s| s.name)),
        };
        got["from"] = json!(name.unwrap_or(from));
    }
    Ok(got)
}

/// One record in full.
#[tauri::command]
pub async fn memory_record(app: tauri::State<'_, App>, id: String) -> Result<Value, String> {
    off(&app, move |sprite| record(&sprite, &id)).await
}

/// Change a record, or with `remove` put it away. `version` is the one
/// that was read: when the box has a newer one, nothing is changed and
/// the answer says `conflict` with the record as it is now.
#[tauri::command]
pub async fn memory_change(app: tauri::State<'_, App>, id: String, version: String, edits: Vec<Value>, remove: bool) -> Result<Value, String> {
    off(&app, move |sprite| {
        let now = record(&sprite, &id)?;
        if now["version"].as_str() != Some(version.as_str()) {
            return Ok(json!({ "conflict": true, "record": now }));
        }
        let mut args = json!({ "id": id, "version": version });
        if !edits.is_empty() {
            args["edits"] = json!(edits);
        }
        if remove {
            args["archive"] = json!(true);
        }
        ask(&sprite, "update", args)?;
        if remove {
            return Ok(json!({ "removed": true }));
        }
        Ok(json!({ "record": record(&sprite, &id)? }))
    })
    .await
}
