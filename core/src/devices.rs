//! One person's Sprite on several devices: this device joins a box that is
//! already claimed, with a code made on a device that is in or through the
//! person key in the synced keychain; and the list of devices, with adding
//! one and taking one off.

use serde::{Deserialize, Serialize};
use sprite_proto::{
    AskFirst, DeviceInfo, DeviceKey, DeviceKeys, DeviceRename, EnrolRequest, EnrolResponse, JoinCode, JoinLink, PersonKey, STATE_WAITING, Status, b64,
    enrol_message, join_code_plain, join_proof, join_proof_is, short_fingerprint, unb64,
};

use crate::client::{self, Client};
use crate::local::{self, Paired};
use crate::{ClaimPreview, Result, SECRET_BOX, SECRET_DATA, SECRET_DEVICE, SECRET_HOUSEHOLD, Sprite, SpriteError, client_of, connect, now};

/// The one secret that is meant to travel: the platform's store keeps a
/// name starting with `synced.` in the keychain that syncs between the
/// person's devices (iCloud Keychain), and everything else on this device
/// only. A store with nothing that syncs keeps it like the rest.
pub const SECRET_PERSON: &str = "synced.person";

/// What the synced keychain carries: where the box is, how to know it, whom
/// to join as, and the person key. It opens no data.
#[derive(Serialize, Deserialize)]
struct Carried {
    box_id: String,
    addr: String,
    fingerprint: String,
    person_id: String,
    /// The secret half of the person key, base64.
    person_key: String,
}

/// A code for one more device, to show as text and as a QR code.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct JoinCodeRow {
    pub code: String,
    /// `sprite://join?...`, for the QR code.
    pub link: String,
    /// When it stops working; seconds since 1970, UTC.
    pub expires_at: u64,
}

/// One of the person's devices.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DeviceRow {
    pub id: String,
    pub name: String,
    /// When it was added; seconds since 1970, UTC.
    pub added_at: u64,
    /// When it last asked the box something; 0 for never.
    pub last_used: u64,
    pub in_use: bool,
    /// This is the device in hand.
    pub this: bool,
    /// How it came in: `claim`, `code` or `icloud`.
    pub how: String,
    /// It can open the box by itself after a restart.
    pub leased: bool,
    /// It asked to join through the keychain and is not in yet: it waits
    /// for `allow_device` or `refuse_device` from a device that is.
    pub waiting: bool,
}

/// Where a device that joined through the keychain stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum JoinWait {
    /// It is in and holds its keys.
    Joined,
    /// The person asked to be asked first: one of their other devices has
    /// to allow this one. Ask again in a few seconds.
    Waiting,
    /// It is in, but the box is locked: the keys follow once another
    /// device has opened it, as `status` fetches them.
    Locked,
    /// It was refused on another device, or nobody answered in time. This
    /// device has forgotten the box and may ask again.
    TurnedAway,
}

/// A Sprite found in the synced keychain, to show before joining it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CarriedSprite {
    pub addr: String,
    /// The start of the box key.
    pub box_key: String,
}

fn refused(reason: &str) -> SpriteError {
    SpriteError::Refused { reason: reason.into() }
}

#[uniffi::export]
impl Sprite {
    // ---- joining ----

    /// Read a join link or scanned QR code without contacting anything.
    pub fn read_join_link(&self, link: String) -> Result<ClaimPreview> {
        let link = JoinLink::parse(&link).map_err(|_| SpriteError::invalid("That isn't a Sprite join code"))?;
        Ok(ClaimPreview {
            box_key: short_fingerprint(&link.fingerprint),
            addr: link.addr,
            code: link.code,
        })
    }

    /// Join a box that is already claimed, with a link scanned from a
    /// device that is in. `addr` is used when the link has none.
    pub fn join_with_link(&self, link: String, addr: Option<String>, device_name: String) -> Result<()> {
        let link = JoinLink::parse(&link).map_err(|_| SpriteError::invalid("That isn't a Sprite join code"))?;
        let addr = addr.filter(|a| !a.trim().is_empty()).unwrap_or_else(|| link.addr.clone());
        if addr.trim().is_empty() {
            return Err(SpriteError::invalid(
                "Type the address of the computer Sprite runs on, such as 192.168.1.20:8443",
            ));
        }
        self.join(addr.trim(), Some(&link.fingerprint), &link.code, &device_name)
    }

    /// Join by typing the box's address and the code a device that is in
    /// shows. Nothing needs comparing by eye: the code proves the box.
    pub fn join_with_code(&self, addr: String, code: String, device_name: String) -> Result<()> {
        self.join(addr.trim(), None, &code, &device_name)
    }

