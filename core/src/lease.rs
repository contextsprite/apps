//! The phone's side of a lease: unlocking its box after a restart without
//! its person.
//!
//! Everything a lease needs sits in one secret, kept where the app's
//! notification extension can read it once the phone has been unlocked
//! since it started: which box, the lease keys, and where the box was when
//! the lease was made. The extension has no access to the app's folder, so
//! nothing here touches it.

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use sprite_proto::{BoxState, DeviceKey, LeaseKeys, LeaseMade, LeaseState, b64, random_bytes};

use crate::client::Client;
use crate::local::Paired;
use crate::{Result, SECRET_DEVICE, SecretStore, SpriteError};

pub const SECRET_LEASE: &str = "lease";
/// How many of the box's recent networks the phone remembers as home.
const HOME_NETS: usize = 4;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Lease {
    pub paired: Paired,
    /// Lease keys, newest first. More than one only while the box has not
    /// confirmed the newest.
    pub keys: Vec<String>,
    /// Tags of the public networks the push relay has seen the box on, while
    /// this phone could vouch for the box.
    #[serde(default)]
    pub nets: Vec<String>,
    #[serde(default)]
    pub gateway: String,
    #[serde(default)]
    pub expires_at: u64,
}

/// What happened when the phone was woken for its box.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum LeaseOutcome {
    /// The box was locked and this phone unlocked it.
    Unlocked,
    /// The box was already open; the lease was renewed.
    AlreadyOpen,
    /// The box is not where it was when the lease was made. It stays locked
    /// until the person unlocks it themselves.
    SomewhereNew,
    /// This phone holds no lease the box accepts.
    NoLease,
    /// The box could not be reached.
    Offline,
}

fn load(secrets: &Arc<dyn SecretStore>) -> Option<Lease> {
    serde_json::from_slice(&secrets.get(SECRET_LEASE.into())?).ok()
}

fn save(secrets: &Arc<dyn SecretStore>, lease: &Lease) {
    secrets.set(SECRET_LEASE.into(), serde_json::to_vec(lease).unwrap_or_default());
}

pub fn forget(secrets: &Arc<dyn SecretStore>) {
    secrets.remove(SECRET_LEASE.into());
}

/// Offer the box a next key, remembering it before the box hears of it, so
/// a lost answer never leaves the phone without the key the box now uses.
fn propose(secrets: &Arc<dyn SecretStore>, lease: &mut Lease, state: &LeaseState) -> Result<sprite_proto::LeaseRequest> {
    let next = b64(&random_bytes::<32>());
    let keys = LeaseKeys {
        held: lease.keys.clone(),
        next: next.clone(),
    };
    lease.keys.insert(0, next);
    lease.keys.truncate(4);
    save(secrets, lease);
    state.request(&keys).map_err(|_| SpriteError::Refused {
        reason: "The box sent a key this app can't use".into(),
    })
}

fn confirmed(secrets: &Arc<dyn SecretStore>, lease: &mut Lease, made: &LeaseMade, vouch: bool) {
    lease.keys.truncate(1);
    lease.expires_at = made.expires_at;
    if vouch {
        // The phone has just seen the box open, or opened it after checking
        // where it is: where the box says it is now counts as home.
        lease.gateway = made.home.gateway.clone();
        if !made.home.net.is_empty() {
            lease.nets.retain(|n| n != &made.home.net);
            lease.nets.insert(0, made.home.net.clone());
            lease.nets.truncate(HOME_NETS);
        }
    }
    save(secrets, lease);
}

/// Make this phone's lease, or renew it with a new key. The box must be
/// unlocked. Returns when the lease runs out.
pub fn renew(secrets: &Arc<dyn SecretStore>, paired: &Paired, client: &Client) -> Result<u64> {
    let state: LeaseState = client.get("/v1/lease")?;
    if state.state != BoxState::Ready {
        return Err(SpriteError::Locked);
    }
    let mut lease = load(secrets)
        .filter(|l| l.paired.box_id == paired.box_id && l.paired.device_id == paired.device_id)
        .unwrap_or_else(|| Lease {
            paired: paired.clone(),
            keys: Vec::new(),
            nets: Vec::new(),
            gateway: String::new(),
            expires_at: 0,
        });
    lease.paired = paired.clone();
    let req = propose(secrets, &mut lease, &state)?;
    let made: LeaseMade = client.post("/v1/lease", &req)?;
    confirmed(secrets, &mut lease, &made, true);
    Ok(made.expires_at)
}

