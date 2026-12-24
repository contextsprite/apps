//! Claiming or joining a box, and where the app stands with it.

use serde_json::{Value, json};
use sprite_core::LockState;

use crate::{App, device_name, off};

/// Where the app stands: paired or not, and when paired what the box says.
#[tauri::command]
pub async fn start(app: tauri::State<'_, App>) -> Result<Value, String> {
    let (kept, alone) = (app.kept, app.alone.clone());
    off(&app, move |sprite| {
        if !sprite.is_paired() {
            return Ok(json!({ "paired": false, "kept": kept }));
        }
        let unlocks = alone.on();
        let mut status = sprite.status();
        if unlocks {
            // A box that restarted is opened here, without a question.
            if matches!(&status, Ok(s) if s.state == LockState::Locked && !s.needs_keys) && alone.answer() {
                status = sprite.status();
            }
            // Found open: the lease is made, or renewed with a new key.
            if matches!(&status, Ok(s) if s.state == LockState::Ready && !s.needs_keys) {
                let _ = alone.keep(&sprite, false);
            }
        }
        Ok(match status {
            Ok(s) => json!({
                "paired": true, "kept": kept, "unlocks": unlocks, "locked": s.state == LockState::Locked, "needs_keys": s.needs_keys,
                "person": s.person_name, "role": s.role, "version": s.version,
            }),
            Err(e) => json!({ "paired": true, "kept": kept, "unlocks": unlocks, "error": e.to_string() }),
        })
    })
    .await
}

/// The start of the key of the box at an address, to compare with its log
/// before claiming. A claim link is read without contacting anything.
#[tauri::command]
pub async fn look(app: tauri::State<'_, App>, addr: String, link: String) -> Result<Value, String> {
    off(&app, move |sprite| {
        if link.trim().is_empty() {
            return Ok(json!({ "box_key": sprite.box_key_at(addr.trim().to_string())? }));
        }
        let seen = sprite.read_claim_link(link.trim().to_string())?;
        Ok(json!({ "box_key": seen.box_key, "addr": seen.addr }))
    })
    .await
}

#[tauri::command]
pub async fn claim(app: tauri::State<'_, App>, addr: String, code: String, link: String, person: String) -> Result<(), String> {
    let alone = app.alone.clone();
    off(&app, move |sprite| {
        let addr = addr.trim().to_string();
        if link.trim().is_empty() {
            sprite.claim_with_code(addr, code.trim().to_string(), person.trim().to_string(), device_name())?;
        } else {
            sprite.claim_with_link(
                link.trim().to_string(),
                (!addr.is_empty()).then_some(addr),
                person.trim().to_string(),
                device_name(),
            )?;
        }
        alone.paired(&sprite);
        Ok(())
    })
    .await
}

/// Join a box that is already claimed, with the code another device shows
/// under Devices, "Add a device": typed with the address, or as its link.
#[tauri::command]
pub async fn join(app: tauri::State<'_, App>, addr: String, code: String) -> Result<(), String> {
    let alone = app.alone.clone();
    off(&app, move |sprite| {
        let (addr, code) = (addr.trim().to_string(), code.trim().to_string());
        if code.starts_with("sprite://") {
            sprite.join_with_link(code, (!addr.is_empty()).then_some(addr), device_name())?;
        } else {
            sprite.join_with_code(addr, code, device_name())?;
        }
        alone.paired(&sprite);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn unlock(app: tauri::State<'_, App>) -> Result<(), String> {
    off(&app, |sprite| sprite.unlock()).await
}

#[tauri::command]
pub async fn forget(app: tauri::State<'_, App>) -> Result<(), String> {
    off(&app, |sprite| sprite.forget()).await
}
