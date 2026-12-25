//! Sprite on a desktop: one window to claim a box and talk with it.
//!
//! Everything that talks to the box goes through `sprite-core`, the same
//! core the phone apps use. This file only holds the secrets, hands the
//! core's calls to the window, and turns its rows into JSON.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use sprite_core::{ChatRow, LeaseOutcome, LockState, SecretStore, Sprite, SpriteError, ThreadRow, answer_lease_unwoken};

const SERVICE: &str = "sprite-desktop";

/// What this device is called on the box: the machine's name when it has one.
fn device_name() -> String {
    let host = std::fs::read_to_string("/etc/hostname").unwrap_or_default();
    match host.trim() {
        "" => "Desktop".into(),
        host => format!("Desktop ({host})"),
    }
}

/// Secrets in the desktop's keyring (the Secret Service: GNOME Keyring,
/// KWallet, KeePassXC), one entry each.
struct Keyring;

impl Keyring {
    /// Whether a keyring answers: one entry written, read back and removed.
    fn works() -> bool {
        let Ok(entry) = keyring::Entry::new(SERVICE, "check") else { return false };
        let ok = entry.set_secret(b"1").is_ok() && entry.get_secret().is_ok_and(|v| v == b"1");
        let _ = entry.delete_credential();
        ok
    }
}

impl SecretStore for Keyring {
    fn get(&self, name: String) -> Option<Vec<u8>> {
        keyring::Entry::new(SERVICE, &name).ok()?.get_secret().ok()
    }
    fn set(&self, name: String, value: Vec<u8>) {
        if let Err(e) = keyring::Entry::new(SERVICE, &name).and_then(|entry| entry.set_secret(&value)) {
            eprintln!("sprite-desktop: the keyring did not keep `{name}`: {e}");
        }
    }
    fn remove(&self, name: String) {
        if let Ok(entry) = keyring::Entry::new(SERVICE, &name) {
            let _ = entry.delete_credential();
        }
    }
}

/// With no keyring running nothing is kept: the keys live as long as the
/// app is open and are never written to a file.
#[derive(Default)]
struct Forgetful(Mutex<BTreeMap<String, Vec<u8>>>);

impl SecretStore for Forgetful {
    fn get(&self, name: String) -> Option<Vec<u8>> {
        self.0.lock().unwrap().get(&name).cloned()
    }
    fn set(&self, name: String, value: Vec<u8>) {
        self.0.lock().unwrap().insert(name, value);
    }
    fn remove(&self, name: String) {
        self.0.lock().unwrap().remove(&name);
    }
}

struct App {
    sprite: Arc<Sprite>,
    /// The keys are in the keyring and outlive the app.
    kept: bool,
    alone: Arc<Alone>,
}

/// Opening the box after a restart without being asked. This desktop holds
/// a lease for that, kept by the core with the other secrets and never in
/// a file. Nothing wakes a desktop: it answers while the window is open and
/// when the app starts.
struct Alone {
    secrets: Arc<dyn SecretStore>,
    /// The app's folder. An empty file `unlock-off` there says the person
    /// switched this off; it is on without one.
    dir: PathBuf,
    /// When the lease was last renewed. Its lock is also held over every
    /// use of the lease and every change of the switch, so that a renewal
    /// that started before the switch went off cannot finish after it.
    renewed: Mutex<Option<Instant>>,
}

impl Alone {
    fn off_mark(&self) -> PathBuf {
        self.dir.join("unlock-off")
    }

    fn on(&self) -> bool {
        !self.off_mark().exists()
    }

    /// Make the lease, or renew it with a new key: at most once an hour
    /// unless `now`. The box must be open. Does nothing when switched off.
    fn keep(&self, sprite: &Sprite, now: bool) -> Result<(), SpriteError> {
        let mut renewed = self.renewed.lock().unwrap();
        // Read under the lock: the switch may have gone off while this waited.
        if !self.on() || (!now && renewed.is_some_and(|at| at.elapsed() < Duration::from_secs(3600))) {
            return Ok(());
        }
        sprite.lease_renew()?;
        *renewed = Some(Instant::now());
        Ok(())
    }

