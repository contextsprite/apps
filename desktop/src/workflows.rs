//! Workflows on the box.

use crate::{App, off};
use serde_json::{Value, json};

// The diagram in the shape the box sends it, which is what the page draws:
// the start box as [x, y, w, h], a line as [kind, text], a point as [x, y].
// A workflow listed without its detail has an empty one. A macro for the
// same reason as `row!`.
macro_rules! graph {
    ($g:expr) => {{
        let g = $g;
        json!({
            "width": g.width, "height": g.height, "start": g.start,
            "start_box": [g.start_x, g.start_y, g.start_w, g.start_h],
            "nodes": g.nodes.into_iter().map(|n| json!({
                "id": n.id, "kind": n.kind, "title": n.title, "waits": n.waits,
                "lines": n.lines.into_iter().map(|l| json!([l.kind, l.text])).collect::<Vec<_>>(),
                "x": n.x, "y": n.y, "w": n.w, "h": n.h, "live": n.live,
            })).collect::<Vec<_>>(),
            "edges": g.edges.into_iter().map(|e| json!({
                "from": e.from, "to": e.to, "kind": e.kind, "label": e.label,
                "points": e.points.into_iter().map(|p| json!([p.x, p.y])).collect::<Vec<_>>(),
                "lx": e.lx, "ly": e.ly, "lw": e.lw, "lh": e.lh, "stub": e.stub,
            })).collect::<Vec<_>>(),
        })
    }};
}

// The core does not give the row's type a name outside itself, so this is
// a macro where a function would do.
macro_rules! row {
    ($w:expr) => {{
        let w = $w;
        json!({
        "id": w.id, "name": w.name, "enabled": w.enabled, "version": w.version, "runs": w.runs, "active": w.active,
        "written_by": w.written_by, "waiting": w.waiting, "on_demand": w.on_demand, "needs_model": w.needs_model,
        "needs_yes": w.needs_yes,
        "lines": w.lines.into_iter().map(|l| json!({ "kind": l.kind, "text": l.text, "depth": l.depth })).collect::<Vec<_>>(),
        "graph": graph!(w.graph),
        "recent": w.recent.into_iter().map(|r| json!({
            "id": r.id, "started_by": r.started_by, "started_at": r.started_at, "ended_at": r.ended_at,
            "outcome": r.outcome, "state": r.state, "question": r.question,
            "steps": r.steps.into_iter().map(|s| json!({ "at": s.at, "text": s.text })).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
    })
    }};
}

#[tauri::command]
pub async fn workflows(app: tauri::State<'_, App>) -> Result<Vec<Value>, String> {
    off(&app, |sprite| Ok(sprite.workflows()?.into_iter().map(|w| row!(w)).collect())).await
}

/// One workflow in words, with its latest runs.
#[tauri::command]
pub async fn workflow(app: tauri::State<'_, App>, id: String) -> Result<Value, String> {
    off(&app, move |sprite| sprite.workflow(id).map(|w| row!(w))).await
}

#[tauri::command]
pub async fn enable_workflow(app: tauri::State<'_, App>, id: String, enabled: bool) -> Result<Value, String> {
    off(&app, move |sprite| sprite.enable_workflow(id, enabled).map(|w| row!(w))).await
}

#[tauri::command]
pub async fn run_workflow(app: tauri::State<'_, App>, id: String) -> Result<Value, String> {
    off(&app, move |sprite| sprite.run_workflow(id).map(|w| row!(w))).await
}
