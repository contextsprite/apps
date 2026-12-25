//! A box on this machine that can be stopped and started again, and a second
//! writer on it, for trying the desktop's Notes by hand.
//!
//!     cargo run -p sprite-core --example note_trial -- <folder>
//!
//! It claims the box as "Sam" from a device of its own (the second writer),
//! prints the address and a join code for the desktop, then reads one
//! command a line. The note meant is the one changed last.
//!
//!     show                         the note's blocks
//!     ins <block> <offset> <text>  type into a block (offset -1: at its end)
//!     add <text>                   a new block at the end
//!     new <text>                   a new note
//!     code                         a join code for one more device
//!     stop | start                 the box goes away as in a power cut | comes back and is unlocked

use std::collections::BTreeMap;
use std::io::BufRead;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use sprite_core::{SecretStore, Sprite};
use sprite_testkit::wait_until_up;

#[derive(Default)]
struct MemorySecrets(Mutex<BTreeMap<String, Vec<u8>>>);

impl SecretStore for MemorySecrets {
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

struct Running {
    rt: tokio::runtime::Runtime,
    task: tokio::task::JoinHandle<()>,
}

fn start(data: &std::path::Path, addr: SocketAddr) -> Running {
    let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
    let config = sprited::Config {
        advertised: addr.to_string(),
        ..sprited::Config::new(data, addr)
    };
    let task = rt.spawn(async move { sprited::run(config).await.unwrap() });
    rt.block_on(wait_until_up(addr));
    Running { rt, task }
}

fn stop(running: Running) {
    running.task.abort();
    let _ = running.rt.block_on(running.task);
    running.rt.shutdown_timeout(std::time::Duration::from_secs(2));
}

type AnyResult<T> = Result<T, Box<dyn std::error::Error>>;

fn command(writer: &Arc<Sprite>, line: &str) -> AnyResult<()> {
    let (word, rest) = line.split_once(' ').unwrap_or((line, ""));
    if word == "new" {
        writer.create_note(rest.to_string())?;
        writer.sync()?;
        println!("made a note");
        return Ok(());
    }
    writer.sync()?;
    let Some(row) = writer.notes().into_iter().next() else {
        println!("no notes yet");
        return Ok(());
    };
    let note = writer.clone().open_note(row.id)?;
    match word {
        "ins" => {
            let mut parts = rest.splitn(3, ' ');
            let index: usize = parts.next().unwrap_or("0").parse()?;
            let offset: i64 = parts.next().unwrap_or("-1").parse()?;
            let text = parts.next().unwrap_or("");
            let block = note.blocks().into_iter().nth(index).ok_or("no such block")?;
            let offset = if offset < 0 {
                block.text.encode_utf16().count() as u32
            } else {
                offset as u32
            };
            note.insert_text(block.id, offset, text.to_string())?;
        }
        "add" => {
            note.add_block(None, "paragraph".into(), rest.to_string())?;
        }
        _ => {}
    }
    note.sync()?;
    for (i, b) in note.blocks().iter().enumerate() {
        println!("  {i} {} {:?}", b.kind, b.text);
    }
    Ok(())
}

fn main() -> AnyResult<()> {
    let folder = std::path::PathBuf::from(std::env::args().nth(1).ok_or("give a folder")?);
    let data = folder.join("box");
    std::fs::create_dir_all(&data)?;
    let port = std::net::TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse()?;
    let mut running = Some(start(&data, addr));

    let writer = Sprite::open(folder.join("writer").to_string_lossy().into_owned(), Arc::new(MemorySecrets::default()))?;
    let claim = std::fs::read_to_string(data.join("claim.txt"))?;
    writer.claim_with_link(
        claim.lines().nth(1).ok_or("no claim link")?.to_string(),
        None,
        "Sam".into(),
        "Second writer".into(),
    )?;
    println!("address {addr}");
    println!("code {}", writer.add_device()?.code);

    for line in std::io::stdin().lock().lines() {
        let line = line?;
        let line = line.trim();
        println!("> {line}");
        let done = match line {
            "" => Ok(()),
            "stop" => {
                if let Some(running) = running.take() {
                    stop(running);
                }
                println!("the box is stopped");
                Ok(())
            }
            "start" => {
                if running.is_none() {
                    running = Some(start(&data, addr));
                }
                writer.unlock().map(|()| println!("the box is back and unlocked")).map_err(Into::into)
            }
            "code" => writer.add_device().map(|made| println!("code {}", made.code)).map_err(Into::into),
            line => command(&writer, line),
        };
        if let Err(e) = done {
            println!("failed: {e}");
        }
    }
    Ok(())
}