    /// This desktop has just claimed or joined a box: it gets its lease
    /// at once. A box that was locked when it joined gives the lease when
    /// the app next finds it open.
    fn paired(&self, sprite: &Sprite) {
        let _ = self.keep(sprite, true);
    }

    /// The box is locked: open it with the lease if it is where it was.
    fn answer(&self) -> bool {
        let _held = self.renewed.lock().unwrap();
        self.on() && matches!(answer_lease_unwoken(self.secrets.clone()), LeaseOutcome::Unlocked | LeaseOutcome::AlreadyOpen)
    }

    /// The switch. `Err` is a switch that did not move. `Ok` is one that
    /// did, with what went wrong with the lease after that, if anything:
    /// the choice is kept either way and the lease is tried again later.
    fn switch(&self, sprite: &Sprite, on: bool) -> Result<Option<SpriteError>, SpriteError> {
        let kept = |e: std::io::Error| SpriteError::Storage { reason: e.to_string() };
        let mut renewed = self.renewed.lock().unwrap();
        let done = if on {
            match std::fs::remove_file(self.off_mark()) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(kept(e)),
                _ => {}
            }
            sprite.lease_renew().map(|_| *renewed = Some(Instant::now()))
        } else {
            std::fs::write(self.off_mark(), b"").map_err(kept)?;
            *renewed = None;
            // The lease is gone from this desktop either way, which is what counts.
            sprite.lease_drop()
        };
        // Out of reach or locked is no fault: the lease is made when the box
        // is next found open, and a dropped one runs out on the box.
        Ok(match done {
            Ok(()) | Err(SpriteError::Offline { .. } | SpriteError::Locked) => None,
            Err(e) => Some(e),
        })
    }
}

/// Where the app's own state is: `$SPRITE_DESKTOP_DIR`, else the usual
/// data folder. Without a keyring, a folder that goes when the app closes.
fn state_dir(kept: bool) -> PathBuf {
    if !kept {
        return std::env::temp_dir().join(format!("sprite-desktop-{}", std::process::id()));
    }
    if let Some(dir) = std::env::var_os("SPRITE_DESKTOP_DIR") {
        return PathBuf::from(dir);
    }
    let data = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_else(|| ".".into())).join(".local/share"));
    data.join("sprite-desktop")
}

fn make_private(dir: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

fn said(e: SpriteError) -> String {
    e.to_string()
}

/// Run one of the core's calls off the window's thread: they wait on the network.
async fn off<T: Send + 'static>(app: &tauri::State<'_, App>, call: impl FnOnce(Arc<Sprite>) -> Result<T, SpriteError> + Send + 'static) -> Result<T, String> {
    let sprite = app.sprite.clone();
    tauri::async_runtime::spawn_blocking(move || call(sprite).map_err(said))
        .await
        .map_err(|e| e.to_string())?
}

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