    /// The Sprite this person's synced keychain carries, when this device
    /// is not paired and there is one.
    pub fn carried_sprite(&self) -> Option<CarriedSprite> {
        if self.is_paired() {
            return None;
        }
        let carried = self.carried()?;
        Some(CarriedSprite {
            box_key: short_fingerprint(&carried.fingerprint),
            addr: carried.addr,
        })
    }

    /// Join the Sprite the synced keychain carries: no code, no scanning.
    /// The person's other devices are told.
    pub fn join_carried(&self, device_name: String) -> Result<()> {
        let carried = self.carried().ok_or_else(|| SpriteError::invalid("No Sprite was found in your keychain"))?;
        let person = unb64(&carried.person_key)
            .ok()
            .and_then(|secret| DeviceKey::from_secret(&secret).ok())
            .ok_or_else(|| SpriteError::storage("the person key in the keychain is damaged"))?;
        let mut inner = self.lock();
        if inner.paired.as_ref().is_some_and(|p| !p.waiting) {
            return Err(SpriteError::invalid("This device is already paired with a Sprite"));
        }
        let (info, seen) = client::fetch_info(&carried.addr)?;
        if !carried.fingerprint.eq_ignore_ascii_case(&seen) || info.box_id != carried.box_id {
            return Err(refused("The computer at that address is not the Sprite in your keychain"));
        }
        let key = self.joining_key(&inner);
        let name = device_name.trim().to_string();
        let time = now();
        let req = EnrolRequest {
            device_key: key.public_b64(),
            device_name: name.clone(),
            person_id: carried.person_id.clone(),
            time,
            signature: person.sign_message(&enrol_message(&carried.box_id, &carried.person_id, &key.public_b64(), &name, time)),
            ..Default::default()
        };
        let pinned = Client::pinned(
            &carried.addr,
            &info.cert_pem,
            String::new(),
            DeviceKey::from_secret(&key.secret()).expect("32 bytes"),
        )?;
        let done: EnrolResponse = pinned.post_unsigned("/v1/enrol", &req)?;
        self.paired_now(&mut inner, &carried.addr, info.cert_pem, seen, key, done)
    }

    /// Whether this device asked to join and waits for one of the person's
    /// other devices to allow it. It stays so across a restart of the app.
    pub fn join_waiting(&self) -> bool {
        self.lock().paired.as_ref().is_some_and(|p| p.waiting)
    }

    /// Ask the box where this device stands after `join_carried`, and move
    /// on by itself: allowed, it takes its keys and is in. Call it every
    /// few seconds while it says `Waiting`. An error is the box out of
    /// reach or an answer that could not be read; the device still waits.
    pub fn join_wait(&self) -> Result<JoinWait> {
        let mut inner = self.lock();
        let waiting = match &inner.paired {
            None => return Err(SpriteError::NotPaired),
            Some(p) => p.waiting,
        };
        if !waiting && self.secrets.get(SECRET_DATA.into()).is_some() {
            return Ok(JoinWait::Joined);
        }
        let (status, body) = client_of(&inner)?.get_raw("/v1/keys")?;
        let said: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        match status {
            200 => {
                let keys: DeviceKeys = serde_json::from_value(said).map_err(|_| refused("The box sent a key this app can't read"))?;
                self.keep_keys(&keys)?;
                self.let_in(&mut inner)?;
                Ok(JoinWait::Joined)
            }
            403 if said["state"] == STATE_WAITING => Ok(JoinWait::Waiting),
            // Allowed while the box is locked: in, and the keys follow.
            423 => {
                self.let_in(&mut inner)?;
                Ok(JoinWait::Locked)
            }
            // The box no longer knows this device: refused, or it waited too long.
            401 if waiting => {
                drop(inner);
                self.forget()?;
                Ok(JoinWait::TurnedAway)
            }
            401 => Err(refused("This device was removed from your Sprite")),
            _ => Err(refused(said["error"].as_str().unwrap_or("Sprite gave an answer this app can't read"))),
        }
    }

    /// Whether this device is in but still waits for the keys: it joined
    /// while the box was locked, and gets them once another device of the
    /// person has opened it. `status` fetches them as soon as it can.
    pub fn needs_keys(&self) -> bool {
        self.is_paired() && self.secrets.get(SECRET_DATA.into()).is_none()
    }

    // ---- the person's devices ----

    pub fn devices(&self) -> Result<Vec<DeviceRow>> {
        let inner = self.lock();
        let all: Vec<DeviceInfo> = client_of(&inner)?.get("/v1/devices")?;
        Ok(all
            .into_iter()
            .map(|d| DeviceRow {
                id: d.device_id,
                name: d.name,
                added_at: d.created_at,
                last_used: d.last_used,
                in_use: d.in_use,
                this: d.this,
                how: d.how,
                leased: d.leased,
                waiting: d.waiting,
            })
            .collect())
    }

