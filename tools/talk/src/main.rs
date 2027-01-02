//! Talk with a Sprite box from a browser, for trying voice before the
//! apps have it. This is a device of the box like a phone: it is paired
//! once, and then serves one page. The page hands over what its
//! microphone hears and plays the voice; the call itself is the core's.
//!
//! It listens on this machine only. To use it from a phone, put it behind
//! something that adds HTTPS, which a browser wants before it opens a
//! microphone. The page's address holds a word made new at each start:
//! without it nothing answers.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use sprite_core::call::{CallEvent, CallListener};
use sprite_core::{SecretStore, Sprite};
use tungstenite::Message;

const PAGE: &str = include_str!("page.html");
const MIC: &str = include_str!("mic.js");

const HELP: &str = "sprite-talk: talk with a Sprite box from a browser

  sprite-talk --dir DIR [--link CLAIM_LINK] [--listen 127.0.0.1:8470]

  --dir     where this device keeps its pairing
  --link    the claim link of a new box, the first time
  --voice   mistral or openai: which voice service the box's calls go through
  With MISTRAL_API_KEY set and no model key on the box, the box is given
  that key and Mistral's quick model.";

struct FileSecrets {
    path: PathBuf,
    values: Mutex<BTreeMap<String, Vec<u8>>>,
}

impl FileSecrets {
    fn open(path: PathBuf) -> Self {
        let values = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        FileSecrets {
            path,
            values: Mutex::new(values),
        }
    }

    fn save(&self, values: &BTreeMap<String, Vec<u8>>) {
        let _ = std::fs::write(&self.path, serde_json::to_vec(values).unwrap_or_default());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&self.path, std::fs::Permissions::from_mode(0o600));
        }
    }
}

impl SecretStore for FileSecrets {
    fn get(&self, name: String) -> Option<Vec<u8>> {
        self.values.lock().unwrap().get(&name).cloned()
    }
    fn set(&self, name: String, value: Vec<u8>) {
        let mut values = self.values.lock().unwrap();
        values.insert(name, value);
        self.save(&values);
    }
    fn remove(&self, name: String) {
        let mut values = self.values.lock().unwrap();
        values.remove(&name);
        self.save(&values);
    }
}

/// What the page is told of a call.
fn told(event: &CallEvent) -> Value {
    match event {
        CallEvent::Ready { provider, model } => json!({ "kind": "ready", "provider": provider, "model": model }),
        CallEvent::Listening => json!({ "kind": "listening" }),
        CallEvent::Thinking => json!({ "kind": "thinking" }),
        CallEvent::Speaking { after_ms } => json!({ "kind": "speaking", "after_ms": after_ms }),
        CallEvent::Heard { text, last } => json!({ "kind": "heard", "text": text, "last": last }),
        CallEvent::Said { text } => json!({ "kind": "said", "text": text }),
        CallEvent::Cut => json!({ "kind": "cut" }),
        CallEvent::Shape { shape } => json!({ "kind": "shape", "like": shape.like }),
        CallEvent::Lower { on } => json!({ "kind": "lower", "on": on }),
        CallEvent::Failed { why } => json!({ "kind": "failed", "why": why }),
        CallEvent::Ended => json!({ "kind": "ended" }),
    }
}

enum Out {
    Sound(Vec<u8>),
    Told(Value),
}

struct ToPage(Mutex<Sender<Out>>);

impl CallListener for ToPage {
    fn event(&self, event: CallEvent) {
        // What is said both ways is also written here, for whoever runs this.
        match &event {
            CallEvent::Heard { text, last: true } => eprintln!("you: {text}"),
            CallEvent::Said { text } => eprintln!("sprite: {text}"),
            CallEvent::Speaking { after_ms: Some(ms) } => eprintln!("(first sound after {ms} ms)"),
            CallEvent::Failed { why } => eprintln!("failed: {why}"),
            CallEvent::Cut => eprintln!("(cut off)"),
            CallEvent::Ended => eprintln!("(the call ended)"),
            _ => {}
        }
        let _ = self.0.lock().unwrap().send(Out::Told(told(&event)));
    }
    fn sound(&self, pcm: Vec<u8>) {
        let _ = self.0.lock().unwrap().send(Out::Sound(pcm));
    }
}

