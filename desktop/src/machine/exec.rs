//! Running one allowed command: the program with its arguments as they
//! are, never through a shell, with a time limit and a cap on what is kept
//! of its output.

use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

use super::def::OUTPUT_MOST;

/// Run `argv` and give what it wrote (both streams, the start of it).
/// `Err` when it could not start, ran out of time or ended with a failure.
pub fn run(argv: &[String], timeout: Duration) -> Result<String, String> {
    let (program, args) = argv.split_first().ok_or("there is no command")?;
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("`{program}` could not be started: {e}"))?;

    // Both streams are read to their end so the command never stalls on a
    // full pipe; only the first part is kept.
    let kept = Arc::new(Mutex::new(Vec::new()));
    let (done, ended) = mpsc::channel();
    let streams: [Option<Box<dyn Read + Send>>; 2] = [child.stdout.take().map(|s| Box::new(s) as _), child.stderr.take().map(|s| Box::new(s) as _)];
    for mut stream in streams.into_iter().flatten() {
        let (kept, done) = (kept.clone(), done.clone());
        std::thread::spawn(move || {
            let mut part = [0u8; 4096];
            while let Ok(n) = stream.read(&mut part) {
                if n == 0 {
                    break;
                }
                let mut kept = kept.lock().unwrap();
                let room = OUTPUT_MOST.saturating_sub(kept.len());
                kept.extend_from_slice(&part[..n.min(room)]);
            }
            let _ = done.send(());
        });
    }

    let until = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };
    // Something the command started may still hold the streams open: that is not waited for long.
    for _ in 0..2 {
        let _ = ended.recv_timeout(Duration::from_secs(1));
    }
    let output = String::from_utf8_lossy(&kept.lock().unwrap()).trim_end().to_string();
    let with = |said: String| if output.is_empty() { said } else { format!("{said}\n{output}") };
    match status {
        Some(status) if status.success() => Ok(output),
        Some(status) => Err(with(match status.code() {
            Some(code) => format!("`{program}` ended with {code}."),
            None => format!("`{program}` was stopped."),
        })),
        None => Err(with(format!("`{program}` took longer than {} seconds and was stopped.", timeout.as_secs()))),
    }
}
