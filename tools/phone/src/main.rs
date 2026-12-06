//! `sprite-phone`: a stand-in phone for the terminal.
//!
//! It drives the same core the iOS and Android apps use, so a slice can be
//! tried end to end on a desk before the app screens exist. Its secrets sit
//! in a file; the real apps use the Keychain and the Keystore.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::{Arc, Mutex};

use sprite_core::{SecretStore, Sprite, SpriteError};

struct FileSecrets {
    path: PathBuf,
    values: Mutex<BTreeMap<String, Vec<u8>>>,
}

impl FileSecrets {
    fn open(path: PathBuf) -> Self {
        let values = std::fs::read(&path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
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

const HELP: &str = "sprite-phone: a stand-in phone for a Sprite box

  claim <link> [--addr host:port] [--name NAME]   claim a new box with the link from its log
  claim-code <host:port> <code> [--name NAME]     claim by typing the address and code
  status                                          locked or ready, and who this phone belongs to
  unlock | lock                                   send the key back after a restart | lock now
  notes                                           list notes on this phone
  new <text>                                      write a quick note
  show <id>                                       print a note with its block ids
  append <id> <text>                              add a paragraph
  type <id> <block> <offset> <text>               insert text at a UTF-16 offset
  tick <id> <block>                               tick a task
  sync                                            exchange changes with the box
  watch                                           wait for changes and print notes that change
  agent <name> [--out file]                       let an agent in; writes its sprite-mcp config
  log                                             which agent read or changed what
  forget                                          unpair this phone

State is kept in $SPRITE_PHONE_DIR (default ~/.local/share/sprite-phone).";

fn flag(args: &mut Vec<String>, name: &str) -> Option<String> {
    let i = args.iter().position(|a| a == name)?;
    if i + 1 >= args.len() {
        return None;
    }
    let value = args.remove(i + 1);
    args.remove(i);
    Some(value)
}

fn print_note(sprite: &Arc<Sprite>, id: &str) -> Result<(), SpriteError> {
    let note = sprite.clone().open_note(id.to_string())?;
    println!("{}  ({})", note.title(), id);
    println!("written by: {}", note.writers().join(", "));
    for b in note.blocks() {
        let mark = match (b.kind.as_str(), b.checked) {
            ("task", true) => "[x] ".to_string(),
            ("task", false) => "[ ] ".to_string(),
            ("heading", _) => format!("{} ", "#".repeat(b.level.max(1) as usize)),
            ("list_item", _) => "- ".to_string(),
            ("quote", _) => "> ".to_string(),
            _ => String::new(),
        };
        println!("  {}  {mark}{}", b.id, b.text);
    }
    Ok(())
}

fn run(mut args: Vec<String>) -> Result<(), SpriteError> {
    let dir = std::env::var("SPRITE_PHONE_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| ".".into()))
                .join(".local/share/sprite-phone")
        });
    std::fs::create_dir_all(&dir).map_err(|e| SpriteError::Storage {
        reason: e.to_string(),
    })?;
    let sprite = Sprite::open(
        dir.to_string_lossy().into_owned(),
        Arc::new(FileSecrets::open(dir.join("secrets.json"))),
    )?;
    let name = flag(&mut args, "--name")
        .or_else(|| std::env::var("USER").ok())
        .unwrap_or_else(|| "Me".into());
    let addr = flag(&mut args, "--addr");
    let out = flag(&mut args, "--out");
    let arg = |i: usize| {
        args.get(i).cloned().ok_or_else(|| SpriteError::Invalid {
            reason: format!("missing argument\n\n{HELP}"),
        })
    };

    match args.first().map(String::as_str).unwrap_or("help") {
        "claim" => {
            let preview = sprite.read_claim_link(arg(1)?)?;
            println!("Box key {} (compare with the box's log)", preview.box_key);
            sprite.claim_with_link(arg(1)?, addr, name, "sprite-phone".into())?;
            println!("Claimed. This phone is paired and its person is the admin.");
        }
        "claim-code" => {
            println!(
                "Box key {} (compare with the box's log)",
                sprite.box_key_at(arg(1)?)?
            );
            sprite.claim_with_code(arg(1)?, arg(2)?, name, "sprite-phone".into())?;
            println!("Claimed. This phone is paired and its person is the admin.");
        }
        "status" => {
            let s = sprite.status()?;
            println!(
                "{:?}  box {}  sprited {}  {} ({})",
                s.state,
                s.box_id,
                s.version,
                if s.person_name.is_empty() {
                    "-"
                } else {
                    &s.person_name
                },
                s.role
            );
        }
        "unlock" => {
            sprite.unlock()?;
            println!("Unlocked.");
        }
        "lock" => {
            sprite.lock_now()?;
            println!("Locked.");
        }
        "notes" => {
            for n in sprite.notes() {
                println!(
                    "{}  {:9}  {}{}",
                    n.id,
                    n.kind,
                    n.title,
                    if n.unsynced { "  (not synced yet)" } else { "" }
                );
            }
        }
        "new" => {
            let id = sprite.create_note(args[1..].join(" "))?;
            match sprite.sync() {
                Ok(_) => println!("{id}  saved and synced"),
                Err(SpriteError::Offline { .. } | SpriteError::Locked) => {
                    println!("{id}  saved on this phone; it will sync when the box answers")
                }
                Err(e) => return Err(e),
            }
        }
        "show" => print_note(&sprite, &arg(1)?)?,
        "append" => {
            let note = sprite.clone().open_note(arg(1)?)?;
            note.add_block(None, "paragraph".into(), args[2..].join(" "))?;
            note.sync()?;
            print_note(&sprite, &arg(1)?)?;
        }
        "type" => {
            let note = sprite.clone().open_note(arg(1)?)?;
            let offset = arg(3)?.parse().map_err(|_| SpriteError::Invalid {
                reason: "the offset is a number".into(),
            })?;
            note.insert_text(arg(2)?, offset, args[4..].join(" "))?;
            note.sync()?;
            print_note(&sprite, &arg(1)?)?;
        }
        "tick" => {
            let note = sprite.clone().open_note(arg(1)?)?;
            note.set_checked(arg(2)?, true)?;
            note.sync()?;
            print_note(&sprite, &arg(1)?)?;
        }
        "sync" => {
            let changed = sprite.sync()?;
            println!("{} note(s) changed on this phone", changed.len());
            for id in changed {
                print_note(&sprite, &id)?;
            }
        }
        "watch" => {
            sprite.sync()?;
            println!("Watching for changes. Ctrl-C to stop.");
            loop {
                for id in sprite.wait_for_changes(50)? {
                    println!();
                    print_note(&sprite, &id)?;
                }
            }
        }
        "agent" => {
            let setup = sprite.add_agent(arg(1)?)?;
            let path = out
                .map(PathBuf::from)
                .unwrap_or_else(|| dir.join(format!("agent-{}.json", arg(1).unwrap_or_default())));
            std::fs::write(&path, &setup.config_json).map_err(|e| SpriteError::Storage {
                reason: e.to_string(),
            })?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
            }
            println!(
                "Agent added. Its config (with its token) is in {}",
                path.display()
            );
            println!(
                "For Claude Code:  claude mcp add sprite -- sprite-mcp {}",
                path.display()
            );
        }
        "log" => {
            for e in sprite.access_log(50)? {
                println!(
                    "{}  {:8} {:7} {}  {}",
                    e.at,
                    e.agent,
                    e.tool,
                    if e.ok { "ok    " } else { "refused" },
                    e.detail
                );
            }
        }
        "forget" => {
            sprite.forget()?;
            println!("This phone has forgotten its Sprite.");
        }
        _ => println!("{HELP}"),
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
