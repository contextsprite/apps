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

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use sprite_core::{LeaseOutcome, SecretStore, Sprite, SpriteError, answer_lease_unwoken};
use tauri::Manager;

mod capture;
mod chat;
mod dashboard;
mod machine;
mod memory;
mod mind;
mod notes;
mod notices;
mod pairing;
mod settings;
mod sources;
mod theme;
mod voice;
mod work;
mod workflows;

const SERVICE: &str = "sprite-desktop";

/// What this device is called on the box: the machine's name when it has one.
fn device_name() -> String {
    // `SPRITE_DESKTOP_NAME` gives it another name, for trying things out.
    if let Some(name) = std::env::var("SPRITE_DESKTOP_NAME").ok().filter(|n| !n.trim().is_empty()) {
        return name.trim().to_string();
    }
    // The system's own name for the machine, on Linux and on a Mac.
    let host = sysinfo::System::host_name().unwrap_or_default();
    // A Mac's name ends in ".local".
    match host.trim().trim_end_matches(".local") {
        "" => "Desktop".into(),
        host => format!("Desktop ({host})"),
    }
}

/// Secrets in the desktop's keyring (the Secret Service: GNOME Keyring,
/// KWallet, KeePassXC), one entry each.
///
/// Values are kept as one line of base64. GNOME Keyring without a password is
/// a plain text file, and it reads the `\n` inside our JSON back as a real
/// line break: the next time it saves, the whole file is unreadable, with
/// every other app's secrets in it.
struct Keyring;

/// In front of an encoded value. One without it is from an older version.
const ENCODED: &str = "b64:";

fn encoded(value: &[u8]) -> Vec<u8> {
    format!("{ENCODED}{}", BASE64.encode(value)).into_bytes()
}

