//! The browser connection uses the same pinned client, without holding the
//! core lock during long polls. JSON preserves the protocol's tagged actions.
use crate::{Result, Sprite, SpriteError, client_of};

#[derive(Debug, Clone, uniffi::Record)]
pub struct BrowserStepRow {
    pub id: String,
    pub session: String,
    pub delivery: String,
    pub expires_at: u64,
    pub command: String,
}
#[derive(Debug, Clone, uniffi::Record)]
pub struct BrowserHistoryRow {
    pub id: String,
    pub session: String,
    pub at: u64,
    pub op: String,
    pub why: String,
    pub state: String,
    pub result: String,
}

#[uniffi::export]
impl Sprite {
    pub fn browser_next(&self, seconds: u32) -> Result<Option<BrowserStepRow>> {
        let client = client_of(&self.lock())?.clone();
        let got: Option<sprite_proto::BrowserDelivery> = client.get_slow(
            &format!("/v1/browser/next?executor=in_app&behind=true&wait={}", seconds.min(55)),
            u64::from(seconds.min(55)) + 10,
        )?;
        got.map(|d| {
            Ok(BrowserStepRow {
                id: d.step.id.clone(),
                session: d.step.session.clone(),
                delivery: d.delivery.clone(),
                expires_at: d.expires_at,
                command: serde_json::to_string(&d).map_err(SpriteError::storage)?,
            })
        })
        .transpose()
    }
    pub fn browser_done(&self, result: String) -> Result<()> {
        if result.len() > 128_000 {
            return Err(SpriteError::invalid("browser result is too large"));
        }
        let seen: sprite_proto::BrowserSeen = serde_json::from_str(&result).map_err(SpriteError::storage)?;
        let client = client_of(&self.lock())?.clone();
        let _: serde_json::Value = client.post("/v1/browser/done", &seen)?;
        Ok(())
    }
    pub fn browser_session(&self, session: String, state: String) -> Result<()> {
        let client = client_of(&self.lock())?.clone();
        let _: serde_json::Value = client.post(
            "/v1/browser/session",
            &sprite_proto::BrowserControl {
                session,
                executor: "in_app".into(),
                state,
            },
        )?;
        Ok(())
    }
    pub fn browser_sites(&self) -> Result<Vec<String>> {
        let client = client_of(&self.lock())?.clone();
        client.get("/v1/browser/sites")
    }
    pub fn set_browser_sites(&self, hosts: Vec<String>) -> Result<Vec<String>> {
        let client = client_of(&self.lock())?.clone();
        client.put("/v1/browser/sites", &hosts)
    }
    pub fn browser_steps(&self, session: String, limit: u32) -> Result<Vec<BrowserHistoryRow>> {
        if !session.bytes().all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c)) {
            return Err(SpriteError::invalid("invalid browser session"));
        }
        let client = client_of(&self.lock())?.clone();
        let rows: Vec<sprite_proto::BrowserRecord> = client.get(&format!("/v1/browser/steps?session={session}&limit={}", limit.min(500)))?;
        rows.into_iter()
            .map(|r| {
                Ok(BrowserHistoryRow {
                    id: r.id,
                    session: r.session,
                    at: r.at,
                    op: r.op,
                    why: r.why,
                    state: r.state,
                    result: serde_json::to_string(&r.result).map_err(SpriteError::storage)?,
                })
            })
            .collect()
    }
    /// Pictures are deliberately disabled for the first browser executor.
    pub fn browser_shot(&self, _id: String) -> Result<Vec<u8>> {
        Err(SpriteError::invalid("pictures are not captured by this browser"))
    }
    /// A profile must follow the paired identity rather than the app install.
    pub fn browser_profile(&self) -> Result<String> {
        let inner = self.lock();
        let paired = inner.paired.as_ref().ok_or(SpriteError::NotPaired)?;
        Ok(format!("{}-{}", paired.box_id, paired.device_id))
    }
}