/// One page's call: sound and words go both ways until either side ends it.
fn bridge(stream: TcpStream, sprite: Arc<Sprite>) {
    let Ok(mut page) = tungstenite::accept(stream) else {
        return;
    };
    let (tx, rx) = channel();
    let call = match sprite.call(String::new(), Arc::new(ToPage(Mutex::new(tx)))) {
        Ok(call) => call,
        Err(why) => {
            let _ = page.send(Message::text(json!({ "kind": "failed", "why": why.to_string() }).to_string()));
            let _ = page.send(Message::text(json!({ "kind": "ended" }).to_string()));
            let _ = page.close(None);
            return;
        }
    };
    let _ = page.get_ref().set_read_timeout(Some(Duration::from_millis(10)));
    'call: loop {
        while let Ok(out) = rx.try_recv() {
            let (message, over) = match out {
                Out::Sound(pcm) => (Message::binary(pcm), false),
                Out::Told(event) => (Message::text(event.to_string()), event["kind"] == "ended"),
            };
            if page.send(message).is_err() || over {
                break 'call;
            }
        }
        match page.read() {
            Ok(Message::Binary(pcm)) => call.sound(pcm.to_vec()),
            Ok(Message::Text(text)) => {
                let said: Value = serde_json::from_str(&text).unwrap_or_default();
                match said["type"].as_str() {
                    Some("mute") => call.mute(said["on"].as_bool().unwrap_or(false)),
                    Some("interrupt") => call.interrupt(),
                    Some("end") => call.end(),
                    _ => {}
                }
            }
            Ok(Message::Close(_)) | Err(tungstenite::Error::ConnectionClosed | tungstenite::Error::AlreadyClosed) => break,
            Ok(_) => {}
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
            Err(_) => break,
        }
    }
    call.end();
    let _ = page.close(None);
}

fn answer(mut stream: TcpStream, status: &str, kind: &str, body: &str) {
    // What was asked has been looked at only; take it off the line before answering.
    let _ = stream.set_read_timeout(Some(Duration::from_millis(50)));
    let _ = stream.read(&mut [0u8; 8192]);
    let head = format!(
        "HTTP/1.1 {status}\r\ncontent-type: {kind}; charset=utf-8\r\ncontent-length: {}\r\ncache-control: no-store\r\nconnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
}

fn serve(stream: TcpStream, sprite: Arc<Sprite>, word: &str) {
    // Look at the first line without taking it: a call's handshake reads it again.
    let mut seen = [0u8; 2048];
    let mut path = String::new();
    for _ in 0..200 {
        let n = stream.peek(&mut seen).unwrap_or(0);
        let head = String::from_utf8_lossy(&seen[..n]);
        if let Some(line) = head.split("\r\n").next().filter(|_| head.contains("\r\n")) {
            path = line.split(' ').nth(1).unwrap_or("").to_string();
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    let path = path.split('?').next().unwrap_or("");
    match path.strip_prefix(&format!("/{word}")) {
        Some("" | "/") => answer(stream, "200 OK", "text/html", PAGE),
        Some("/mic.js") => answer(stream, "200 OK", "text/javascript", MIC),
        Some("/call") => bridge(stream, sprite),
        _ => answer(stream, "404 Not Found", "text/plain", "Nothing here."),
    }
}

fn run(args: Vec<String>) -> Result<(), String> {
    let flag = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1).cloned());
    let dir = PathBuf::from(flag("--dir").ok_or(HELP)?);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let secrets = Arc::new(FileSecrets::open(dir.join("secrets.json")));
    let sprite = Sprite::open(dir.to_string_lossy().into_owned(), secrets).map_err(|e| e.to_string())?;
    if !sprite.is_paired() {
        let link = flag("--link").ok_or("This device is not paired yet: give the box's claim link with --link.")?;
        sprite.claim_with_link(link, None, "Me".into(), "Talk page".into()).map_err(|e| e.to_string())?;
    }
    // A box that restarted is locked until one of its devices opens it.
    let _ = sprite.unlock();
    if let Ok(key) = std::env::var("MISTRAL_API_KEY") {
        if !sprite.model().map_err(|e| e.to_string())?.set {
            sprite.choose_model("mistral-5-flash".into()).map_err(|e| e.to_string())?;
            sprite.set_model_key(key).map_err(|e| e.to_string())?;
        }
    }
    // Which voice the calls go through: --voice openai needs OPENAI_API_KEY.
    match flag("--voice").as_deref() {
        Some("openai") => {
            let key = std::env::var("OPENAI_API_KEY").map_err(|_| "--voice openai needs OPENAI_API_KEY.")?;
            sprite.set_voice(Some("openai".into()), Some(key)).map_err(|e| e.to_string())?;
        }
        Some("mistral") => {
            sprite.set_voice(Some("mistral".into()), None).map_err(|e| e.to_string())?;
        }
        Some(other) => return Err(format!("--voice is mistral or openai, not {other}.")),
        None => {}
    }
    let mut word = [0u8; 8];
    std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut word))
        .map_err(|e| e.to_string())?;
    let word: String = word.iter().map(|b| format!("{b:02x}")).collect();
    let listen = flag("--listen").unwrap_or_else(|| "127.0.0.1:8470".into());
    let listener = TcpListener::bind(&listen).map_err(|e| format!("{listen}: {e}"))?;
    println!("The page is at /{word}/ on {listen}");
    for stream in listener.incoming().flatten() {
        let (sprite, word) = (sprite.clone(), word.clone());
        std::thread::spawn(move || serve(stream, sprite, &word));
    }
    Ok(())
}

fn main() -> ExitCode {
    match run(std::env::args().skip(1).collect()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::from(1)
        }
    }
}
