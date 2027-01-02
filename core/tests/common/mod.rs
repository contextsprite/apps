//! What the tests of several devices share: a store of secrets with a part
//! that syncs, and a real box on this machine.
#![allow(dead_code)]

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use sprite_core::SecretStore;
use sprite_testkit::wait_until_up;

/// A device's own secrets, and the keychain that syncs between the
/// person's Apple devices: names starting with `synced.` go there.
pub struct Secrets {
    own: Mutex<BTreeMap<String, Vec<u8>>>,
    synced: Arc<Mutex<BTreeMap<String, Vec<u8>>>>,
}

impl Secrets {
    pub fn new(synced: &Arc<Mutex<BTreeMap<String, Vec<u8>>>>) -> Arc<Self> {
        Arc::new(Secrets {
            own: Mutex::default(),
            synced: synced.clone(),
        })
    }
    fn map<T>(&self, name: &str, f: impl FnOnce(&mut BTreeMap<String, Vec<u8>>) -> T) -> T {
        if name.starts_with("synced.") {
            f(&mut self.synced.lock().unwrap())
        } else {
            f(&mut self.own.lock().unwrap())
        }
    }
}

impl SecretStore for Secrets {
    fn get(&self, name: String) -> Option<Vec<u8>> {
        self.map(&name, |m| m.get(&name).cloned())
    }
    fn set(&self, name: String, value: Vec<u8>) {
        self.map(&name, |m| m.insert(name.clone(), value));
    }
    fn remove(&self, name: String) {
        self.map(&name, |m| m.remove(&name));
    }
}

pub struct TestBox {
    pub rt: tokio::runtime::Runtime,
    pub addr: SocketAddr,
    data: std::path::PathBuf,
}

impl TestBox {
    pub fn start(data: &std::path::Path) -> Self {
        Self::start_with(data, |_| {})
    }

    /// A box with something about it set otherwise than usual.
    pub fn start_with(data: &std::path::Path, change: impl FnOnce(&mut sprited::Config)) -> Self {
        let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
        let mut config = sprited::Config {
            advertised: addr.to_string(),
            ..sprited::Config::new(data, addr)
        };
        change(&mut config);
        rt.spawn(async move { sprited::run(config).await.unwrap() });
        rt.block_on(wait_until_up(addr));
        TestBox {
            rt,
            addr,
            data: data.to_path_buf(),
        }
    }

    pub fn link(&self) -> String {
        std::fs::read_to_string(self.data.join("claim.txt"))
            .unwrap()
            .lines()
            .nth(1)
            .unwrap()
            .to_string()
    }
}
