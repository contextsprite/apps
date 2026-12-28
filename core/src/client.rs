//! The connection to the box: HTTPS that trusts only the box's own
//! certificate, with every request signed by this device's key.

use std::net::{SocketAddr, ToSocketAddrs};
use std::time::Duration;

use serde::Serialize;
use serde::de::DeserializeOwned;
use sprite_proto::{DeviceKey, H_DEVICE, H_SIG, H_TIME, Info, TLS_NAME, sha256_hex, unb64};

use crate::{Result, SpriteError};

#[derive(Clone)]
pub struct Client {
    http: reqwest::blocking::Client,
    base: String,
    device_id: String,
    key: std::sync::Arc<DeviceKey>,
}

fn provider() {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
}

fn offline(e: impl std::fmt::Display) -> SpriteError {
    SpriteError::Offline { reason: e.to_string() }
}

fn resolve(addr: &str) -> Result<SocketAddr> {
    let with_port = if addr.contains(':') {
        addr.to_string()
    } else {
        format!("{addr}:{}", sprite_proto::DEFAULT_PORT)
    };
    with_port.to_socket_addrs().ok().and_then(|mut a| a.next()).ok_or_else(|| SpriteError::Invalid {
        reason: format!("{addr} is not an address such as 192.168.1.20:8443"),
    })
}

pub fn pem_to_der(pem: &str) -> Option<Vec<u8>> {
    let body: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
    unb64(&body).ok()
}

/// Ask whatever is at `addr` who it is, without trusting it yet. Returns its
/// answer and the SHA-256 of the certificate it sent, which the caller
/// compares with the claim link or shows to the person.
pub fn fetch_info(addr: &str) -> Result<(Info, String)> {
    provider();
    let sock = resolve(addr)?;
    let http = reqwest::blocking::Client::builder()
        .danger_accept_invalid_certs(true)
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(offline)?;
    let info: Info = http.get(format!("https://{sock}/v1/info")).send().map_err(offline)?.json().map_err(offline)?;
    let der = pem_to_der(&info.cert_pem).ok_or_else(|| SpriteError::Refused {
        reason: "That address did not answer like a Sprite".into(),
    })?;
    // Prove the answer came over a connection that really uses this
    // certificate: connect again trusting only it.
    let fingerprint = sha256_hex(&der);
    let pinned = pinned_http(sock, &info.cert_pem)?;
    let again: Info = pinned
        .get(format!("https://{TLS_NAME}:{}/v1/info", sock.port()))
        .send()
        .map_err(|_| SpriteError::Refused {
            reason: "That address did not prove it holds its own box key".into(),
        })?
        .json()
        .map_err(offline)?;
    if again.box_id != info.box_id {
        return Err(SpriteError::Refused {
            reason: "That address gave two different answers".into(),
        });
    }
    Ok((info, fingerprint))
}

fn pinned_http(sock: SocketAddr, cert_pem: &str) -> Result<reqwest::blocking::Client> {
    let cert = reqwest::Certificate::from_pem(cert_pem.as_bytes()).map_err(|_| SpriteError::Storage {
        reason: "the box's certificate is damaged".into(),
    })?;
    reqwest::blocking::Client::builder()
        .tls_certs_only([cert])
        .resolve(TLS_NAME, sock)
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(offline)
}

impl Client {
    pub fn pinned(addr: &str, cert_pem: &str, device_id: String, key: DeviceKey) -> Result<Self> {
        provider();
        let sock = resolve(addr)?;
        Ok(Client {
            http: pinned_http(sock, cert_pem)?,
            base: format!("https://{TLS_NAME}:{}", sock.port()),
            device_id,
            key: std::sync::Arc::new(key),
        })
    }

