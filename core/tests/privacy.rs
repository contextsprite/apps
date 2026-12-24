//! Query trial (step 3) through the real app core against a real box:
//! reading and setting a source's privacy mode, answering the box's
//! question in chat ("Just show me" and "Send them", plus a duplicate
//! answer on a closed question), and marking a box-filled card as wrong.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use sprite_core::{ProblemAbout, ProblemKind, SecretStore, Sprite};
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

fn free_addr() -> SocketAddr {
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    format!("127.0.0.1:{port}").parse().unwrap()
}

/// Read one HTTP/1.1 request (headers + Content-Length body) from a TCP stream.
fn read_http_request(stream: &mut std::net::TcpStream) -> Option<(String, String)> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let header_end = loop {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos + 4;
        }
    };
    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let content_len: usize = head
        .lines()
        .find_map(|line| {
            let (k, v) = line.split_once(':')?;
            k.eq_ignore_ascii_case("content-length").then(|| v.trim().parse().ok()).flatten()
        })
        .unwrap_or(0);
    while buf.len() < header_end + content_len {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    let body = String::from_utf8_lossy(&buf[header_end..header_end + content_len]).to_string();
    Some((head, body))
}

/// Stand-in model server: validates the model key and drives `query` / `show`.
fn start_mock_model(sent: Arc<Mutex<Vec<String>>>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let Some((head, body)) = read_http_request(&mut stream) else {
                continue;
            };
            let first = head.lines().next().unwrap_or("");
            let resp = if first.starts_with("GET /v1/models/") {
                json!({ "id": "a-model" })
            } else {
                sent.lock().unwrap().push(body.clone());
                let parsed: Value = serde_json::from_str(&body).unwrap_or_default();
                let messages = parsed["messages"].as_array().cloned().unwrap_or_default();
                let said = messages
                    .iter()
                    .rev()
                    .find(|m| m["role"] == "user" && m["content"].is_string())
                    .and_then(|m| m["content"].as_str())
                    .unwrap_or("");
                let has_tool_result = messages.last().and_then(|m| m["content"][0]["content"].as_str()).is_some();
                if !has_tool_result && said.contains("read payments") {
                    json!({
                        "stop_reason": "tool_use",
                        "content": [{
                            "type": "tool_use",
                            "id": "use_1",
                            "name": "query",
                            "input": { "sql": "SELECT title FROM \"email\"" }
                        }]
                    })
                } else if !has_tool_result && said.contains("show payments") {
                    json!({
                        "stop_reason": "tool_use",
                        "content": [{
                            "type": "tool_use",
                            "id": "use_1",
                            "name": "show",
                            "input": {
                                "title": "Payments",
                                "rows": "SELECT title FROM \"email\""
                            }
                        }]
                    })
                } else {
                    json!({
                        "stop_reason": "end_turn",
                        "content": [{ "type": "text", "text": "Done." }]
                    })
                }
            };
            let json_body = resp.to_string();
            let _ = write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                json_body.len(),
                json_body
            );
        }
    });
    url
}

