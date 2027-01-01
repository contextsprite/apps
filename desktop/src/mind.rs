//! Mind, Tasks and Goals: what Sprite has on its mind, what is still to do,
//! and how the goals stand, each with why.

use serde_json::{Value, json};
use sprite_core::{CardTalkRow, DoneRow, GoalPage, GoalRow, MindNoteRow, MindPage, MindRow};

use crate::{App, off};

/// Whether a thing waits for the person's word.
fn asks(t: &MindRow) -> bool {
    !t.choices.is_empty() || !t.picks.is_empty() || (t.own && t.next.to_lowercase().contains("your answer"))
}

fn thing(t: &MindRow) -> Value {
    json!({
        "id": t.id, "line": t.line, "think": t.think, "next": t.next, "weight": t.weight, "at": t.at,
        "choices": t.choices, "own": t.own, "note": t.note, "asks": asks(t), "picture": !t.picture.is_empty(),
        "how": t.how.iter().map(|s| json!({ "step": s.step, "text": s.text })).collect::<Vec<_>>(),
        "picks": t.picks.iter().map(|p| json!({ "id": p.id, "name": p.name })).collect::<Vec<_>>(),
        "talk": talk(&t.talk),
    })
}

fn talk(t: &CardTalkRow) -> Value {
    json!({ "thread": t.thread, "state": t.state, "text": t.text, "at": t.at })
}

fn done_row(d: &DoneRow) -> Value {
    json!({ "id": d.id, "at": d.at, "line": d.line, "word": d.word, "said": d.said, "undo": d.undo, "talk": talk(&d.talk) })
}

fn note(n: &MindNoteRow) -> Value {
    json!({ "id": n.id, "text": n.text, "why": n.why })
}

pub fn page(m: &MindPage) -> Value {
    json!({
        "things": m.things.iter().map(thing).collect::<Vec<_>>(),
        "missing": m.missing.iter().map(thing).collect::<Vec<_>>(),
        "thoughts": m.thoughts.iter().map(|t| json!({ "at": t.at, "text": t.text, "came": t.came, "thread": t.thread })).collect::<Vec<_>>(),
        "guesses": m.guesses.iter().map(note).collect::<Vec<_>>(),
        "told": m.told.iter().map(note).collect::<Vec<_>>(),
        "how": m.how, "model": m.model,
    })
}

/// The Mind page. A box from before it has none: that is an error to say.
#[tauri::command]
pub async fn mind(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| Ok(page(&sprite.mind()?))).await
}

/// The person's word on a thing. Answers with the thread it goes on in, or
/// an empty one.
#[tauri::command]
pub async fn mind_answer(app: tauri::State<'_, App>, id: String, word: String, picked: Vec<String>) -> Result<String, String> {
    off(&app, move |sprite| sprite.answer_mind(id, word, picked)).await
}

/// What the person answered or put away today; nothing from a box that does
/// not keep it yet.
#[tauri::command]
pub async fn done(app: tauri::State<'_, App>) -> Result<Vec<Value>, String> {
    off(&app, |sprite| Ok(sprite.done_today().unwrap_or_default().iter().map(done_row).collect())).await
}

/// Take one of those back: it asks again.
#[tauri::command]
pub async fn done_undo(app: tauri::State<'_, App>, id: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.undo_done(id).map(|_| ())).await
}

/// Off the page: until tomorrow morning with `later`, or for good.
#[tauri::command]
pub async fn mind_leave(app: tauri::State<'_, App>, id: String, later: bool) -> Result<Value, String> {
    off(&app, move |sprite| {
        Ok(page(&if later { sprite.later_mind(id)? } else { sprite.put_away_mind(id)? }))
    })
    .await
}

/// What is still to do, the soonest first and what has no day last.
#[tauri::command]
pub async fn tasks(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| {
        let mut todo = sprite.todo()?;
        todo.sort_by_key(|t| (t.due_at == 0, t.due_at));
        let rows: Vec<Value> = todo
            .into_iter()
            .map(|t| json!({ "id": t.id, "kind": t.kind, "title": t.title, "due_at": t.due_at, "every": t.every }))
            .collect();
        Ok(json!({ "tasks": rows }))
    })
    .await
}

/// How pressing a goal is: the ones that are behind or over come first.
fn rank(state: &str) -> u8 {
    match state {
        "over" | "behind" => 0,
        "on_track" => 1,
        "met" => 2,
        _ => 3,
    }
}

fn goal_row(g: &GoalRow) -> Value {
    json!({ "id": g.id, "title": g.title, "per": g.per, "target": g.target, "at_most": g.at_most, "value": g.value, "state": g.state })
}

fn goal_page(p: &GoalPage) -> Value {
    json!({
        "goal": goal_row(&p.goal), "why": p.why, "from": p.from, "until": p.until, "more": p.more,
        "counted": p.counted.iter().map(|c| json!({ "title": c.title, "day": c.day, "figure": c.figure })).collect::<Vec<_>>(),
        "before": p.before.iter().map(|b| json!({ "from": b.from, "value": b.value, "held": b.held })).collect::<Vec<_>>(),
    })
}

/// The goals, the one furthest behind first.
#[tauri::command]
pub async fn goals(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| {
        let mut all = sprite.goals()?;
        all.sort_by(|a, b| {
            let share = |g: &GoalRow| if g.target > 0.0 { g.value / g.target } else { 1.0 };
            // Behind: the least done first. Over: the most over first.
            let within = if a.at_most {
                share(b).total_cmp(&share(a))
            } else {
                share(a).total_cmp(&share(b))
            };
            rank(&a.state).cmp(&rank(&b.state)).then(within)
        });
        Ok(json!({ "goals": all.iter().map(goal_row).collect::<Vec<_>>() }))
    })
    .await
}

/// Why one goal stands as it does.
#[tauri::command]
pub async fn goal(app: tauri::State<'_, App>, id: String) -> Result<Value, String> {
    off(&app, move |sprite| Ok(goal_page(&sprite.goal(id)?))).await
}

/// Hold to another number from now on.
#[tauri::command]
pub async fn goal_set(app: tauri::State<'_, App>, id: String, target: f64) -> Result<Value, String> {
    off(&app, move |sprite| Ok(goal_page(&sprite.set_goal(id, target)?))).await
}

#[tauri::command]
pub async fn goal_stop(app: tauri::State<'_, App>, id: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.stop_goal(id)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: &str) -> MindRow {
        MindRow {
            id: id.into(),
            line: "A parcel is at the door".into(),
            ..Default::default()
        }
    }

    #[test]
    fn a_thing_asks_when_it_has_words_or_picks_or_waits_for_an_answer() {
        assert!(!asks(&row("w1")));
        assert!(asks(&MindRow {
            choices: vec!["yes".into()],
            ..row("w1")
        }));
        assert!(asks(&MindRow {
            own: true,
            next: "Waiting for your answer".into(),
            ..row("mnd1")
        }));
        // A workflow's question in the same words is not a matter of its own.
        assert!(!asks(&MindRow {
            next: "Waiting for your answer".into(),
            ..row("w1")
        }));
        let shown = thing(&MindRow {
            choices: vec!["yes".into()],
            ..row("w1")
        });
        assert_eq!((shown["asks"].clone(), shown["picture"].clone()), (json!(true), json!(false)));
    }

    #[test]
    fn goals_that_are_behind_come_before_those_on_track() {
        assert!(rank("behind") < rank("on_track") && rank("over") < rank("on_track"));
        assert!(rank("on_track") < rank("met") && rank("met") < rank("unknown"));
    }
}
