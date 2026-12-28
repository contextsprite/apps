//! Copies of the box in the person's own cloud storage, and a new box
//! filled from one.

use std::time::Duration;

use sprite_proto::backup::{BackupInfo, BackupSet, BackupStarted, RestoreRequest, RestoreResponse, recovery_key};
use sprite_proto::{ClaimLink, DeviceKey, Info, Status, sha256_hex};

use crate::client::{self, Client};
use crate::{Result, Sprite, SpriteError, client_of};

/// Fetching a copy, opening it and reading it through takes a while.
const RESTORE_SECS: u64 = 3600;
/// How often in a row the box may not answer at all before the phone gives
/// up on it: some five minutes.
const RESTORE_MISSES: u32 = 60;

#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct BackupRow {
    pub on: bool,
    pub bucket: String,
    /// One is being made now.
    pub running: bool,
    /// When the last one was made, and its size in bytes; 0 for never.
    pub last_ok: u64,
    pub last_size: u64,
    /// When one was last fetched back and opened, whole.
    pub checked: u64,
    pub copies: u32,
    /// Why the last try failed; empty when it did not.
    pub error: String,
}

fn row(b: BackupInfo) -> BackupRow {
    BackupRow {
        on: b.on,
        bucket: b.bucket,
        running: b.running,
        last_ok: b.last_ok,
        last_size: b.last_size,
        checked: b.checked,
        copies: b.copies,
        error: b.error,
    }
}

#[uniffi::export]
impl Sprite {
    /// How backups stand. A box from before them has none: an error then,
    /// and for a person who did not set the box up.
    pub fn backup(&self) -> Result<BackupRow> {
        let inner = self.lock();
        Ok(row(client_of(&inner)?.get("/v1/backup")?))
    }

    /// Switch backups on with a key for one Backblaze B2 bucket. Returns the
    /// recovery code, which nothing keeps: the person must, now.
    pub fn start_backup(&self, key_id: String, key: String) -> Result<String> {
        let inner = self.lock();
        let started: BackupStarted = client_of(&inner)?.put_slow("/v1/backup", &BackupSet { key_id, key }, 60)?;
        Ok(started.recovery_code)
    }

    pub fn backup_now(&self) -> Result<BackupRow> {
        let inner = self.lock();
        Ok(row(client_of(&inner)?.post("/v1/backup", &serde_json::json!({}))?))
    }

    /// Stop making backups. Those that were made stay in the bucket.
    pub fn stop_backup(&self) -> Result<BackupRow> {
        let inner = self.lock();
        Ok(row(client_of(&inner)?.delete("/v1/backup")?))
    }

    /// Whether a claim link says where the box is, or the person must.
    pub fn link_has_address(&self, link: String) -> Result<bool> {
        let link = ClaimLink::parse(&link).map_err(|_| SpriteError::invalid("That isn't a Sprite claim code"))?;
        Ok(!link.addr.trim().is_empty())
    }

    /// Fill a new box from the newest backup the recovery code opens, and
    /// pair with it. Only with the box's link, which proves which box it
    /// is: the code that opens everything must not go to another. Returns
    /// when the backup was made.
    pub fn restore_with_link(
        &self,
        link: String,
        addr: Option<String>,
        recovery_code: String,
        key_id: String,
        key: String,
        device_name: String,
    ) -> Result<u64> {
        let link = ClaimLink::parse(&link).map_err(|_| SpriteError::invalid("That isn't a Sprite claim code"))?;
        let addr = addr.filter(|a| !a.trim().is_empty()).unwrap_or_else(|| link.addr.clone());
        let addr = addr.trim();
        if addr.is_empty() {
            return Err(SpriteError::invalid(
                "Type the address of the computer Sprite runs on, such as 192.168.1.20:8443",
            ));
        }
        if recovery_key(&recovery_code).is_none() {
            return Err(SpriteError::invalid("That isn't a whole recovery code. It has seven groups of four"));
        }
        let mut inner = self.lock();
        if inner.paired.as_ref().is_some_and(|p| !p.waiting) {
            return Err(SpriteError::invalid("This phone is already paired with a Sprite"));
        }
        let (info, _) = new_box(addr, &link)?;
        let device = DeviceKey::generate();
        let again = || DeviceKey::from_secret(&device.secret()).expect("32 bytes");
        let req = RestoreRequest {
            code: link.code.clone(),
            recovery_code,
            from: BackupSet { key_id, key },
            device_name: device_name.trim().to_string(),
            device_key: device.public_b64(),
            confirms: true,
            have: false,
        };
        let new = Client::pinned(addr, &info.cert_pem, String::new(), again())?;
        // The box goes on by itself. A phone that was locked or lost its
        // network meanwhile asks the same again, and gets the same answer.
        let mut misses = 0;
        let done: RestoreResponse = loop {
            let asked = std::time::Instant::now();
            match new.post_unsigned_slow("/v1/restore", &req, RESTORE_SECS) {
                Err(SpriteError::Offline { .. }) if misses < RESTORE_MISSES => {
                    misses = if asked.elapsed() > Duration::from_secs(30) { 0 } else { misses + 1 };
                    std::thread::sleep(Duration::from_secs(3));
                }
                other => break other?,
            }
        };
        // From here on the box is the one that was lost, certificate and all.
        let der = client::pem_to_der(&done.cert_pem).ok_or_else(|| SpriteError::Refused {
            reason: "The backup holds no box key this app can read".into(),
        })?;
        let device_id = done.claim.device_id.clone();
        self.now_paired(&mut inner, addr, done.cert_pem.clone(), sha256_hex(&der), &device, done.claim)?;
        // Only now may the box start again. One from before it waited for
        // this has done so already, and does not answer.
        let have = RestoreRequest { have: true, ..req };
        for _ in 0..5 {
            match new.post_unsigned_slow::<RestoreResponse>("/v1/restore", &have, 10) {
                Err(SpriteError::Offline { .. }) => std::thread::sleep(Duration::from_secs(1)),
                _ => break,
            }
        }
        // It starts again. Without waiting, the first thing the person saw
        // would be that it cannot be reached.
        let back = Client::pinned(addr, &done.cert_pem, device_id, again())?;
        for _ in 0..60 {
            std::thread::sleep(Duration::from_millis(500));
            if !matches!(back.get::<Status>("/v1/status"), Err(SpriteError::Offline { .. })) {
                break;
            }
        }
        Ok(done.made_at)
    }
}

/// The unclaimed box a link came from, and the hash of its certificate.
fn new_box(addr: &str, link: &ClaimLink) -> Result<(Info, String)> {
    let (info, seen) = client::fetch_info(addr)?;
    if !link.fingerprint.eq_ignore_ascii_case(&seen) {
        return Err(SpriteError::Refused {
            reason: "The computer at that address is not the Sprite this code came from".into(),
        });
    }
    if info.claimed {
        return Err(SpriteError::Refused {
            reason: "This Sprite is already claimed".into(),
        });
    }
    Ok((info, seen))
}
