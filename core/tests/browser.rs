//! The public core methods talk to a real TLS box while another task uses
//! the model seam. The phone never gets a route that can enqueue commands.
use sprite_core::{SecretStore, Sprite};
use sprite_proto::*;
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
    time::Duration,
};
#[derive(Default)]
struct Secrets(Mutex<BTreeMap<String, Vec<u8>>>);
impl SecretStore for Secrets {
    fn get(&self, key: String) -> Option<Vec<u8>> {
        self.0.lock().unwrap().get(&key).cloned()
    }
    fn set(&self, key: String, value: Vec<u8>) {
        self.0.lock().unwrap().insert(key, value);
    }
    fn remove(&self, key: String) {
        self.0.lock().unwrap().remove(&key);
    }
}
/// An address nothing listens on yet.
fn free_addr() -> std::net::SocketAddr {
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    format!("127.0.0.1:{port}").parse().unwrap()
}

#[test]
fn browser_round_trip_through_the_core() {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let dir = tempfile::tempdir().unwrap();
    let addr = free_addr();
    let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
    let hub = sprited::hub::Hub::open(&sprited::Config::new(dir.path().join("box"), addr), None).unwrap();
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
    rt.block_on(sprite_testkit::wait_until_up(addr));
    let secrets = Arc::new(Secrets::default());
    let phone = Sprite::open(dir.path().join("phone").to_str().unwrap().into(), secrets.clone()).unwrap();
    let link = std::fs::read_to_string(dir.path().join("box/claim.txt"))
        .unwrap()
        .lines()
        .nth(1)
        .unwrap()
        .to_string();
    phone.claim_with_link(link, Some(addr.to_string()), "Person".into(), "Phone".into()).unwrap();
    assert_eq!(phone.set_browser_sites(vec!["example.com".into()]).unwrap(), vec!["example.com"]);
    assert!(!phone.browser_profile().unwrap().is_empty());
    let poll_phone = phone.clone();
    let poll = std::thread::spawn(move || poll_phone.browser_next(5).unwrap().unwrap());
    std::thread::sleep(Duration::from_millis(150));
    // The core remains usable while its browser request is waiting.
    assert_eq!(phone.browser_sites().unwrap(), vec!["example.com"]);
    let paired: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.path().join("phone/paired.json")).unwrap()).unwrap();
    let person = paired["person_id"].as_str().unwrap().to_string();
    let h = hub.clone();
    let store = hub.store(&person).unwrap();
    let job = rt.spawn(async move {
        sprited::browser::step(
            &h,
            &person,
            &store,
            BrowserStep {
                id: "step".into(),
                session: "session".into(),
                executor: "in_app".into(),
                device: String::new(),
                model: "test-model".into(),
                why: "Read the page".into(),
                confirm: false,
                action: BrowserOp::Read,
            },
        )
        .await
    });
    let row = poll.join().unwrap();
    let d: BrowserDelivery = serde_json::from_str(&row.command).unwrap();
    let mut result = BrowserSeen::failed(&d, "", "", BrowserExecution::Executed);
    result.ok = true;
    result.outline = "h1 Page".into();
    phone.browser_done(serde_json::to_string(&result).unwrap()).unwrap();
    assert_eq!(rt.block_on(job).unwrap().unwrap(), result);
    let history = phone.browser_steps("session".into(), 10).unwrap();
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].state, "done");
    phone.browser_session("session".into(), "ended".into()).unwrap();
    assert!(phone.browser_shot("step".into()).is_err());
    server.abort();
    rt.shutdown_timeout(Duration::from_secs(2));
}