/// The phone was woken by a push for its box. `net` is the network tag the
/// push carried, which comes from the relay and not from the box. Answer the
/// lease if the box is where it was; never ask the person anything.
#[uniffi::export]
pub fn answer_lease(secrets: Arc<dyn SecretStore>, net: String) -> LeaseOutcome {
    answer(secrets, Some(&net))
}

/// A device nothing wakes, such as a desktop app that is running or has
/// just started, looks at its box by itself and answers its lease. No push
/// brought a network tag, so the home check rests on what the box reports:
/// the router it had when the lease was made, and, when the lease knows
/// networks the relay saw the box on, one of those.
#[uniffi::export]
pub fn answer_lease_unwoken(secrets: Arc<dyn SecretStore>) -> LeaseOutcome {
    answer(secrets, None)
}

fn answer(secrets: Arc<dyn SecretStore>, net: Option<&str>) -> LeaseOutcome {
    let Some(mut lease) = load(&secrets) else {
        return LeaseOutcome::NoLease;
    };
    let key = secrets.get(SECRET_DEVICE.into()).and_then(|s| DeviceKey::from_secret(&s).ok());
    let (Some(key), false) = (key, lease.keys.is_empty()) else {
        return LeaseOutcome::NoLease;
    };
    let Ok(client) = Client::pinned(&lease.paired.addr, &lease.paired.cert_pem, lease.paired.device_id.clone(), key) else {
        return LeaseOutcome::Offline;
    };
    // The box may restart again between the question and the answer.
    for _ in 0..2 {
        let state: LeaseState = match client.get("/v1/lease") {
            Ok(state) => state,
            Err(_) => return LeaseOutcome::Offline,
        };
        if !state.leased {
            forget(&secrets);
            return LeaseOutcome::NoLease;
        }
        let Ok(req) = propose(&secrets, &mut lease, &state) else {
            return LeaseOutcome::NoLease;
        };
        if state.state == BoxState::Ready {
            return match client.post::<LeaseMade>("/v1/lease", &req) {
                Ok(made) => {
                    confirmed(&secrets, &mut lease, &made, true);
                    LeaseOutcome::AlreadyOpen
                }
                Err(SpriteError::Offline { .. }) => LeaseOutcome::Offline,
                Err(_) => LeaseOutcome::NoLease,
            };
        }
        // The home check. Both halves must hold: the relay saw the box on a
        // network this phone knows as home, and the box reports the router
        // it had then. A lease made before the relay had seen the box has
        // no home yet, and waits for the person to open the app once.
        let known = match net {
            Some(net) => !net.is_empty() && lease.nets.iter().any(|n| n == net),
            None => lease.nets.is_empty() || lease.nets.contains(&state.home.net),
        };
        let at_home = known && state.home.gateway == lease.gateway;
        if !at_home {
            // The key just proposed was never sent: drop it again.
            lease.keys.remove(0);
            save(&secrets, &lease);
            return LeaseOutcome::SomewhereNew;
        }
        match client.post::<LeaseMade>("/v1/lease/answer", &req) {
            Ok(made) => {
                confirmed(&secrets, &mut lease, &made, true);
                return LeaseOutcome::Unlocked;
            }
            Err(SpriteError::Offline { .. }) => return LeaseOutcome::Offline,
            Err(SpriteError::Refused { reason }) if reason.contains("restarted") => continue,
            Err(SpriteError::Refused { reason }) if reason.contains("no lease") => {
                forget(&secrets);
                return LeaseOutcome::NoLease;
            }
            Err(_) => return LeaseOutcome::NoLease,
        }
    }
    LeaseOutcome::Offline
}

/// The words of a notice a push named by number.
#[derive(Debug, Clone, uniffi::Record)]
pub struct NoticeText {
    pub title: String,
    pub text: String,
    /// The run to answer and the words to answer with; empty when the
    /// notice asks for no answer.
    pub run: String,
    pub choices: Vec<String>,
    /// Whether it is from a conversation, and which thread: empty is the
    /// main one.
    pub from_chat: bool,
    /// Notice source for notification tap routing.
    pub source: String,
    pub thread: String,
    /// A route to draw on a map with it, and places to mark; empty when
    /// it has none.
    pub route: Vec<crate::workflows::MapPoint>,
    pub marks: Vec<crate::workflows::MapMark>,
    /// A picture to show with it and what its file is called; empty when
    /// it has none.
    pub picture: Vec<u8>,
    pub picture_name: String,
}

