//! One app at a time. The first start listens on a socket in the person's
//! runtime folder; a later start says what it was asked for there and exits.

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Note,
    Task,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Note => "note",
            Kind::Task => "task",
        }
    }
    pub fn named(name: &str) -> Option<Kind> {
        match name {
            "note" => Some(Kind::Note),
            "task" => Some(Kind::Task),
            _ => None,
        }
    }
}

/// What a start of the binary asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ask {
    /// No arguments: the app's own window.
    Show,
    Capture(Kind),
}

impl Ask {
    /// From the arguments after the binary's name.
    pub fn parse(args: &[String]) -> Result<Ask, String> {
        let usage = || "usage: sprite-desktop [capture note|task]".to_string();
        match args {
            [] => Ok(Ask::Show),
            [word, kind] if word == "capture" => Kind::named(kind).map(Ask::Capture).ok_or_else(usage),
            _ => Err(usage()),
        }
    }

    fn line(self) -> String {
        match self {
            Ask::Show => "show".into(),
            Ask::Capture(kind) => format!("capture {}", kind.name()),
        }
    }

    fn read(line: &str) -> Option<Ask> {
        let words: Vec<String> = line.split_whitespace().map(String::from).collect();
        match words.as_slice() {
            [word] if word == "show" => Some(Ask::Show),
            rest => Ask::parse(rest).ok().filter(|ask| *ask != Ask::Show),
        }
    }
}

/// Where the socket is: `$SPRITE_DESKTOP_SOCKET`, else in a folder of this
/// app's own under `$XDG_RUNTIME_DIR`, else under `~/.cache`.
pub fn socket_path() -> PathBuf {
    if let Some(path) = std::env::var_os("SPRITE_DESKTOP_SOCKET") {
        return PathBuf::from(path);
    }
    let base = std::env::var_os("XDG_RUNTIME_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_else(|| ".".into())).join(".cache"));
    base.join("sprite-desktop").join("capture.sock")
}

/// How a start turned out.
pub enum Start {
    /// No app was running: this one is the app, and listens.
    First(Listener),
    /// A running app took the request.
    Handed,
}

#[cfg(unix)]
pub struct Listener(std::os::unix::net::UnixListener);
#[cfg(not(unix))]
pub struct Listener;

/// Hand `ask` to the app listening at `path`, or become that app.
#[cfg(unix)]
pub fn start(path: &Path, ask: Ask) -> std::io::Result<Start> {
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::{UnixListener, UnixStream};

    if let Ok(mut running) = UnixStream::connect(path) {
        running.set_read_timeout(Some(Duration::from_secs(5)))?;
        writeln!(running, "{}", ask.line())?;
        let mut answer = String::new();
        BufReader::new(running).read_line(&mut answer)?;
        return match answer.trim() {
            "ok" => Ok(Start::Handed),
            other => Err(std::io::Error::other(format!("the running app answered `{other}`"))),
        };
    }
    // Nothing answers: a socket left by an app that is gone is in the way.
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
        // Only the person may reach the socket, from before it exists.
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    let _ = std::fs::remove_file(path);
    let listener = UnixListener::bind(path)?;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    Ok(Start::First(Listener(listener)))
}

/// Without sockets of this kind every start is its own app.
#[cfg(not(unix))]
pub fn start(_path: &Path, _ask: Ask) -> std::io::Result<Start> {
    Ok(Start::First(Listener))
}

impl Listener {
    /// Take the requests of later starts, one at a time, for as long as the app runs.
    #[cfg(unix)]
    pub fn serve(self, on: impl Fn(Ask) + Send + 'static) {
        std::thread::spawn(move || {
            for stream in self.0.incoming() {
                let Ok(mut stream) = stream else { continue };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut line = String::new();
                let read = stream.try_clone().map(BufReader::new).and_then(|mut r| r.read_line(&mut line));
                match read.ok().and_then(|_| Ask::read(&line)) {
                    Some(ask) => {
                        on(ask);
                        let _ = writeln!(stream, "ok");
                    }
                    None => {
                        let _ = writeln!(stream, "not understood");
                    }
                }
            }
        });
    }
    #[cfg(not(unix))]
    pub fn serve(self, _on: impl Fn(Ask) + Send + 'static) {}
}
