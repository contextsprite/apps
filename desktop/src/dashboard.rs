//! The dashboard: what the box shows today and what waits for the person.

use std::collections::VecDeque;
use std::sync::Mutex;

use serde_json::{Value, json};
use sprite_core::CardPart;
use tauri::http::{Response, StatusCode, header};

use crate::{App, off};

/// A part of a card, here and under an answer in Chat.
pub fn part(p: &CardPart) -> Value {
    json!({
        "title": p.title, "empty": p.empty,
        "lines": p.lines.iter().map(|l| json!({ "lead": l.lead, "title": l.title, "detail": l.detail, "figure": l.figure })).collect::<Vec<_>>(),
    })
}

/// Everything the dashboard shows, in one answer. The cards decide whether
/// the box was reached; a part an older box does not have comes back empty.
#[tauri::command]
pub async fn dashboard(app: tauri::State<'_, App>) -> Result<Value, String> {
    off(&app, |sprite| {
        let cards = sprite.cards()?;
        // The soonest first, so the top of the list is what is most pressing; no date goes last.
        let mut todo = sprite.todo().unwrap_or_default();
        todo.sort_by_key(|t| (t.due_at == 0, t.due_at));
        Ok(json!({
            "cards": cards.into_iter().map(|c| json!({
                "workflow_id": c.workflow_id, "name": c.name, "headline": c.headline, "text": c.text,
                "urgent": c.urgent, "at": c.at, "run": c.run, "choices": c.choices,
                "parts": c.parts.iter().map(part).collect::<Vec<_>>(),
            })).collect::<Vec<_>>(),
            // Those that wait, whole, and what came of the ones answered since.
            "approvals": sprite.approvals().unwrap_or_default().iter().map(|a| {
                let mut shown = crate::chat::approval(a);
                shown["at"] = a.asked_at.into();
                shown
            }).collect::<Vec<_>>(),
            "todo": todo.into_iter().map(|t| json!({
                "id": t.id, "kind": t.kind, "title": t.title, "due_at": t.due_at, "every": t.every,
            })).collect::<Vec<_>>(),
            "goals": sprite.goals().unwrap_or_default().into_iter().map(|g| json!({
                "id": g.id, "title": g.title, "per": g.per, "target": g.target, "at_most": g.at_most, "value": g.value, "state": g.state,
            })).collect::<Vec<_>>(),
            "notices": sprite.notices(8).unwrap_or_default().into_iter().map(|n| json!({
                "seq": n.seq, "at": n.at, "title": n.title, "text": n.text,
            })).collect::<Vec<_>>(),
            "views": sprite.views().unwrap_or_default().into_iter().map(|v| json!({
                "id": v.id, "title": v.title, "about": v.about, "updated_at": v.updated_at,
            })).collect::<Vec<_>>(),
        }))
    })
    .await
}

#[tauri::command]
pub async fn todo_done(app: tauri::State<'_, App>, id: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.todo_done(id)).await
}

/// Answer a card that asks, with one of its words.
#[tauri::command]
pub async fn reply_run(app: tauri::State<'_, App>, run: String, word: String) -> Result<(), String> {
    off(&app, move |sprite| sprite.reply_run(run, word).map(|_| ())).await
}

/// The scheme a drawn page is read from, inside a frame in the window. A page
/// in the window itself would be held to the window's policy, which allows no
/// inline styles, and every page carries its styles inline.
pub const PAGE_SCHEME: &str = "sprite-page";

/// What a page may do: its own styles and the pictures inside it. It runs no
/// script and reaches nothing, whatever the page says about itself.
const PAGE_POLICY: &str = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; sandbox";

/// How many drawn pages are held: one more than can be in flight while the
/// person presses "Draw again" is enough, and none is written down.
const PAGES_HELD: usize = 4;

/// The pages drawn last, each under a number used once.
#[derive(Default)]
pub struct Pages(Mutex<(u64, VecDeque<(u64, String)>)>);

impl Pages {
    fn hold(&self, html: String) -> u64 {
        let mut held = self.0.lock().unwrap();
        held.0 += 1;
        let number = held.0;
        held.1.push_back((number, html));
        if held.1.len() > PAGES_HELD {
            held.1.pop_front();
        }
        number
    }

    /// The answer to a request for `/<number>`.
    pub fn answer(&self, path: &str) -> Response<Vec<u8>> {
        let html = path.trim_start_matches('/').parse::<u64>().ok().and_then(|number| {
            let held = self.0.lock().unwrap();
            held.1.iter().find(|(n, _)| *n == number).map(|(_, html)| html.clone())
        });
        let mut answer = Response::new(html.clone().unwrap_or_default().into_bytes());
        if html.is_none() {
            *answer.status_mut() = StatusCode::NOT_FOUND;
        }
        let headers = answer.headers_mut();
        headers.insert(header::CONTENT_TYPE, header::HeaderValue::from_static("text/html; charset=utf-8"));
        headers.insert(header::CONTENT_SECURITY_POLICY, header::HeaderValue::from_static(PAGE_POLICY));
        headers.insert(header::CACHE_CONTROL, header::HeaderValue::from_static("no-store"));
        answer
    }
}

/// Whether the page's body has a script of its own. The box puts one in every
/// page's head, with the data; only one in the body draws anything.
fn drawn_by_script(html: &str) -> bool {
    let html = html.to_ascii_lowercase();
    html.split_once("</head>").map_or(html.as_str(), |(_, body)| body).contains("<script")
}

/// A view drawn now: the number to read it under from `PAGE_SCHEME`, and
/// whether part of it needs a script, which does not run here.
#[tauri::command]
pub async fn view_page(app: tauri::State<'_, App>, pages: tauri::State<'_, Pages>, id: String) -> Result<Value, String> {
    let html = off(&app, move |sprite| sprite.view_page(id)).await?;
    let scripted = drawn_by_script(&html);
    Ok(json!({ "page": pages.hold(html).to_string(), "scripted": scripted }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_is_served_under_its_own_policy_and_only_the_last_few_are_held() {
        let pages = Pages::default();
        let first = pages.hold("<p>one</p>".into());
        let answer = pages.answer(&format!("/{first}"));
        assert_eq!((answer.status(), answer.body().as_slice()), (StatusCode::OK, b"<p>one</p>".as_slice()));
        let policy = answer.headers()[header::CONTENT_SECURITY_POLICY].to_str().unwrap();
        assert!(policy.contains("default-src 'none'") && policy.contains("style-src 'unsafe-inline'") && !policy.contains("script-src"));

        for _ in 0..PAGES_HELD {
            pages.hold("<p>later</p>".into());
        }
        for gone in [format!("/{first}"), "/".into(), "/../1".into(), "/99".into()] {
            let answer = pages.answer(&gone);
            assert!(answer.status() == StatusCode::NOT_FOUND && answer.body().is_empty(), "{gone}");
        }
    }

    #[test]
    fn only_a_script_in_the_body_draws() {
        assert!(!drawn_by_script("<head><script>window.sprite = {};</script></head><body><p>Hi</p></body>"));
        assert!(drawn_by_script("<head></head><body><SCRIPT>draw()</SCRIPT></body>"));
    }
}