#[test]
fn privacy_mode_chat_question_and_wrong_card() {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let sent: Arc<Mutex<Vec<String>>> = Default::default();
    let model_url = start_mock_model(sent.clone());
    // SAFETY: this integration test runs in its own process with a single test.
    unsafe { std::env::set_var("SPRITE_MODEL_URL", &model_url) };

    let dir = tempfile::tempdir().unwrap();
    let addr = free_addr();
    let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
    let config = sprited::Config {
        advertised: addr.to_string(),
        ..sprited::Config::new(dir.path().join("box"), addr)
    };
    let hub = sprited::hub::Hub::open(&config, None).unwrap();
    let tls = rt
        .block_on(axum_server::tls_rustls::RustlsConfig::from_pem(
            hub.cert_pem.clone().into_bytes(),
            hub.key_pem.clone().into_bytes(),
        ))
        .unwrap();
    let router = sprited::api::router(hub.clone());
    let server = rt.spawn(async move {
        axum_server::bind_rustls(addr, tls).serve(router.into_make_service()).await.unwrap();
    });
    rt.block_on(wait_until_up(addr));

    let secrets = Arc::new(MemorySecrets::default());
    let phone = Sprite::open(dir.path().join("phone").to_string_lossy().into_owned(), secrets).unwrap();
    let link = std::fs::read_to_string(dir.path().join("box/claim.txt"))
        .unwrap()
        .lines()
        .nth(1)
        .unwrap()
        .to_string();
    phone.claim_with_link(link, None, "Noor".into(), "iPhone".into()).unwrap();
    phone.set_model_key("a-key".into()).unwrap();

    // Seed one source and one payment row directly in the box's store.
    let paired: Value = serde_json::from_slice(&std::fs::read(dir.path().join("phone/paired.json")).unwrap()).unwrap();
    let person_id = paired["person_id"].as_str().unwrap().to_string();
    let store = hub.store(&person_id).unwrap();
    store.table_define("email", "Messages", &[], "test").unwrap();
    store.source_add("src-1", "mail", "Checking", "{}", "").unwrap();
    store
        .item_put(
            "src-1",
            "",
            "email",
            "p1",
            1790000000,
            "Northwind Energy",
            "",
            r#"{"from":"billing@example.com"}"#,
        )
        .unwrap();

    // 1. Read and set a source's privacy mode.
    let list = phone.sources().unwrap();
    assert_eq!(list.len(), 1);
    assert!(!list[0].privacy);
    assert!(!phone.source("src-1".into()).unwrap().privacy);

    let updated = phone.set_source_privacy("src-1".into(), true).unwrap();
    assert!(updated.privacy);
    assert!(phone.source("src-1".into()).unwrap().privacy);

    let off = phone.set_source_privacy("src-1".into(), false).unwrap();
    assert!(!off.privacy);
    assert!(phone.set_source_privacy("src-1".into(), true).unwrap().privacy);

    // 2a. Chat privacy question -> "Just show me" (send = false).
    phone.say("".into(), "read payments".into(), Vec::new()).unwrap();
    let (seq, q) = wait_for_question(&phone, &sent);
    assert!(q.text.contains("Checking"), "{}", q.text);
    assert!(!sent.lock().unwrap().join("\n").contains("Northwind Energy"));

    assert!(phone.chat_privacy(seq, q.id.clone(), false).unwrap());
    // A second answer to the closed question returns false (HTTP 409) instead of failing.
    assert!(!phone.chat_privacy(seq, q.id, false).unwrap());

    let reply = wait_for_answer(&phone, seq);
    assert_eq!(reply.cards.len(), 1);
    assert!(reply.cards[0].from_box);
    assert!(format!("{:?}", reply.cards[0]).contains("Northwind Energy"));
    assert!(!sent.lock().unwrap().join("\n").contains("Northwind Energy"));

    // 2b. Chat privacy question -> "Send them" (send = true).
    sent.lock().unwrap().clear();
    phone.say("".into(), "read payments".into(), Vec::new()).unwrap();
    let (seq2, q2) = wait_for_question(&phone, &sent);
    assert!(phone.chat_privacy(seq2, q2.id, true).unwrap());
    let reply2 = wait_for_answer(&phone, seq2);
    assert!(reply2.cards.is_empty());
    assert!(sent.lock().unwrap().join("\n").contains("Northwind Energy"));

    // 3. A card filled by `show` is marked `from_box`, and can be marked as wrong.
    sent.lock().unwrap().clear();
    phone.say("".into(), "show payments".into(), Vec::new()).unwrap();
    let show_seq = phone.chat("".into(), 0).unwrap().messages.last().unwrap().seq;
    let shown = wait_for_answer(&phone, show_seq);
    assert_eq!(shown.cards.len(), 1);
    assert!(shown.cards[0].from_box);
    assert_eq!(shown.cards[0].title, "Payments");
    assert!(!sent.lock().unwrap().join("\n").contains("Northwind Energy"));

    let report = phone
        .mark_card_wrong("".into(), show_seq, shown.cards[0].title.clone())
        .unwrap();
    assert_eq!(report.place, "card");
    assert_eq!(report.kind, ProblemKind::WrongAnswer);
    assert_eq!(
        report.about,
        ProblemAbout::Answer {
            thread: "".into(),
            seq: show_seq,
        }
    );
    assert_eq!(report.said, "Payments");
    let listed = phone.problems(10).unwrap();
    assert!(listed.iter().any(|r| r.id == report.id));

    server.abort();
    rt.shutdown_timeout(Duration::from_secs(2));
}

fn wait_for_question(phone: &Sprite, sent: &Arc<Mutex<Vec<String>>>) -> (u64, sprite_core::PrivacyQuestionRow) {
    for _ in 0..200 {
        let page = phone.chat("".into(), 0).unwrap();
        if let Some(m) = page.messages.last() {
            if let Some(q) = m.privacy.clone() {
                return (m.seq, q);
            }
            if !m.mine && !m.thinking {
                panic!("answer finished without privacy question: {m:?}\nsent: {:?}", sent.lock().unwrap());
            }
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("timed out waiting for privacy question; sent: {:?}", sent.lock().unwrap());
}

fn wait_for_answer(phone: &Sprite, seq: u64) -> sprite_core::ChatRow {
    for _ in 0..200 {
        let page = phone.chat("".into(), 0).unwrap();
        if let Some(m) = page.messages.into_iter().find(|m| m.seq == seq)
            && !m.thinking
        {
            return m;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("timed out waiting for answer seq {seq}");
}
