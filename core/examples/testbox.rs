//! A box on this machine to try an app against, as the tests start one.
//!
//!     cargo run -p sprite-core --example testbox -- [workflow.json ...]
//!
//! It claims the box as "Sam", adds the workflows named, and prints the
//! address and a join code for one more device. It runs until stopped and
//! its data goes with it.
//!
//! From a script: build it, start the binary itself in the background (not
//! `cargo run`, so the signal reaches the box), and read its stdout until
//! the "address" and "code" lines appear. They are printed once, in that
//! order, when the box is ready. To stop it send SIGTERM or SIGINT: it
//! stops accepting connections, removes its temporary folder (the only
//! thing it makes) and exits with status 0 within a second, open
//! connections or not. A second signal exits at once.
//!
//!     cargo build --workspace --locked --example testbox
//!     target/debug/examples/testbox > box.out &
//!     BOX_PID=$!
//!     until grep -q '^code ' box.out; do sleep 0.1; done
//!     # ... use the box at the address in box.out ...
//!     kill $BOX_PID; wait $BOX_PID

use std::net::SocketAddr;
use std::time::Duration;

use serde_json::{Value, json};
use sprite_proto::ClaimLink;
use sprite_testkit::{Phone, wait_until_up};
use tokio::signal::unix::{SignalKind, signal};

/// How long the box may take to wind down after the first signal. sprited
/// gives open connections five seconds; a script should not wait that long.
const WIND_DOWN: Duration = Duration::from_millis(500);

fn main() {
    let data = tempfile::tempdir().unwrap();
    let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
    // Listen for the signals before anything else, so one that arrives at
    // any moment, even right after the "code" line, is kept and acted on.
    let (mut term, mut int) = {
        let _in = rt.enter();
        (signal(SignalKind::terminate()).unwrap(), signal(SignalKind::interrupt()).unwrap())
    };
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    let config = sprited::Config {
        advertised: addr.to_string(),
        ..sprited::Config::new(data.path(), addr)
    };
    let server = rt.spawn(async move { sprited::run(config).await.unwrap() });
    // Getting ready is a task of its own, so the signals are heard while it
    // runs. Its file reads are on blocking threads: one that never returns
    // (a workflow that is a FIFO with no writer) holds nothing up, since
    // neither `shutdown_timeout` nor `exit` waits for it.
    let claim = data.path().join("claim.txt");
    let mut setup = rt.spawn(async move {
        wait_until_up(addr).await;
        let text = read(claim.display().to_string()).await.unwrap();
        let link = ClaimLink::parse(text.lines().nth(1).unwrap()).unwrap();
        let phone = Phone::claim(addr, &link, "Sam").await;
        for file in std::env::args().skip(1).collect::<Vec<_>>() {
            let flow: Value = serde_json::from_str(&read(file.clone()).await.unwrap()).unwrap();
            let (status, said) = phone.send("POST", "/v1/workflows", Some(flow)).await;
            if status != 200 {
                eprintln!("{file}: {status} {said}");
            }
        }
        let made: Value = phone.post("/v1/devices/join", json!({})).await;
        println!("address {addr}");
        println!("code {}", made["code"].as_str().unwrap_or_default());
    });
    let hurried = rt.block_on(async {
        let mut ready = false;
        loop {
            // Signals first: when one stops sprited underneath the setup,
            // the setup failing is the signal's doing, not an error.
            tokio::select! {
                biased;
                _ = term.recv() => break,
                _ = int.recv() => break,
                done = &mut setup, if !ready => match done {
                    Ok(()) => ready = true,
                    // The box could not be made ready and nobody asked it
                    // to stop: the panic is already on stderr.
                    Err(_) => std::process::exit(1),
                },
            }
        }
        setup.abort();
        // sprited has its own listener for the same signals: it stops
        // accepting and `run` returns once open connections are done. Give
        // that a moment; a second signal ends the wait.
        tokio::select! {
            _ = term.recv() => true,
            _ = int.recv() => true,
            _ = tokio::time::timeout(WIND_DOWN, server) => false,
        }
    });
    // Stop whatever is still running so nothing writes while the data goes,
    // then leave. `exit` does not wait for threads, so nothing can hold it.
    if !hurried {
        rt.shutdown_timeout(Duration::from_millis(200));
    }
    let _ = data.close();
    std::process::exit(0);
}

/// Read a file without holding up a runtime thread.
async fn read(path: String) -> std::io::Result<String> {
    tokio::task::spawn_blocking(move || std::fs::read_to_string(path)).await.unwrap()
}
