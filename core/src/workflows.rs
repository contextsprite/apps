//! Workflows as the app shows them.
//!
//! The box runs a workflow as states (see `sprite_proto::WorkflowDef`), and
//! an assistant writes them. The app shows any workflow in words, one line
//! per thing a state does or waits for, so the person can read what they
//! are switching on.

use sprite_proto::{WfAction, WfCheck, WfInput, WorkflowChange, WorkflowDef, WorkflowInfo};

use crate::{Result, Sprite, client_of};

/// A state in words, for showing a workflow whatever its shape.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StateLine {
    pub id: String,
    /// `start`, `notify`, `note`, `wait` or `item`: which picture to show.
    pub symbol: String,
    pub text: String,
    /// Where it leads when that is not simply the next line; else empty.
    pub leads: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RunStepRow {
    pub at: u64,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RunRow {
    pub id: String,
    pub started_by: String,
    pub started_at: u64,
    /// 0 while it is under way.
    pub ended_at: u64,
    /// `done`, `stopped` or `failed`; empty while under way.
    pub outcome: String,
    /// When its wait ends; 0 when it waits for no time.
    pub wake_at: u64,
    pub steps: Vec<RunStepRow>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WorkflowRow {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub runs: u64,
    pub active: u64,
    pub lines: Vec<StateLine>,
    /// The assistant that wrote it; empty when no assistant did.
    pub written_by: String,
    /// An assistant wrote it and the person has not said yes: it is off.
    pub waiting: bool,
    /// While waiting: the id of the workflow it would take the place of.
    pub replaces: String,
    /// Only filled in by `workflow`: of the latest `looked_at` items of
    /// the type that starts it, how many its checks catch, and up to five
    /// of their titles.
    pub would_start: Vec<String>,
    pub would_start_count: u64,
    pub looked_at: u64,
    /// Newest first. Only filled in by `workflow`.
    pub recent: Vec<RunRow>,
}

/// Something the box told its person.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct NoticeRow {
    pub seq: u64,
    pub at: u64,
    pub title: String,
    pub text: String,
    /// The workflow that said it; empty when it was not one.
    pub workflow_id: String,
}

pub(crate) fn span(secs: u64) -> String {
    let say = |n: u64, unit: &str| format!("{n} {unit}{}", if n == 1 { "" } else { "s" });
    match secs {
        s if s < 60 => say(s, "second"),
        s if s < 3600 => say(s / 60, "minute"),
        s if s < 86_400 => say(s / 3600, "hour"),
        s => say(s / 86_400, "day"),
    }
}

fn check_words(check: &WfCheck) -> String {
    let field = check.field.replace('_', " ");
    match check.op.as_str() {
        "is" => format!("{field} is {}", check.value),
        "is_not" => format!("{field} is not {}", check.value),
        "contains" => format!("{field} contains \"{}\"", check.value),
        "has" => format!("it has {field}"),
        "above" => format!("{field} is above {}", check.value),
        "below" => format!("{field} is below {}", check.value),
        other => format!("{field} {other} {}", check.value),
    }
}

fn input_words(input: &WfInput, first: bool) -> String {
    let mut text = match (input.on.as_str(), first) {
        ("time", _) => return format!("Wait {}", span(input.after_secs)),
        (_, true) => format!("When a new {} item comes in", input.kind.replace('_', " ")),
        (_, false) => format!("Wait for a new {} item", input.kind.replace('_', " ")),
    };
    if !input.checks.is_empty() {
        text += " where ";
        text += &input.checks.iter().map(check_words).collect::<Vec<_>>().join(" and ");
    }
    if !first && input.within_secs > 0 {
        text += &format!(", for at most {}", span(input.within_secs));
    }
    text
}

fn action_words(action: &WfAction) -> String {
    match action.act.as_str() {
        "notify" => format!("Tell me: {}", action.title),
        "note" => format!("Write a note: {}", action.title),
        other => format!("{other}: {}", action.title),
    }
}

fn lines(def: &WorkflowDef) -> Vec<StateLine> {
    let mut out = Vec::new();
    for (i, state) in def.states.iter().enumerate() {
        let first = state.id == def.start;
        let next = def.states.get(i + 1).map(|s| s.id.as_str()).unwrap_or("");
        let mut leads = Vec::new();
        if state.then != next {
            leads.push(if state.then.is_empty() {
                "then it ends".to_string()
            } else {
                format!("then to {}", state.then)
            });
        }
        let limited = state.waits.as_ref().is_some_and(|i| i.on == "item" && i.within_secs > 0 && !first);
        if limited {
            leads.push(if state.otherwise.is_empty() {
                "if nothing comes, it ends".to_string()
            } else {
                format!("if nothing comes, to {}", state.otherwise)
            });
        }
        let leads = leads.join("; ");
        let waits = state.waits.as_ref().map(|input| StateLine {
            id: state.id.clone(),
            symbol: if first {
                "start"
            } else if input.on == "time" {
                "wait"
            } else {
                "item"
            }
            .to_string(),
            text: input_words(input, first),
            leads: leads.clone(),
        });
        if let Some(action) = &state.does {
            out.push(StateLine {
                id: state.id.clone(),
                symbol: action.act.clone(),
                text: action_words(action),
                leads: if waits.is_some() { String::new() } else { leads.clone() },
            });
        }
        out.extend(waits);
    }
    out
}

fn row(info: WorkflowInfo) -> WorkflowRow {
    WorkflowRow {
        lines: lines(&info.def),
        written_by: info.written_by,
        waiting: info.waiting,
        replaces: info.replaces,
        would_start: info.would_start,
        would_start_count: info.would_start_count,
        looked_at: info.looked_at,
        name: info.def.name,
        id: info.id,
        enabled: info.enabled,
        runs: info.runs,
        active: info.active,
        recent: info
            .recent
            .into_iter()
            .map(|r| RunRow {
                id: r.id,
                started_by: r.started_by,
                started_at: r.started_at,
                ended_at: r.ended_at,
                outcome: r.outcome,
                wake_at: r.wake_at,
                steps: r.steps.into_iter().map(|s| RunStepRow { at: s.at, text: s.text }).collect(),
            })
            .collect(),
    }
}

#[uniffi::export]
impl Sprite {
    pub fn workflows(&self) -> Result<Vec<WorkflowRow>> {
        let inner = self.lock();
        let list: Vec<WorkflowInfo> = client_of(&inner)?.get("/v1/workflows")?;
        Ok(list.into_iter().map(row).collect())
    }

    /// One workflow with its latest runs.
    pub fn workflow(&self, id: String) -> Result<WorkflowRow> {
        let inner = self.lock();
        Ok(row(client_of(&inner)?.get(&format!("/v1/workflows/{id}"))?))
    }

    /// Switch a workflow on or off. Off, the runs it has under way stop.
    /// On is also the person's yes to a workflow an assistant wrote.
    pub fn enable_workflow(&self, id: String, enabled: bool) -> Result<WorkflowRow> {
        let change = WorkflowChange {
            enabled: Some(enabled),
            def: None,
        };
        let inner = self.lock();
        Ok(row(client_of(&inner)?.post(&format!("/v1/workflows/{id}"), &change)?))
    }

    pub fn remove_workflow(&self, id: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.delete(&format!("/v1/workflows/{id}"))?;
        Ok(())
    }

    /// The latest things the box told this person, newest first.
    pub fn notices(&self, limit: u32) -> Result<Vec<NoticeRow>> {
        let inner = self.lock();
        let list: Vec<sprite_proto::Notice> = client_of(&inner)?.get(&format!("/v1/notices?limit={limit}"))?;
        Ok(list
            .into_iter()
            .map(|n| NoticeRow {
                seq: n.seq,
                at: n.at,
                title: n.title,
                text: n.text,
                workflow_id: n.by.strip_prefix("workflow:").unwrap_or("").to_string(),
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sprite_proto::WfState;

    fn gym() -> WorkflowDef {
        let wait = |on: &str, kind: &str, secs: u64| {
            Some(WfInput {
                on: on.into(),
                kind: kind.into(),
                after_secs: if on == "time" { secs } else { 0 },
                within_secs: if on == "item" { secs } else { 0 },
                ..Default::default()
            })
        };
        let mut start = wait("item", "location", 0);
        start.as_mut().unwrap().checks = vec![WfCheck {
            field: "arrived".into(),
            op: "is".into(),
            value: "Gym".into(),
        }];
        let does = |act: &str, title: &str| {
            Some(WfAction {
                act: act.into(),
                title: title.into(),
                text: String::new(),
            })
        };
        let state = |id: &str, does: Option<WfAction>, waits: Option<WfInput>, then: &str, otherwise: &str| WfState {
            id: id.into(),
            does,
            waits,
            then: then.into(),
            otherwise: otherwise.into(),
        };
        WorkflowDef {
            name: "At the gym".into(),
            start: "arrive".into(),
            states: vec![
                state("arrive", None, start, "tell", ""),
                state("tell", does("notify", "You're at {arrived}"), wait("time", "", 5400), "out", ""),
                state("out", None, wait("item", "location", 7200), "log", "tell"),
                state("log", does("note", "Gym visit"), None, "", ""),
            ],
        }
    }

    #[test]
    fn any_workflow_is_put_in_words() {
        let said: Vec<(String, String, String)> = lines(&gym()).into_iter().map(|l| (l.symbol, l.text, l.leads)).collect();
        let line = |symbol: &str, text: &str, leads: &str| (symbol.to_string(), text.to_string(), leads.to_string());
        assert_eq!(
            said,
            [
                line("start", "When a new location item comes in where arrived is Gym", ""),
                line("notify", "Tell me: You're at {arrived}", ""),
                line("wait", "Wait 1 hour", ""),
                line("item", "Wait for a new location item, for at most 2 hours", "if nothing comes, to tell"),
                line("note", "Write a note: Gym visit", ""),
            ]
        );
    }
}