    fn send<T: DeserializeOwned>(&self, method: &str, path: &str, body: Vec<u8>, signed: bool, timeout: Option<u64>) -> Result<T> {
        let mut req = self.http.request(method.parse().expect("a method"), format!("{}{path}", self.base));
        if signed {
            let time = crate::now();
            req = req
                .header(H_DEVICE, &self.device_id)
                .header(H_TIME, time.to_string())
                .header(H_SIG, self.key.sign(method, path, time, &body));
        }
        if let Some(secs) = timeout {
            req = req.timeout(Duration::from_secs(secs));
        }
        let resp = req.header("content-type", "application/json").body(body).send().map_err(offline)?;
        let status = resp.status().as_u16();
        let text = resp.text().map_err(offline)?;
        match status {
            200 => serde_json::from_str(&text).map_err(|e| SpriteError::Refused {
                reason: format!("Sprite sent an answer this app can't read: {e}"),
            }),
            423 => Err(SpriteError::Locked),
            _ => {
                let reason = serde_json::from_str::<serde_json::Value>(&text)
                    .ok()
                    .and_then(|v| v["error"].as_str().map(str::to_string))
                    .unwrap_or_else(|| format!("Sprite answered {status}"));
                Err(SpriteError::Refused { reason })
            }
        }
    }

    /// A signed `GET` whose answer the caller reads itself: the status and
    /// the body, whatever they are.
    pub fn get_raw(&self, path: &str) -> Result<(u16, String)> {
        let time = crate::now();
        let resp = self
            .http
            .get(format!("{}{path}", self.base))
            .header(H_DEVICE, &self.device_id)
            .header(H_TIME, time.to_string())
            .header(H_SIG, self.key.sign("GET", path, time, &[]))
            .send()
            .map_err(offline)?;
        let status = resp.status().as_u16();
        Ok((status, resp.text().map_err(offline)?))
    }

    pub fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T> {
        self.send("GET", path, Vec::new(), true, None)
    }

    /// A request the box may hold open, such as waiting on the change feed.
    pub fn get_slow<T: DeserializeOwned>(&self, path: &str, timeout_secs: u64) -> Result<T> {
        self.send("GET", path, Vec::new(), true, Some(timeout_secs))
    }

    pub fn post<T: DeserializeOwned>(&self, path: &str, body: &impl Serialize) -> Result<T> {
        self.send("POST", path, serde_json::to_vec(body).unwrap_or_default(), true, None)
    }

    /// A request the box may take a while over, such as fetching a release.
    pub fn post_slow<T: DeserializeOwned>(&self, path: &str, body: &impl Serialize, timeout_secs: u64) -> Result<T> {
        self.send("POST", path, serde_json::to_vec(body).unwrap_or_default(), true, Some(timeout_secs))
    }

    pub fn post_unsigned_slow<T: DeserializeOwned>(&self, path: &str, body: &impl Serialize, timeout_secs: u64) -> Result<T> {
        self.send("POST", path, serde_json::to_vec(body).unwrap_or_default(), false, Some(timeout_secs))
    }

    pub fn put_slow<T: DeserializeOwned>(&self, path: &str, body: &impl Serialize, timeout_secs: u64) -> Result<T> {
        self.send("PUT", path, serde_json::to_vec(body).unwrap_or_default(), true, Some(timeout_secs))
    }

    pub fn put<T: DeserializeOwned>(&self, path: &str, body: &impl Serialize) -> Result<T> {
        self.send("PUT", path, serde_json::to_vec(body).unwrap_or_default(), true, None)
    }

    pub fn delete<T: DeserializeOwned>(&self, path: &str) -> Result<T> {
        self.send("DELETE", path, Vec::new(), true, None)
    }

    pub fn post_unsigned<T: DeserializeOwned>(&self, path: &str, body: &impl Serialize) -> Result<T> {
        self.send("POST", path, serde_json::to_vec(body).unwrap_or_default(), false, None)
    }
}

impl Client {
    /// A `POST` as an assistant: not signed by the device, carrying the
    /// assistant's token. The status and the body come back as they are.
    pub fn post_bearer(&self, path: &str, token: &str, body: &serde_json::Value) -> Result<(u16, String)> {
        let resp = self
            .http
            .post(format!("{}{path}", self.base))
            .bearer_auth(token)
            .header("content-type", "application/json")
            .header("accept", "application/json, text/event-stream")
            .body(serde_json::to_vec(body).unwrap_or_default())
            .send()
            .map_err(offline)?;
        let status = resp.status().as_u16();
        Ok((status, resp.text().map_err(offline)?))
    }
}
