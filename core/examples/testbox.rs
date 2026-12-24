//! A box on this machine to try an app against, as the tests start one.
//!
//!     cargo run -p sprite-core --example testbox -- [workflow.json ...]
//!
//! It claims the box as "Sam", adds the workflows named, and prints the
//! address and a join code for one more device. It runs until stopped and
//! its data goes with it.

use std::net::SocketAddr;

use serde_json::{Value, json};
use sprite_proto::ClaimLink;
use sprite_testkit::{Phone, wait_until_up};

fn main() {
    let data = tempfile::tempdir().unwrap();
    let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    let config = sprited::Config {
        advertised: addr.to_string(),
        ..sprited::Config::new(data.path(), addr)
    };
    rt.spawn(async move { sprited::run(config).await.unwrap() });
    rt.block_on(async {
        wait_until_up(addr).await;
        let text = std::fs::read_to_string(data.path().join("claim.txt")).unwrap();
        let link = ClaimLink::parse(text.lines().nth(1).unwrap()).unwrap();
        let phone = Phone::claim(addr, &link, "Sam").await;
        for file in std::env::args().skip(1) {
            let flow: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
            let (status, said) = phone.send("POST", "/v1/workflows", Some(flow)).await;
            if status != 200 {
                eprintln!("{file}: {status} {said}");
            }
        }
        let made: Value = phone.post("/v1/devices/join", json!({})).await;
        println!("address {addr}");
        println!("code {}", made["code"].as_str().unwrap_or_default());
        std::future::pending::<()>().await;
    });
}