/// The value inside an entry, or nothing when it is from an older version.
fn decoded(kept: &[u8]) -> Option<Vec<u8>> {
    BASE64.decode(kept.strip_prefix(ENCODED.as_bytes())?).ok()
}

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
        let kept = keyring::Entry::new(SERVICE, &name).ok()?.get_secret().ok()?;
        if let Some(value) = decoded(&kept) {
            return Some(value);
        }
        // From an older version: kept again, encoded.
        self.set(name, kept.clone());
        Some(kept)
    }
    fn set(&self, name: String, value: Vec<u8>) {
        if let Err(e) = keyring::Entry::new(SERVICE, &name).and_then(|entry| entry.set_secret(&encoded(&value))) {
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

/// Web view zoom: cancels the desktop's text-scaling factor so CSS pixels match
/// screen pixels at scale 1.0, while applying the person's interface scale
/// (default 1.25, stepped with Ctrl+ / Ctrl- / Ctrl+0 and remembered in the
/// app's config folder).
struct Zoom {
    dir: PathBuf,
    system_scale: f64,
    level: Mutex<f64>,
}

const SCALE_STEPS: [f64; 5] = [1.0, 1.1, 1.25, 1.4, 1.6];
const SCALE_DEFAULT: f64 = 1.25;

/// The system text-scaling factor WebKitGTK multiplies the entire web view by
/// on Linux (for example 1.3636 on a 1.36 text-scale desktop). Returns 1.0
/// when unset or on other platforms.
#[cfg(target_os = "linux")]
fn system_text_scale() -> f64 {
    std::process::Command::new("gsettings")
        .args(["get", "org.gnome.desktop.interface", "text-scaling-factor"])
        .output()
        .ok()
        .and_then(|o| o.status.success().then_some(o.stdout))
        .and_then(|b| String::from_utf8(b).ok())
        .and_then(|s| s.trim().parse::<f64>().ok())
        .filter(|&f| f.is_finite() && (0.5..=4.0).contains(&f))
        .unwrap_or(1.0)
}

#[cfg(not(target_os = "linux"))]
fn system_text_scale() -> f64 {
    1.0
}

fn snap_scale(level: f64) -> f64 {
    if !level.is_finite() {
        return SCALE_DEFAULT;
    }
    SCALE_STEPS
        .into_iter()
        .min_by(|a, b| (a - level).abs().total_cmp(&(b - level).abs()))
        .unwrap_or(SCALE_DEFAULT)
}

impl Zoom {
    fn load(dir: PathBuf) -> Self {
        Self::with_system_scale(dir, system_text_scale())
    }

    fn with_system_scale(dir: PathBuf, system_scale: f64) -> Self {
        let saved = std::fs::read_to_string(dir.join("scale"))
            .ok()
            .and_then(|s| s.trim().parse::<f64>().ok())
            .map(snap_scale)
            .unwrap_or(SCALE_DEFAULT);
        Self {
            dir,
            system_scale: if system_scale.is_finite() && system_scale > 0.0 { system_scale } else { 1.0 },
            level: Mutex::new(saved),
        }
    }

    fn level(&self) -> f64 {
        *self.level.lock().unwrap()
    }

    fn effective(&self) -> f64 {
        self.level() / self.system_scale
    }

    fn set(&self, level: f64) -> f64 {
        let snapped = snap_scale(level);
        *self.level.lock().unwrap() = snapped;
        let _ = std::fs::create_dir_all(&self.dir);
        let _ = std::fs::write(self.dir.join("scale"), format!("{snapped:.2}\n"));
        snapped
    }

    fn apply(&self, window: &tauri::WebviewWindow) {
        let _ = window.set_zoom(self.effective());
    }
}

#[tauri::command]
fn zoom_get(zoom: tauri::State<'_, Zoom>) -> f64 {
    zoom.level()
}

#[tauri::command]
fn zoom_set(app: tauri::AppHandle, zoom: tauri::State<'_, Zoom>, level: f64) -> f64 {
    let saved = zoom.set(level);
    for window in app.webview_windows().values() {
        zoom.apply(window);
    }
    saved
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
    let config = machine::config_dir();
    let machine = machine::Engine::new(config.clone(), dir.clone(), Box::new(sprite.clone()));
    machine.watch();
    // Work on this machine: looked at when its page is open, and summed up for the box now and then.
    let work = work::Work::new(dir.clone());
    work.clone().keep_sending(sprite.clone());

    tauri::Builder::default()
        .plugin(capture::plugin())
        .plugin(tauri_plugin_notification::init())
        .manage(App {
            sprite,
            kept,
            alone: Arc::new(Alone {
                secrets,
                dir: dir.clone(),
                renewed: Mutex::new(None),
            }),
        })
        .manage(Zoom::load(config))
        .manage(work)
        .manage(notes::Open::default())
        .manage(voice::Voice::default())
        .manage(dashboard::Pages::default())
        .register_uri_scheme_protocol(dashboard::PAGE_SCHEME, |ctx, request| {
            ctx.app_handle().state::<dashboard::Pages>().answer(request.uri().path())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Focused(true)) {
                // Coming to the window is the person at this desktop.
                sprite_core::held::touched();
                if let Some(wv) = window.app_handle().get_webview_window(window.label()) {
                    window.app_handle().state::<Zoom>().apply(&wv);
                }
            }
            notes::on_window_event(window, event);
        })
        .manage(machine)
        .invoke_handler(tauri::generate_handler![
            pairing::start,
            pairing::look,
            pairing::claim,
            pairing::join,
            pairing::unlock,
            pairing::forget,
            chat::conversations,
            chat::conversation_archive,
            chat::conversation_delete,
            chat::card_to_conversation,
            chat::new_thread,
            chat::chat,
            chat::say,
            chat::stop,
            chat::wait,
            chat::answer_wait,
            chat::open_link,
            notices::touched,
            voice::call_start,
            voice::call_mute,
            voice::call_interrupt,
            voice::call_end,
            dashboard::dashboard,
            dashboard::todo_done,
            dashboard::reply_run,
            dashboard::view_page,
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
            settings::set_voice,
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
            work::work_repos,
            work::work_usage,
            work::work_machine,
            work::work_set_folders,
            work::work_set_note,
            work::work_send_note,
            work::work_open,
            mind::mind,
            mind::mind_answer,
            mind::mind_leave,
            mind::done,
            mind::done_undo,
            mind::tasks,
            mind::goals,
            mind::goal,
            mind::goal_set,
            mind::goal_stop,
            capture::capture_save,
            capture::capture_close,
            zoom_get,
            zoom_set
        ])
        .setup(move |app| {
            if let Some(main) = app.get_webview_window("main") {
                app.state::<Zoom>().apply(&main);
            }
            notices::setup(app.handle(), &app.state::<App>().sprite);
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

#[cfg(test)]
mod zoom_tests {
    use super::*;

    #[test]
    fn zoom_cancels_system_scale_and_remembers_level() {
        let dir = tempfile::tempdir().unwrap();
        let z = Zoom::with_system_scale(dir.path().to_path_buf(), 1.3636);
        assert_eq!(z.level(), SCALE_DEFAULT);
        assert!((z.effective() - (SCALE_DEFAULT / 1.3636)).abs() < 1e-6);

        assert_eq!(z.set(1.4), 1.4);
        assert_eq!(z.set(9.0), 1.6);
        assert_eq!(z.set(0.1), 1.0);
        assert_eq!(z.set(1.12), 1.1);

        let reloaded = Zoom::with_system_scale(dir.path().to_path_buf(), 1.3636);
        assert_eq!(reloaded.level(), 1.1);
        assert!((reloaded.effective() - (1.1 / 1.3636)).abs() < 1e-6);
    }
}

#[cfg(test)]
mod keyring_tests {
    use super::*;

    #[test]
    fn kept_values_are_one_plain_line_and_come_back_whole() {
        for value in [br#"{"cert":"AAA\nBBB"}"#.as_slice(), b"two\nlines", &[0xff, b'\n', b'\\', 0], b""] {
            let kept = encoded(value);
            assert!(kept.iter().all(|b| b.is_ascii_graphic() && *b != b'\\'));
            assert_eq!(decoded(&kept).as_deref(), Some(value));
        }
        assert_eq!(decoded(br#"{"cert":"AAA"}"#), None);
    }

    /// Writes to the keyring of the session it runs in, so only by hand, in
    /// a session of its own: `dbus-run-session` with another home folder.
    #[test]
    #[ignore]
    fn an_entry_from_an_older_version_is_read_and_encoded() {
        let entry = keyring::Entry::new(SERVICE, "older").unwrap();
        let old = br#"{"cert":"AAA"}"#;
        entry.set_secret(old).unwrap();
        assert_eq!(Keyring.get("older".into()).as_deref(), Some(old.as_slice()));
        assert_eq!(entry.get_secret().unwrap(), encoded(old));
        assert_eq!(Keyring.get("older".into()).as_deref(), Some(old.as_slice()));
        // What a keyring without a password does not give back as it was.
        let escaped = br#"{"cert":"AAA\nBBB"}"#;
        Keyring.set("older".into(), escaped.to_vec());
        assert_eq!(Keyring.get("older".into()).as_deref(), Some(escaped.as_slice()));
        Keyring.remove("older".into());
        assert!(Keyring.get("older".into()).is_none());
    }
}
