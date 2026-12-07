//! Workflows as the app shows and edits them.
//!
//! The box runs a workflow as states (see `sprite_proto::WorkflowDef`). The
//! app's editor makes the plain kind: one thing to wait for, then steps in
//! a row. `Recipe` is that plain kind; it is turned into states here, and
//! states are turned back when they have that shape.

use sprite_proto::{WfAction, WfCheck, WfInput, WfState, WorkflowChange, WorkflowDef, WorkflowInfo};

use crate::{Result, Sprite, SpriteError, client_of};

/// One check on the item, such as `arrived` `is` `Gym`.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CheckRow {
    pub field: String,
    /// `is`, `is_not`, `contains`, `has`, `above` or `below`.
    pub op: String,
    pub value: String,
}

/// One step after the start.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StepRow {
    /// `notify`, `note` or `wait`.
    pub what: String,
    /// For `notify` and `note`. May hold `{title}`, `{text}` or `{field}`.
    pub title: String,
    pub text: String,
    /// For `wait`.
    pub secs: u64,
}

/// A workflow of the plain kind: when an item like this comes in, do these
/// steps one after the other.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Recipe {
    pub name: String,
    /// The item type that starts it, such as `location`.
    pub kind: String,
    pub checks: Vec<CheckRow>,
    pub steps: Vec<StepRow>,
}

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
    /// The workflow as the editor takes it; none when it has branches the
    /// editor cannot show.
    pub recipe: Option<Recipe>,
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

/// States in the plain shape, as a recipe; none for any other shape.
fn recipe(def: &WorkflowDef) -> Option<Recipe> {
    let start = def.state(&def.start)?;
    let input = start.waits.as_ref()?;
    if input.on != "item" || start.does.is_some() || input.within_secs > 0 {
        return None;
    }
    let mut steps = Vec::new();
    let mut next = start.then.clone();
    let mut seen = vec![start.id.clone()];
    while !next.is_empty() {
        let state = def.state(&next)?;
        if seen.contains(&state.id) {
            return None;
        }
        seen.push(state.id.clone());
        if let Some(action) = &state.does {
            steps.push(StepRow {
                what: action.act.clone(),
                title: action.title.clone(),
                text: action.text.clone(),
                secs: 0,
            });
        }
        match &state.waits {
            None => {}
            Some(wait) if wait.on == "time" => steps.push(StepRow {
                what: "wait".into(),
                title: String::new(),
                text: String::new(),
                secs: wait.after_secs,
            }),
            Some(_) => return None,
        }
        next = state.then.clone();
    }
    if seen.len() != def.states.len() {
        return None;
    }
    Some(Recipe {
        name: def.name.clone(),
        kind: input.kind.clone(),
        checks: input
            .checks
            .iter()
            .map(|c| CheckRow {
                field: c.field.clone(),
                op: c.op.clone(),
                value: c.value.clone(),
            })
            .collect(),
        steps,
    })
}

fn states(recipe: &Recipe) -> WorkflowDef {
    let id = |i: usize| if i == 0 { "start".to_string() } else { format!("step{i}") };
    let mut states = vec![WfState {
        id: id(0),
        waits: Some(WfInput {
            on: "item".into(),
            kind: recipe.kind.trim().to_string(),
            checks: recipe
                .checks
                .iter()
                .filter(|c| !c.field.trim().is_empty())
                .map(|c| WfCheck {
                    field: c.field.trim().to_lowercase().replace(' ', "_"),
                    op: c.op.clone(),
                    value: c.value.trim().to_string(),
                })
                .collect(),
            ..Default::default()
        }),
        ..Default::default()
    }];
    for (i, step) in recipe.steps.iter().enumerate() {
        let mut state = WfState {
            id: id(i + 1),
            ..Default::default()
        };
        if step.what == "wait" {
            state.waits = Some(WfInput {
                on: "time".into(),
                after_secs: step.secs,
                ..Default::default()
            });
        } else {
            state.does = Some(WfAction {
                act: step.what.clone(),
                title: step.title.trim().to_string(),
                text: step.text.trim().to_string(),
            });
        }
        states.push(state);
    }
    for i in 0..states.len() - 1 {
        states[i].then = states[i + 1].id.clone();
    }
    WorkflowDef {
        name: recipe.name.trim().to_string(),
        start: id(0),
        states,
    }
}

