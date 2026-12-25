//! What the box holds about the person, to look through and put right.
//!
//! The box answers `schema`, `search`, `get`, `query` and `update` only to
//! an assistant, not to a device. So this device makes an assistant of its
//! own on the box, keeps its token with the other secrets, and asks as that
//! assistant. It shows among the person's assistants as "Memory on this
//! device" and can be removed there; a removed one is made again when needed.

use serde_json::{Value, json};
use sprite_proto::{AgentCreated, ConnectorInfo, Grant, GrantsChange, NewAgent, RecordKind};

use crate::{Result, Sprite, SpriteError, client_of};

const SECRET_MEMORY: &str = "memory_agent";
const NAME: &str = "Memory on this device";

#[derive(serde::Serialize, serde::Deserialize, Clone)]
struct Kept {
    agent_id: String,
    token: String,
    /// The box these are for.
    box_id: String,
    /// What the assistant may reach, as last sent to the box.
    grants: Vec<(String, String)>,
}

fn pairs(grants: &[Grant]) -> Vec<(String, String)> {
    let mut all: Vec<_> = grants.iter().map(|g| (g.kind.clone(), g.access.clone())).collect();
    all.sort();
    all.dedup();
    all
}

#[uniffi::export]
impl Sprite {
    /// Call one of the box's tools for reading and changing what it holds:
    /// `schema`, `search`, `get`, `query`, `save` or `update`, with its
    /// arguments as JSON. The answer is JSON. A tool that refuses comes
    /// back as `Refused` with what the box said.
    pub fn memory(&self, tool: String, args_json: String) -> Result<String> {
        if !["schema", "search", "get", "query", "save", "update"].contains(&tool.as_str()) {
            return Err(SpriteError::invalid("That is not something Memory asks the box"));
        }
        let args: Value = serde_json::from_str(&args_json).map_err(|e| SpriteError::Invalid { reason: e.to_string() })?;
        let mut kept = self.memory_agent(false)?;
        for attempt in 0..2 {
            let client = client_of(&self.lock())?.clone();
            let ask = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": tool, "arguments": args } });
            let (status, text) = client.post_bearer("/mcp", &kept.token, &ask)?;
            match status {
                200 => return answer(&text),
                // The assistant was removed on the box: make it again, once.
                401 if attempt == 0 => kept = self.memory_agent(true)?,
                423 => return Err(SpriteError::Locked),
                _ => return Err(SpriteError::Refused { reason: format!("Sprite answered {status}") }),
            }
        }
        Err(SpriteError::Refused { reason: "Sprite did not let this device read what it holds".into() })
    }

    /// Let Memory reach every type the box has now: the person's own,
    /// what their sources bring in and the records their workflows keep
    /// (those two to read only). Call it before `schema`.
    pub fn memory_reach(&self) -> Result<()> {
        let mut kept = self.memory_agent(false)?;
        let client = client_of(&self.lock())?.clone();
        let mut grants: Vec<Grant> = kept
            .grants
            .iter()
            .filter(|(_, access)| access == "write")
            .map(|(kind, access)| Grant { kind: kind.clone(), access: access.clone() })
            .collect();
        let read = |kind: String| Grant { kind, access: "read".into() };
        let records: Vec<RecordKind> = client.get("/v1/records").unwrap_or_default();
        let sources: Vec<sprite_proto::SourceInfo> = client.get("/v1/sources").unwrap_or_default();
        let connectors: Vec<ConnectorInfo> = client.get("/v1/connectors").unwrap_or_default();
        grants.extend(records.into_iter().filter(|k| k.count > 0).map(|k| read(k.kind)));
        grants.extend(connectors.iter().filter(|c| sources.iter().any(|s| s.connector == c.id)).map(|c| read(c.grant())));
        grants.retain(|g| g.access == "write" || !kept.grants.iter().any(|(kind, access)| kind == &g.kind && access == "write"));
        let wanted = pairs(&grants);
        if wanted == kept.grants {
            return Ok(());
        }
        let sent: std::result::Result<Value, _> = client.put(&format!("/v1/agents/{}", kept.agent_id), &GrantsChange { grants });
        match sent {
            Ok(_) => {
                kept.grants = wanted;
                self.secrets.set(SECRET_MEMORY.into(), serde_json::to_vec(&kept).unwrap_or_default());
                Ok(())
            }
            // Removed on the box: the next call makes it again, and the
            // call after that widens it.
            Err(SpriteError::Refused { .. }) => {
                self.secrets.remove(SECRET_MEMORY.into());
                Ok(())
            }
            Err(e) => Err(e),
        }
    }
}

impl Sprite {
    /// The assistant this device asks as: the one kept, or a new one.
    fn memory_agent(&self, fresh: bool) -> Result<Kept> {
        let inner = self.lock();
        let box_id = inner.paired.as_ref().ok_or(SpriteError::NotPaired)?.box_id.clone();
        if !fresh {
            let kept = self.secrets.get(SECRET_MEMORY.into()).and_then(|bytes| serde_json::from_slice::<Kept>(&bytes).ok());
            if let Some(kept) = kept.filter(|k| k.box_id == box_id) {
                return Ok(kept);
            }
        }
        let made: AgentCreated = client_of(&inner)?.post("/v1/agents", &NewAgent { name: NAME.into(), grants: Vec::new() })?;
        let kept = Kept {
            agent_id: made.agent_id,
            token: made.token,
            box_id,
            grants: pairs(&made.grants),
        };
        self.secrets.set(SECRET_MEMORY.into(), serde_json::to_vec(&kept).unwrap_or_default());
        Ok(kept)
    }
}

/// The tool's answer out of the envelope it travels in.
fn answer(text: &str) -> Result<String> {
    let unreadable = || SpriteError::Refused { reason: "Sprite sent an answer this app can't read".into() };
    // The box answers in JSON; one that streams sends the same in a `data:` line.
    let body: Value = serde_json::from_str(text)
        .ok()
        .or_else(|| text.lines().filter_map(|l| l.strip_prefix("data:")).find_map(|l| serde_json::from_str(l.trim()).ok()))
        .ok_or_else(unreadable)?;
    if let Some(error) = body.get("error") {
        return Err(SpriteError::Refused { reason: error["message"].as_str().unwrap_or("Sprite refused").to_string() });
    }
    let result = &body["result"];
    let said = result["content"][0]["text"].as_str().map(str::to_string);
    if result["isError"].as_bool() == Some(true) {
        return Err(SpriteError::Refused { reason: said.unwrap_or_else(|| "Sprite refused".into()) });
    }
    match &result["structuredContent"] {
        Value::Null => said.ok_or_else(unreadable),
        structured => Ok(structured.to_string()),
    }
}