    /// A code for one more device: good for ten minutes and for one device.
    /// Asking again replaces it.
    pub fn add_device(&self) -> Result<JoinCodeRow> {
        let inner = self.lock();
        let made: JoinCode = client_of(&inner)?.post("/v1/devices/join", &serde_json::json!({}))?;
        Ok(JoinCodeRow {
            code: made.code,
            link: made.link,
            expires_at: made.expires_at,
        })
    }

    /// Let in a device that waits: it is one of the person's devices from now.
    pub fn allow_device(&self, id: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.post(&format!("/v1/devices/{id}/allow"), &serde_json::json!({}))?;
        Ok(())
    }

    /// Turn away a device that waits. Its key is not let back in.
    pub fn refuse_device(&self, id: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.post(&format!("/v1/devices/{id}/refuse"), &serde_json::json!({}))?;
        Ok(())
    }

    /// Whether a device that joins through the keychain has to be allowed
    /// on one of the person's other devices first.
    pub fn ask_first(&self) -> Result<bool> {
        let inner = self.lock();
        let ask: AskFirst = client_of(&inner)?.get("/v1/person/ask")?;
        Ok(ask.ask_first)
    }

    /// Switch "Ask me on another device first" on or off. Returns what the
    /// box now holds.
    pub fn set_ask_first(&self, on: bool) -> Result<bool> {
        let inner = self.lock();
        let ask: AskFirst = client_of(&inner)?.put("/v1/person/ask", &AskFirst { ask_first: on })?;
        Ok(ask.ask_first)
    }

    pub fn rename_device(&self, id: String, name: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.put(&format!("/v1/devices/{id}"), &DeviceRename { name })?;
        Ok(())
    }

    /// Take another device off. `lost` says it was lost or stolen: joining
    /// through the keychain is switched off as well, because that device
    /// may still carry the person key.
    pub fn remove_device(&self, id: String, lost: bool) -> Result<()> {
        let inner = self.lock();
        let path = if lost {
            format!("/v1/devices/{id}?lost=1")
        } else {
            format!("/v1/devices/{id}")
        };
        let _: serde_json::Value = client_of(&inner)?.delete(&path)?;
        if lost {
            self.secrets.remove(SECRET_PERSON.into());
        }
        Ok(())
    }

    // ---- carried in the synced keychain ----

    /// Whether the person's other devices can join through their keychain.
    pub fn carried_on(&self) -> Result<bool> {
        let inner = self.lock();
        let status: Status = client_of(&inner)?.get("/v1/status")?;
        Ok(status.person_key)
    }

    /// Switch joining through the synced keychain on or off. On: this
    /// device makes the person key, gives the box its public half and puts
    /// the rest in the keychain that syncs. A box that has one already is
    /// left alone when this device does not hold it: the keychain has not
    /// caught up yet, or does not sync. Asking on another device first is
    /// switched on before it, since that is how it starts out, and the key
    /// is not given if that fails; `set_ask_first` switches it off. Off: the box forgets the key, so the copy in the
    /// keychain lets nobody in.
    pub fn carry(&self, on: bool) -> Result<bool> {
        let inner = self.lock();
        let client = client_of(&inner)?;
        if !on {
            let _: serde_json::Value = client.delete("/v1/person/key")?;
            self.secrets.remove(SECRET_PERSON.into());
            return Ok(false);
        }
        let paired = inner.paired.as_ref().ok_or(SpriteError::NotPaired)?;
        let status: Status = client.get("/v1/status")?;
        let mine = self.carried().filter(|c| c.box_id == paired.box_id);
        if status.person_key {
            return Ok(mine.is_some());
        }
        let person = match mine.and_then(|c| unb64(&c.person_key).ok()).and_then(|s| DeviceKey::from_secret(&s).ok()) {
            Some(key) => key,
            None => DeviceKey::generate(),
        };
        // Whoever holds the keychain cannot get in alone unless the person
        // says so, and the box must have said it asks before it is given a
        // key to let devices in with. If this fails nothing has been given,
        // and switching on again starts over.
        let ask: AskFirst = client.put("/v1/person/ask", &AskFirst { ask_first: true })?;
        if !ask.ask_first {
            return Err(refused("Sprite could not switch on asking on another device first. Try again."));
        }
        let _: serde_json::Value = client.put(
            "/v1/person/key",
            &PersonKey {
                public_key: person.public_b64(),
            },
        )?;
        let carried = Carried {
            box_id: paired.box_id.clone(),
            addr: paired.addr.clone(),
            fingerprint: paired.fingerprint.clone(),
            person_id: paired.person_id.clone(),
            person_key: b64(&person.secret()),
        };
        self.secrets.set(SECRET_PERSON.into(), serde_json::to_vec(&carried).unwrap_or_default());
        Ok(true)
    }
}