/// The phone was woken with news from its box: ask the box what it is.
/// None when the box cannot be reached, is locked, or no longer has it.
/// Like `answer_lease`, this runs in the notification extension, which
/// reads the keychain and not the app's folder. It needs no lease.
#[uniffi::export]
pub fn notice_text(secrets: Arc<dyn SecretStore>, number: u64) -> Option<NoticeText> {
    let paired: Paired = serde_json::from_slice(&secrets.get(crate::SECRET_BOX.into())?).ok()?;
    let key = secrets.get(SECRET_DEVICE.into()).and_then(|s| DeviceKey::from_secret(&s).ok())?;
    let client = Client::pinned(&paired.addr, &paired.cert_pem, paired.device_id.clone(), key).ok()?;
    let notice: sprite_proto::Notice = client.get(&format!("/v1/notices/{number}")).ok()?;
    let map = notice.map.unwrap_or_default();
    // The words are shown without the picture when it does not come in time.
    let picture = Some(&notice.picture)
        .filter(|id| !id.is_empty())
        .and_then(|id| client.get_slow::<sprite_proto::FileDown>(&format!("/v1/files/{id}"), 12).ok())
        .and_then(|file| Some((file.name, sprite_proto::unb64(&file.data).ok()?)));
    let (picture_name, picture) = picture.unwrap_or_default();
    Some(NoticeText {
        picture_name,
        picture,
        from_chat: notice.by.starts_with("chat:"),
        thread: notice.by.strip_prefix("chat:").unwrap_or("").to_string(),
        source: notice.by,
        title: notice.title,
        text: notice.text,
        run: notice.run,
        choices: notice.choices,
        route: crate::workflows::decode_line(&map.line, map.precision),
        marks: map
            .marks
            .into_iter()
            .map(|m| crate::workflows::MapMark {
                lat: m.lat,
                lon: m.lon,
                label: m.label,
                kind: m.kind,
            })
            .collect(),
    })
}

/// Answer a run from a notification's button, without opening the app.
/// Like `notice_text`, it works from the keychain alone. False when the
/// box could not be reached or would not take the answer.
#[uniffi::export]
pub fn answer_run(secrets: Arc<dyn SecretStore>, run: String, word: String) -> bool {
    let answer = || {
        let paired: Paired = serde_json::from_slice(&secrets.get(crate::SECRET_BOX.into())?).ok()?;
        let key = secrets.get(SECRET_DEVICE.into()).and_then(|s| DeviceKey::from_secret(&s).ok())?;
        let client = Client::pinned(&paired.addr, &paired.cert_pem, paired.device_id.clone(), key).ok()?;
        // "Allow a new device?" is answered to the device, not to a run.
        if let Some(device) = run.strip_prefix(sprite_proto::DEVICE_ASK_RUN) {
            let verb = match word.as_str() {
                "allow" => "allow",
                "refuse" => "refuse",
                _ => return None,
            };
            return client
                .post::<serde_json::Value>(&format!("/v1/devices/{device}/{verb}"), &serde_json::json!({}))
                .ok()
                .map(|_| ());
        }
        client
            .post::<sprite_proto::WfRun>(&format!("/v1/runs/{run}/reply"), &sprite_proto::RunReply { word: word.clone(), ..Default::default() })
            .ok()
            .map(|_| ())
    };
    answer().is_some()
}

/// One thing said while asking the box what goes into a form.
#[derive(Debug, Clone, uniffi::Record)]
pub struct FillTurn {
    /// The person said it; otherwise the box did.
    pub mine: bool,
    pub text: String,
}

/// A value the box found for a form: what it is, and exactly what is typed in.
#[derive(Debug, Clone, uniffi::Record)]
pub struct FillRow {
    pub label: String,
    pub value: String,
}

/// The box's answer to a question from a form: values to type in, a line
/// it says beside them, or why it could not answer.
#[derive(Debug, Clone, uniffi::Record)]
pub struct FillReply {
    pub problem: String,
    pub say: String,
    pub values: Vec<FillRow>,
}

