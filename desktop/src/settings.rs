//! Settings: this person's devices, and what the box says about itself.

use serde_json::{Value, json};

use crate::{App, off};

/// This person's devices, the one in hand first.
#[tauri::command]
pub async fn devices(app: tauri::State<'_, App>) -> Result<Vec<Value>, String> {
    off(&app, |sprite| {
        Ok(sprite
            .devices()?
            .into_iter()
            .map(|d| json!({ "id": d.id, "name": d.name, "this": d.this, "how": d.how, "last_used": d.last_used, "in_use": d.in_use, "waiting": d.waiting }))
            .collect())
    })
    .await
}

/// A code for one more device.
#[tauri::command]
pub async fn add_device(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| {
        let made = sprite.add_device()?;
        Ok(json!({ "code": made.code, "expires_at": made.expires_at }))
    })
    .await
}

#[tauri::command]
pub async fn remove_device(app: tauri::State<'_, App>, id: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.remove_device(id, false)).await
}

/// Let in a device that asked to join through iCloud and waits, or turn it away.
#[tauri::command]
pub async fn answer_device(app: tauri::State<'_, App>, id: String, allow: bool) -> Result<(), String> {
    off(&app, move |sprite| if allow { sprite.allow_device(id) } else { sprite.refuse_device(id) }).await
}

/// The switch under Devices: whether this desktop opens the box by itself
/// after a restart. Off drops the lease here and on the box. Answers where
/// the switch now stands, and separately what went wrong with the lease.
#[tauri::command]
pub async fn set_unlock_alone(app: tauri::State<'_, App>, on: bool) -> Result<Value, String> {
    let alone = app.alone.clone();
    off(&app, move |sprite| {
        let fault = alone.switch(&sprite, on)?;
        Ok(json!({ "on": on, "error": fault.map(|e| e.to_string()) }))
    })
    .await
}

/// Choose the voice service calls go through, give the key for OpenAI's,
/// or both. An empty key takes it away.
#[tauri::command]
pub async fn set_voice(app: tauri::State<'_, App>, provider: Option<String>, openai_key: Option<String>) -> Result<Value, String> {
    off(&app, move |sprite| {
        let now = sprite.set_voice(provider, openai_key)?;
        Ok(json!({ "provider": now.provider, "openai": now.openai }))
    })
    .await
}

/// What the box says about itself: who it belongs to, its version, its
/// model, the machine it runs on, how it works by itself, and assistants.
#[tauri::command]
pub async fn settings(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| {
        let status = sprite.status()?;
        Ok(json!({
            "person": status.person_name, "role": status.role, "version": status.version,
            "update": sprite.update_state().ok().map(|u| json!({
                "available": u.available, "can_update": u.can_update,
                "last_version": u.last_version, "last_result": u.last_result, "last_at": u.last_at,
            })),
            "model": sprite.model().ok().map(|m| json!({ "set": m.set, "model": m.model, "maker": m.maker, "trouble": m.trouble })),
            // A box from before calls had a choice of voice says nothing here.
            "voice": sprite.voice().ok().map(|v| json!({ "provider": v.provider, "openai": v.openai })),
            "machine": sprite.machine().ok().map(|m| json!({
                "name": m.name, "cpu": m.cpu, "cores": m.cores, "memory_mb": m.memory_mb, "memory_free_mb": m.memory_free_mb,
                "disk_mb": m.disk_mb, "disk_free_mb": m.disk_free_mb,
                "accelerators": m.accelerators.into_iter().map(|a| a.name).collect::<Vec<_>>(),
            })),
            "rounds": sprite.rounds().ok().map(|r| json!({
                "on": r.on, "every_hours": r.every_hours, "most_a_day": r.most_a_day, "from_hour": r.from_hour, "to_hour": r.to_hour,
                "today": r.today, "last_at": r.last_at,
            })),
            "assistants": sprite.assistants().unwrap_or_default().into_iter().filter(|a| !a.revoked).map(|a| json!({
                "name": a.name, "can_write": a.can_write, "mail": a.mail, "plugins": a.plugins, "records": a.records,
            })).collect::<Vec<_>>(),
        }))
    })
    .await
}
