//! The testbox example stops when sent SIGTERM or SIGINT: a script that
//! starts it, reads its "address" and "code" lines, and then kills it does
//! not hang.

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Find the testbox example binary by walking up from this test binary
/// until a directory with `examples/testbox` is found.
fn find_example() -> PathBuf {
    let mut dir = std::env::current_exe().unwrap();
    loop {
        dir = dir.parent().unwrap().to_path_buf();
        let candidate = dir.join("examples").join("testbox");
        if candidate.exists() {
            return candidate;
        }
    }
}

/// Send a signal to a process by pid, using the `kill` command.
fn send_signal(pid: u32, signal: &str) {
    let status = Command::new("kill")
        .arg(signal)
        .arg(pid.to_string())
        .status()
        .expect("run kill");
    assert!(status.success(), "kill {signal} {pid} failed");
}

/// Start the example, wait for its "address" and "code" lines, and return
/// the child process.
fn start_testbox() -> std::process::Child {
    let example = find_example();
    let mut child = Command::new(&example)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("start the testbox example");

    let stdout = child.stdout.take().unwrap();
    let mut reader = BufReader::new(stdout);
    let mut saw_address = false;
    let mut saw_code = false;
    let deadline = Instant::now() + Duration::from_secs(30);
    while Instant::now() < deadline && !(saw_address && saw_code) {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) => break,
            Ok(_) => {
                if line.starts_with("address ") {
                    saw_address = true;
                }
                if line.starts_with("code ") {
                    saw_code = true;
                }
            }
            Err(_) => break,
        }
    }
    assert!(
        saw_address && saw_code,
        "testbox did not print its address and code lines"
    );
    child
}

/// Wait up to two seconds for the child to exit; fail if it is still alive.
fn assert_exits_within_two_seconds(mut child: std::process::Child, signal: &str) {
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        match child.try_wait().unwrap() {
            Some(status) => {
                assert!(status.success(), "testbox exited with {status}");
                return;
            }
            None => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    panic!("testbox still alive two seconds after {signal}");
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    }
}

#[test]
fn testbox_exits_on_sigterm() {
    let child = start_testbox();
    send_signal(child.id(), "-TERM");
    assert_exits_within_two_seconds(child, "SIGTERM");
}

#[test]
fn testbox_exits_on_sigint() {
    let child = start_testbox();
    send_signal(child.id(), "-INT");
    assert_exits_within_two_seconds(child, "SIGINT");
}