/// Where the app stands: paired or not, and when paired what the box says.
#[tauri::command]
async fn start(app: tauri::State<'_, App>) -> Result<Value, String> {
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
async fn look(app: tauri::State<'_, App>, addr: String, link: String) -> Result<Value, String> {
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
async fn claim(app: tauri::State<'_, App>, addr: String, code: String, link: String, person: String) -> Result<(), String> {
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
async fn join(app: tauri::State<'_, App>, addr: String, code: String) -> Result<(), String> {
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

/// This person's devices, the one in hand first.
#[tauri::command]
async fn devices(app: tauri::State<'_, App>) -> Result<Vec<Value>, String> {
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
async fn add_device(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| {
        let made = sprite.add_device()?;
        Ok(json!({ "code": made.code, "expires_at": made.expires_at }))
    })
    .await
}

#[tauri::command]
async fn remove_device(app: tauri::State<'_, App>, id: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.remove_device(id, false)).await
}

/// Let in a device that asked to join through iCloud and waits, or turn it away.
#[tauri::command]
async fn answer_device(app: tauri::State<'_, App>, id: String, allow: bool) -> Result<(), String> {
    off(&app, move |sprite| if allow { sprite.allow_device(id) } else { sprite.refuse_device(id) }).await
}

#[tauri::command]
async fn unlock(app: tauri::State<'_, App>) -> Result<(), String> {
    off(&app, |sprite| sprite.unlock()).await
}

/// The switch under Devices: whether this desktop opens the box by itself
/// after a restart. Off drops the lease here and on the box. Answers where
/// the switch now stands, and separately what went wrong with the lease.
#[tauri::command]
async fn set_unlock_alone(app: tauri::State<'_, App>, on: bool) -> Result<Value, String> {
    let alone = app.alone.clone();
    off(&app, move |sprite| {
        let fault = alone.switch(&sprite, on)?;
        Ok(json!({ "on": on, "error": fault.map(|e| e.to_string()) }))
    })
    .await
}

#[tauri::command]
async fn forget(app: tauri::State<'_, App>) -> Result<(), String> {
    off(&app, |sprite| sprite.forget()).await
}

#[tauri::command]
async fn threads(app: tauri::State<'_, App>) -> Result<Vec<Value>, String> {
    off(&app, |sprite| Ok(sprite.threads()?.into_iter().map(thread_row).collect())).await
}

#[tauri::command]
async fn new_thread(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| Ok(thread_row(sprite.new_thread()?))).await
}

#[tauri::command]
async fn chat(app: tauri::State<'_, App>, thread: String, before: u64) -> Result<Value, String> {
    off(&app, move |sprite| {
        let page = sprite.chat(thread, before)?;
        Ok(json!({ "messages": page.messages.into_iter().map(row).collect::<Vec<_>>(), "has_model": page.has_model, "seq": page.seq }))
    })
    .await
}

#[tauri::command]
async fn say(app: tauri::State<'_, App>, thread: String, text: String) -> Result<Vec<Value>, String> {
    off(&app, move |sprite| Ok(sprite.say(thread, text, vec![])?.into_iter().map(row).collect())).await
}

#[tauri::command]
async fn stop(app: tauri::State<'_, App>, thread: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.chat_stop(thread)).await
}

/// Wait for something to change in the conversations; the window asks again each time.
#[tauri::command]
async fn wait(app: tauri::State<'_, App>, since: u64) -> Result<Value, String> {
    let alone = app.alone.clone();
    off(&app, move |sprite| {
        let news = sprite.chat_wait(since, 50)?;
        // A window left open for weeks keeps its lease from running out.
        let _ = alone.keep(&sprite, false);
        Ok(json!({ "seq": news.seq, "changed": news.changed }))
    })
    .await
}

fn main() {
    // `SPRITE_DESKTOP_NO_KEYRING=1` keeps nothing on purpose: for trying a test box
    // without leaving its keys in the keyring.
    let kept = std::env::var_os("SPRITE_DESKTOP_NO_KEYRING").is_none() && Keyring::works();
    let dir = state_dir(kept);
    let secrets: Arc<dyn SecretStore> = if kept { Arc::new(Keyring) } else { Arc::new(Forgetful::default()) };
    let sprite = make_private(&dir)
        .map_err(|e| e.to_string())
        .and_then(|()| Sprite::open(dir.to_string_lossy().into_owned(), secrets.clone()).map_err(said));
    let sprite = match sprite {
        Ok(sprite) => sprite,
        Err(e) => {
            eprintln!("sprite-desktop: could not open {}: {e}", dir.display());
            std::process::exit(1);
        }
    };
    let leftover = (!kept).then(|| dir.clone());

    tauri::Builder::default()
        .manage(App {
            sprite,
            kept,
            alone: Arc::new(Alone {
                secrets,
                dir: dir.clone(),
                renewed: Mutex::new(None),
            }),
        })
        .invoke_handler(tauri::generate_handler![
            start,
            look,
            claim,
            join,
            devices,
            add_device,
            remove_device,
            answer_device,
            unlock,
            set_unlock_alone,
            forget,
            threads,
            new_thread,
            chat,
            say,
            stop,
            wait
        ])
        .build(tauri::generate_context!())
        .expect("the window could not be opened")
        .run(move |_, event| {
            if let (tauri::RunEvent::Exit, Some(dir)) = (&event, &leftover) {
                let _ = std::fs::remove_dir_all(dir);
            }
        });
}
