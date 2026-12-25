//! Sprite on a desktop: one window with the box's dashboard, conversations,
//! sources, workflows and settings.
//!
//! Everything that talks to the box goes through `sprite-core`, the same
//! core the phone apps use. This file holds the secrets and registers the
//! commands; each section's commands are in its own module.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use sprite_core::{LeaseOutcome, SecretStore, Sprite, SpriteError, answer_lease_unwoken};

mod capture;
mod chat;
mod dashboard;
mod notes;
mod machine;
mod memory;
mod pairing;
mod settings;
mod sources;
mod theme;
mod workflows;

const SERVICE: &str = "sprite-desktop";

/// What this device is called on the box: the machine's name when it has one.
fn device_name() -> String {
    // `SPRITE_DESKTOP_NAME` gives it another name, for trying things out.
    if let Some(name) = std::env::var("SPRITE_DESKTOP_NAME").ok().filter(|n| !n.trim().is_empty()) {
        return name.trim().to_string();
    }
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

fn main() {
    // A start while the app runs hands its request to the app and ends here.
    let started = capture::begin();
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
    let machine = machine::Engine::new(machine::config_dir(), dir.clone(), Box::new(sprite.clone()));
    machine.watch();

    tauri::Builder::default()
        .plugin(capture::plugin())
        .manage(App {
            sprite,
            kept,
            alone: Arc::new(Alone {
                secrets,
                dir: dir.clone(),
                renewed: Mutex::new(None),
            }),
        })
        .manage(notes::Open::default())
        .on_window_event(notes::on_window_event)
        .manage(machine)
        .invoke_handler(tauri::generate_handler![
            pairing::start,
            pairing::look,
            pairing::claim,
            pairing::join,
            pairing::unlock,
            pairing::forget,
            chat::threads,
            chat::new_thread,
            chat::chat,
            chat::say,
            chat::stop,
            chat::wait,
            dashboard::dashboard,
            dashboard::todo_done,
            dashboard::reply_run,
            notes::notes_list,
            notes::notes_create,
            notes::notes_open,
            notes::notes_apply,
            notes::notes_sync,
            notes::notes_close,
            memory::memory_types,
            memory::memory_list,
            memory::memory_record,
            memory::memory_change,
            sources::sources,
            sources::source,
            sources::pause_source,
            sources::refresh_source,
            workflows::workflows,
            workflows::workflow,
            workflows::enable_workflow,
            workflows::run_workflow,
            settings::settings,
            settings::devices,
            settings::add_device,
            settings::remove_device,
            settings::answer_device,
            settings::set_unlock_alone,
            theme::theme,
            machine::machine_workflows,
            machine::machine_run,
            machine::machine_answer,
            machine::machine_enable,
            capture::capture_save,
            capture::capture_close
        ])
        .setup(move |app| {
            theme::watch(app.handle().clone());
            capture::setup(app.handle(), started);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the window could not be opened")
        .run(move |_, event| {
            if let (tauri::RunEvent::Exit, Some(dir)) = (&event, &leftover) {
                let _ = std::fs::remove_dir_all(dir);
            }
        });
}