fn row(info: WorkflowInfo) -> WorkflowRow {
    WorkflowRow {
        lines: lines(&info.def),
        recipe: recipe(&info.def),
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

fn checked(recipe: &Recipe) -> Result<WorkflowDef> {
    if recipe.steps.is_empty() {
        return Err(SpriteError::invalid("Add at least one step"));
    }
    let def = states(recipe);
    def.check().map_err(SpriteError::invalid)?;
    Ok(def)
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

    pub fn add_workflow(&self, recipe: Recipe) -> Result<WorkflowRow> {
        let def = checked(&recipe)?;
        let inner = self.lock();
        Ok(row(client_of(&inner)?.post("/v1/workflows", &def)?))
    }

    /// Rewrite a workflow. The runs it has under way stop.
    pub fn change_workflow(&self, id: String, recipe: Recipe) -> Result<WorkflowRow> {
        let change = WorkflowChange {
            enabled: None,
            def: Some(checked(&recipe)?),
        };
        let inner = self.lock();
        Ok(row(client_of(&inner)?.post(&format!("/v1/workflows/{id}"), &change)?))
    }

    /// Switch a workflow on or off. Off, the runs it has under way stop.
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

    fn gym() -> Recipe {
        Recipe {
            name: " At the gym ".into(),
            kind: "location".into(),
            checks: vec![
                CheckRow {
                    field: "Arrived".into(),
                    op: "is".into(),
                    value: " Gym".into(),
                },
                CheckRow {
                    field: " ".into(),
                    op: "is".into(),
                    value: "left blank".into(),
                },
            ],
            steps: vec![
                StepRow {
                    what: "notify".into(),
                    title: "You're at {arrived}".into(),
                    text: String::new(),
                    secs: 0,
                },
                StepRow {
                    what: "wait".into(),
                    title: String::new(),
                    text: String::new(),
                    secs: 5400,
                },
                StepRow {
                    what: "note".into(),
                    title: "Gym visit".into(),
                    text: "{title}".into(),
                    secs: 0,
                },
            ],
        }
    }

    #[test]
    fn a_recipe_becomes_states_and_comes_back() {
        let def = checked(&gym()).unwrap();
        assert_eq!(def.name, "At the gym");
        assert_eq!(
            def.states.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(),
            ["start", "step1", "step2", "step3"]
        );
        assert_eq!((def.states[0].then.as_str(), def.states[3].then.as_str()), ("step1", ""));
        let back = recipe(&def).unwrap();
        assert_eq!(
            back.checks,
            [CheckRow {
                field: "arrived".into(),
                op: "is".into(),
                value: "Gym".into()
            }]
        );
        assert_eq!(back.steps, gym().steps);

        let said: Vec<String> = lines(&def).into_iter().map(|l| l.text).collect();
        assert_eq!(
            said,
            [
                "When a new location item comes in where arrived is Gym",
                "Tell me: You're at {arrived}",
                "Wait 1 hour",
                "Write a note: Gym visit",
            ]
        );
    }

    #[test]
    fn what_the_editor_cannot_show_is_still_put_in_words() {
        let mut def = checked(&gym()).unwrap();
        def.states[2].waits = Some(WfInput {
            on: "item".into(),
            kind: "location".into(),
            within_secs: 7200,
            ..Default::default()
        });
        def.states[2].otherwise = "step1".into();
        assert!(recipe(&def).is_none());
        let line = &lines(&def)[2];
        assert_eq!(
            (line.symbol.as_str(), line.text.as_str()),
            ("item", "Wait for a new location item, for at most 2 hours")
        );
        assert_eq!(line.leads, "if nothing comes, to step1");

        let mut none = gym();
        none.steps.clear();
        assert!(checked(&none).is_err());
    }
}