/// Ask the box what goes into a form in another app. `said` is what was
/// said so far, ending with what the person said last. Like
/// `share_to_chat`, it works from the keychain alone.
#[uniffi::export]
pub fn fill_ask(secrets: Arc<dyn SecretStore>, said: Vec<FillTurn>) -> FillReply {
    let ask = || -> Result<sprite_proto::FillAnswer> {
        let paired: Paired = secrets
            .get(crate::SECRET_BOX.into())
            .and_then(|s| serde_json::from_slice(&s).ok())
            .ok_or(SpriteError::NotPaired)?;
        let key = secrets
            .get(SECRET_DEVICE.into())
            .and_then(|s| DeviceKey::from_secret(&s).ok())
            .ok_or(SpriteError::NotPaired)?;
        let client = Client::pinned(&paired.addr, &paired.cert_pem, paired.device_id.clone(), key)?;
        let fill = sprite_proto::Fill {
            said: said
                .iter()
                .map(|s| sprite_proto::FillSaid {
                    mine: s.mine,
                    text: s.text.clone(),
                })
                .collect(),
        };
        client.post_slow("/v1/fill", &fill, 120)
    };
    let (problem, answer) = match ask() {
        Ok(answer) => (String::new(), answer),
        Err(SpriteError::Offline { .. }) => ("Your box can't be reached right now.".into(), Default::default()),
        Err(SpriteError::Locked) => ("Your box is locked. Open Sprite to unlock it, then try again.".into(), Default::default()),
        Err(SpriteError::NotPaired) => ("Open Sprite and set up your box first.".into(), Default::default()),
        Err(e) => (e.to_string(), Default::default()),
    };
    FillReply {
        problem,
        say: answer.say,
        values: answer
            .values
            .into_iter()
            .map(|v| FillRow {
                label: v.label,
                value: v.value,
            })
            .collect(),
    }
}

/// Something another app handed over through the share sheet.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SharedFile {
    pub name: String,
    pub data: Vec<u8>,
}

/// Begin a conversation from the share sheet: the files are handed to the
/// box first, then the words go with them. One in which nothing could be
/// said is not kept. Like
/// `notice_text`, it works from the keychain alone, since the share
/// extension cannot read the app's folder. Empty when it was said;
/// otherwise why not, in a sentence for the person.
#[uniffi::export]
pub fn share_to_chat(secrets: Arc<dyn SecretStore>, text: String, files: Vec<SharedFile>) -> String {
    let send = || -> Result<()> {
        let paired: Paired = secrets
            .get(crate::SECRET_BOX.into())
            .and_then(|s| serde_json::from_slice(&s).ok())
            .ok_or(SpriteError::NotPaired)?;
        let key = secrets
            .get(SECRET_DEVICE.into())
            .and_then(|s| DeviceKey::from_secret(&s).ok())
            .ok_or(SpriteError::NotPaired)?;
        let client = Client::pinned(&paired.addr, &paired.cert_pem, paired.device_id.clone(), key)?;
        let mut ids = Vec::new();
        for file in &files {
            let up = sprite_proto::FileUp {
                name: file.name.clone(),
                data: b64(&file.data),
                heard: String::new(),
            };
            let kept: sprite_proto::ChatFile = client.post_slow("/v1/files", &up, 180)?;
            ids.push(kept.id);
        }
        let made: sprite_proto::ChatThread = client.post("/v1/threads", &sprite_proto::ThreadNew::default())?;
        let say = sprite_proto::ChatSay {
            text: text.clone(),
            thread: made.id.clone(),
            files: ids,
        };
        let said: Result<sprite_proto::Chat> = client.post("/v1/chat", &say);
        if said.is_err() {
            let _: Result<serde_json::Value> = client.delete(&format!("/v1/chat?thread={}", made.id));
        }
        said.map(|_| ())
    };
    match send() {
        Ok(()) => String::new(),
        Err(SpriteError::Offline { .. }) => "Your box can't be reached right now.".into(),
        Err(SpriteError::Locked) => "Your box is locked. Open Sprite to unlock it, then share again.".into(),
        Err(SpriteError::NotPaired) => "Open Sprite and set up your box first.".into(),
        Err(e) => e.to_string(),
    }
}