impl Sprite {
    /// The key to join with: the one this device already asked with while
    /// it waits, so the box knows it for the same device, else a new one.
    fn joining_key(&self, inner: &crate::Inner) -> DeviceKey {
        inner
            .paired
            .as_ref()
            .filter(|p| p.waiting)
            .and_then(|_| self.secrets.get(SECRET_DEVICE.into()))
            .and_then(|secret| DeviceKey::from_secret(&secret).ok())
            .unwrap_or_else(DeviceKey::generate)
    }

    /// This device was allowed: it no longer waits.
    fn let_in(&self, inner: &mut crate::Inner) -> Result<()> {
        let Some(paired) = inner.paired.as_mut().filter(|p| p.waiting) else {
            return Ok(());
        };
        paired.waiting = false;
        local::save_paired(&self.dir, paired)?;
        self.secrets.set(SECRET_BOX.into(), serde_json::to_vec(paired).unwrap_or_default());
        Ok(())
    }

    fn carried(&self) -> Option<Carried> {
        serde_json::from_slice(&self.secrets.get(SECRET_PERSON.into())?).ok()
    }

    fn join(&self, addr: &str, fingerprint: Option<&str>, code: &str, device_name: &str) -> Result<()> {
        if join_code_plain(code).is_none() {
            return Err(SpriteError::invalid("A join code is twelve letters and digits, such as K7QX-2MFD-9PLA"));
        }
        let mut inner = self.lock();
        if inner.paired.as_ref().is_some_and(|p| !p.waiting) {
            return Err(SpriteError::invalid("This device is already paired with a Sprite"));
        }
        let (info, seen) = client::fetch_info(addr)?;
        if let Some(expected) = fingerprint
            && !expected.eq_ignore_ascii_case(&seen)
        {
            return Err(refused("The computer at that address is not the Sprite this code came from"));
        }
        // A device that waits for a yes and now brings a code keeps its
        // key: the box takes the code as the yes.
        let key = self.joining_key(&inner);
        let req = EnrolRequest {
            device_key: key.public_b64(),
            device_name: device_name.trim().to_string(),
            // Made over the certificate this device sees: someone in the
            // middle shows another one, and the box then refuses.
            proof: join_proof(code, "device", &seen, &key.public_b64()),
            ..Default::default()
        };
        let pinned = Client::pinned(addr, &info.cert_pem, String::new(), DeviceKey::from_secret(&key.secret()).expect("32 bytes"))?;
        let done: EnrolResponse = pinned.post_unsigned("/v1/enrol", &req).map_err(|e| match e {
            SpriteError::Refused { .. } => refused("That code does not work: it is wrong, used or older than ten minutes. Ask for a new one."),
            other => other,
        })?;
        // Only the real box can answer with the code's proof over this certificate.
        if !join_proof_is(code, "box", &seen, &key.public_b64(), &done.proof) {
            return Err(refused("The computer at that address did not prove it is your Sprite"));
        }
        self.paired_now(&mut inner, addr, info.cert_pem, seen, key, done)
    }

    fn paired_now(&self, inner: &mut crate::Inner, addr: &str, cert_pem: String, fingerprint: String, key: DeviceKey, done: EnrolResponse) -> Result<()> {
        self.secrets.set(SECRET_DEVICE.into(), key.secret().to_vec());
        if let Some(keys) = &done.keys {
            self.keep_keys(keys)?;
        }
        let paired = Paired {
            addr: addr.to_string(),
            cert_pem,
            fingerprint,
            box_id: done.box_id,
            device_id: done.device_id,
            person_id: done.person_id,
            waiting: done.waiting,
        };
        local::save_paired(&self.dir, &paired)?;
        self.secrets.set(SECRET_BOX.into(), serde_json::to_vec(&paired).unwrap_or_default());
        let client = connect(&paired, &self.secrets)?;
        // In, but the answer carried no keys: the box is locked, or this
        // device asked before and waited. The keys are fetched if the box
        // gives them now; otherwise `status` or `join_wait` gets them later.
        if !paired.waiting && done.keys.is_none() {
            let _ = self.fetch_keys(&client);
        }
        inner.client = Some(client);
        inner.paired = Some(paired);
        Ok(())
    }

    fn keep_keys(&self, keys: &DeviceKeys) -> Result<()> {
        let unb = |s: &str| unb64(s).map_err(|_| refused("The box sent a key this app can't read"));
        self.secrets.set(SECRET_DATA.into(), unb(&keys.data_key)?);
        self.secrets.set(SECRET_HOUSEHOLD.into(), unb(&keys.household_key)?);
        Ok(())
    }

    /// Fetch the keys this device still waits for; the box hands them over
    /// once, after its person's data has been opened by another device.
    pub(crate) fn fetch_keys(&self, client: &Client) -> Result<()> {
        let keys: DeviceKeys = client.get("/v1/keys")?;
        self.keep_keys(&keys)
    }
}
