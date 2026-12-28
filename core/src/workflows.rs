//! Workflows as the app shows them.
//!
//! The box runs a workflow as a statechart an assistant wrote. For each
//! one it sends the workflow in words and its diagram already laid out:
//! boxes, arrows and labels with their places. The app draws that on a
//! canvas the person can zoom and pan, so nothing here works out a layout.

use serde::Deserialize;
use sprite_proto::{RunReply, WfRun, WorkflowChange, WorkflowInfo, Zone};

use crate::{Result, Sprite, client_of};

/// A workflow that comes with the box and is not on yet, or is there in
/// another version.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ReadyRow {
    pub id: String,
    pub name: String,
    pub about: String,
    /// What to do first, such as "Connect your bank"; empty: it can be on now.
    pub missing: String,
    /// It would take the place of the person's own of the same name.
    pub replaces: bool,
}

/// A line of the workflow in words. `kind` picks its picture; `depth` is
/// 0 for a state and 1 for what belongs to it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FlowLine {
    pub kind: String,
    pub text: String,
    pub depth: u8,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct FlowPoint {
    pub x: f64,
    pub y: f64,
}

/// One line inside a state's box: a picture, or none, and words.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FlowNodeLine {
    pub kind: String,
    pub text: String,
}

/// A state's box.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct FlowNode {
    pub id: String,
    /// `wait`, `poll`, `gate`, `think`, `action` or `end`.
    pub kind: String,
    pub title: String,
    pub waits: String,
    pub lines: Vec<FlowNodeLine>,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// How many runs are in this state now.
    pub live: u32,
}

/// An arrow from one state to another, with its label.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct FlowEdge {
    pub from: String,
    pub to: String,
    /// `item`, `reply`, `time`, `timer`, `check`, `always`, `yes`, `no`,
    /// `stale` or `think`.
    pub kind: String,
    /// A line that starts with ⚡ is something done on the way.
    pub label: Vec<String>,
    /// The curve: a start point, then three points for each bend.
    pub points: Vec<FlowPoint>,
    /// The middle of the label, and its size.
    pub lx: f64,
    pub ly: f64,
    pub lw: f64,
    pub lh: f64,
    /// The arrow stops at a small end mark of its own.
    pub stub: bool,
}

/// The diagram, laid out by the box. Everything inside a box or a label
/// sits on a grid of 8: pictures at 16 from the left, words at 40, a
/// line every 16.
#[derive(Debug, Clone, PartialEq, Default, uniffi::Record)]
pub struct FlowGraph {
    pub width: f64,
    pub height: f64,
    /// The "starts" box: its lines and where it sits.
    pub start: Vec<String>,
    pub start_x: f64,
    pub start_y: f64,
    pub start_w: f64,
    pub start_h: f64,
    pub nodes: Vec<FlowNode>,
    pub edges: Vec<FlowEdge>,
}

/// The diagram as the box sends it.
#[derive(Deserialize)]
struct WireGraph {
    width: f64,
    height: f64,
    start: Vec<String>,
    start_box: (f64, f64, f64, f64),
    nodes: Vec<WireNode>,
    edges: Vec<WireEdge>,
}

#[derive(Deserialize)]
struct WireNode {
    id: String,
    kind: String,
    title: String,
    waits: String,
    lines: Vec<(String, String)>,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    live: u32,
}

#[derive(Deserialize)]
struct WireEdge {
    from: String,
    to: String,
    kind: String,
    label: Vec<String>,
    points: Vec<(f64, f64)>,
    lx: f64,
    ly: f64,
    lw: f64,
    lh: f64,
    #[serde(default)]
    stub: bool,
}

fn graph(wire: serde_json::Value) -> FlowGraph {
    let Ok(g) = serde_json::from_value::<WireGraph>(wire) else {
        return FlowGraph::default();
    };
    FlowGraph {
        width: g.width,
        height: g.height,
        start: g.start,
        start_x: g.start_box.0,
        start_y: g.start_box.1,
        start_w: g.start_box.2,
        start_h: g.start_box.3,
        nodes: g
            .nodes
            .into_iter()
            .map(|n| FlowNode {
                id: n.id,
                kind: n.kind,
                title: n.title,
                waits: n.waits,
                lines: n.lines.into_iter().map(|(kind, text)| FlowNodeLine { kind, text }).collect(),
                x: n.x,
                y: n.y,
                w: n.w,
                h: n.h,
                live: n.live,
            })
            .collect(),
        edges: g
            .edges
            .into_iter()
            .map(|e| FlowEdge {
                from: e.from,
                to: e.to,
                kind: e.kind,
                label: e.label,
                points: e.points.into_iter().map(|(x, y)| FlowPoint { x, y }).collect(),
                lx: e.lx,
                ly: e.ly,
                lw: e.lw,
                lh: e.lh,
                stub: e.stub,
            })
            .collect(),
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RunStepRow {
    pub at: u64,
    pub text: String,
}

/// Something a run remembers.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RunVar {
    pub name: String,
    pub value: String,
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
    /// The state it is in, in words; empty once ended.
    pub state: String,
    /// When it next does something by itself; 0 when no time is set.
    pub wake_at: u64,
    /// The version of the workflow it follows.
    pub version: u32,
    /// The question it waits on an answer to; empty when it asked none.
    pub question: String,
    /// The words the person can answer with now.
    pub choices: Vec<String>,
    pub vars: Vec<RunVar>,
    pub steps: Vec<RunStepRow>,
}

#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct WorkflowRow {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub version: u32,
    pub runs: u64,
    pub active: u64,
    /// The assistant that wrote it; empty when no assistant did.
    pub written_by: String,
    /// An assistant wrote it and the person has not said yes: it is off.
    pub waiting: bool,
    /// While waiting: the id of the workflow it would take the place of.
    pub replaces: String,
    /// The rest is only filled in by `workflow`.
    pub lines: Vec<FlowLine>,
    pub graph: FlowGraph,
    /// The person can start a run of it whenever they like.
    pub on_demand: bool,
    /// What in it needs a model on the box; empty when nothing does.
    pub needs_model: Vec<String>,
    /// Of the latest `looked_at` items of the type that starts it, how
    /// many it would have started on, and up to five of their titles.
    pub would_start: Vec<String>,
    pub would_start_count: u64,
    pub looked_at: u64,
    /// While it waits: why it needs the person's yes.
    pub needs_yes: Vec<String>,
    /// Newest first.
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
    /// The run to answer, and the words to answer with; empty when it
    /// asks for no answer.
    pub run: String,
    pub choices: Vec<String>,
    /// The box found a newer version of itself; it is installed from
    /// "Your box".
    pub about_update: bool,
    /// A picture to show with it, as the id of a file on the box; empty
    /// when it has none.
    pub picture: String,
    /// Whether the person can say how useful it was (`answer_notice`);
    /// false from a box too old to be told.
    pub judged: bool,
    /// What they said: `useful`, `later`, `less`, or empty.
    pub answer: String,
}

/// A place on a card's map.
#[derive(Debug, Clone, uniffi::Record)]
pub struct MapPoint {
    pub lat: f64,
    pub lon: f64,
}

/// A place marked on a card's map.
#[derive(Debug, Clone, uniffi::Record)]
pub struct MapMark {
    pub lat: f64,
    pub lon: f64,
    pub label: String,
    /// What it is, such as `accident` or `slow`; empty for a plain place.
    pub kind: String,
}

/// One line of a card's part: "09:30", "Dentist", "Main street", "€40".
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CardLine {
    /// What stands in front, such as a time or a day; may be empty.
    pub lead: String,
    pub title: String,
    pub detail: String,
    /// What stands at the end, such as an amount; may be empty.
    pub figure: String,
}

/// A part of a card that is a page, such as "This week".
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CardPart {
    pub title: String,
    pub lines: Vec<CardLine>,
    /// What to say when there are no lines.
    pub empty: String,
    /// The source that brought it; empty for the workflow's own.
    pub source: String,
}

/// What a workflow shows on the dashboard.
#[derive(Debug, Clone, uniffi::Record)]
pub struct CardRow {
    pub workflow_id: String,
    /// What the card is, such as "Leave on time".
    pub name: String,
    pub headline: String,
    pub text: String,
    /// About something that needs the person now.
    pub urgent: bool,
    /// When it was last shown, in seconds since 1970.
    pub at: u64,
    /// The run to answer and the words to answer with; empty when it
    /// asks for no answer.
    pub run: String,
    pub choices: Vec<String>,
    /// The route to draw, as its points in order; empty for no route.
    pub route: Vec<MapPoint>,
    /// What to call the route's two ends; either may be empty.
    pub route_from: String,
    pub route_to: String,
    pub marks: Vec<MapMark>,
    /// Its parts, for a card that is a page; `text` then says the same
    /// in plain lines and is not shown beside them.
    pub parts: Vec<CardPart>,
}

/// A line as route services encode it (Google's polyline format).
pub fn decode_line(text: &str, precision: u32) -> Vec<MapPoint> {
    let factor = 10f64.powi(precision.min(9) as i32);
    let bytes = text.as_bytes();
    let (mut at, mut lat, mut lon) = (0, 0i64, 0i64);
    let mut out = Vec::new();
    while at < bytes.len() {
        let mut pair = [0i64; 2];
        for value in &mut pair {
            let (mut shift, mut result) = (0u32, 0i64);
            loop {
                let Some(&byte) = bytes.get(at) else { return out };
                at += 1;
                let b = byte as i64 - 63;
                if !(0..64).contains(&b) || shift > 60 {
                    return out;
                }
                result |= (b & 0x1f) << shift;
                shift += 5;
                if b < 0x20 {
                    break;
                }
            }
            *value = if result & 1 == 1 { !(result >> 1) } else { result >> 1 };
        }
        lat += pair[0];
        lon += pair[1];
        let point = MapPoint {
            lat: lat as f64 / factor,
            lon: lon as f64 / factor,
        };
        if point.lat.abs() > 90.0 || point.lon.abs() > 180.0 {
            return Vec::new();
        }
        out.push(point);
    }
    out
}

/// `WAIT_PAID` is "Wait paid".
fn title(id: &str) -> String {
    let s = id.replace('_', " ").to_lowercase();
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

fn show(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn run_row(r: WfRun) -> RunRow {
    RunRow {
        id: r.id,
        started_by: r.started_by,
        started_at: r.started_at,
        ended_at: r.ended_at,
        outcome: r.outcome,
        state: title(&r.state),
        wake_at: r.wake_at,
        version: r.version,
        question: r.question,
        choices: r.choices,
        vars: r
            .vars
            .iter()
            .map(|(name, value)| RunVar {
                name: name.replace(['_', '.'], " "),
                value: show(value),
            })
            .collect(),
        steps: r.steps.into_iter().map(|s| RunStepRow { at: s.at, text: s.text }).collect(),
    }
}

fn row(info: WorkflowInfo) -> WorkflowRow {
    WorkflowRow {
        id: info.id,
        name: info.name,
        enabled: info.enabled,
        version: info.version,
        runs: info.runs,
        active: info.active,
        written_by: info.written_by,
        waiting: info.waiting,
        replaces: info.replaces,
        lines: info
            .lines
            .into_iter()
            .map(|l| FlowLine {
                kind: l.kind,
                text: l.text,
                depth: l.depth,
            })
            .collect(),
        graph: graph(info.graph),
        on_demand: info.on_demand,
        needs_model: info.needs_model,
        would_start: info.would_start,
        would_start_count: info.would_start_count,
        looked_at: info.looked_at,
        needs_yes: info.needs_yes,
        recent: info.recent.into_iter().map(run_row).collect(),
    }
}

#[uniffi::export]
impl Sprite {
    pub fn workflows(&self) -> Result<Vec<WorkflowRow>> {
        let inner = self.lock();
        let list: Vec<WorkflowInfo> = client_of(&inner)?.get("/v1/workflows")?;
        Ok(list.into_iter().map(row).collect())
    }

    /// One workflow in words, as a diagram, and with its latest runs.
    pub fn workflow(&self, id: String) -> Result<WorkflowRow> {
        let inner = self.lock();
        Ok(row(client_of(&inner)?.get(&format!("/v1/workflows/{id}"))?))
    }

    /// Switch a workflow on or off. Off, the runs it has under way stop.
    /// On is also the person's yes to a workflow an assistant wrote.
    pub fn enable_workflow(&self, id: String, enabled: bool) -> Result<WorkflowRow> {
        let change = WorkflowChange {
            enabled: Some(enabled),
            ..Default::default()
        };
        let inner = self.lock();
        Ok(row(client_of(&inner)?.post(&format!("/v1/workflows/{id}"), &change)?))
    }

    /// Start a run of a workflow now, without waiting for its time. Its
    /// schedule stays as it is. Only for one that says `on_demand`.
    pub fn run_workflow(&self, id: String) -> Result<WorkflowRow> {
        let change = WorkflowChange {
            run: Some(true),
            ..Default::default()
        };
        let inner = self.lock();
        Ok(row(client_of(&inner)?.post(&format!("/v1/workflows/{id}"), &change)?))
    }

    pub fn remove_workflow(&self, id: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.delete(&format!("/v1/workflows/{id}"))?;
        Ok(())
    }

    /// The workflows the box can offer. A box from before them has none:
    /// asking is then an error.
    pub fn ready_workflows(&self) -> Result<Vec<ReadyRow>> {
        let inner = self.lock();
        let all: Vec<sprite_proto::ReadyWorkflow> = client_of(&inner)?.get("/v1/workflows/ready")?;
        Ok(all
            .into_iter()
            .map(|r| ReadyRow {
                id: r.id,
                name: r.name,
                about: r.about,
                missing: r.missing,
                replaces: !r.replaces.is_empty(),
            })
            .collect())
    }

    pub fn turn_on_ready(&self, id: String) -> Result<()> {
        let inner = self.lock();
        let _: WorkflowInfo = client_of(&inner)?.post(&format!("/v1/workflows/ready/{id}"), &serde_json::json!({}))?;
        Ok(())
    }

    /// Answer a run: yes or no to its question, or one of the words its
    /// message offered.
    pub fn reply_run(&self, run: String, word: String) -> Result<RunRow> {
        let inner = self.lock();
        Ok(run_row(client_of(&inner)?.post(&format!("/v1/runs/{run}/reply"), &RunReply { word, ..Default::default() })?))
    }

    /// Tell the box what time zone this phone is in, in minutes east of
    /// UTC: what "every day at 09:00" means there.
    pub fn set_zone(&self, utc_offset_min: i32) -> Result<()> {
        let inner = self.lock();
        let _: Zone = client_of(&inner)?.put("/v1/zone", &Zone { utc_offset_min })?;
        Ok(())
    }

    /// What this person's workflows show on the dashboard now: what
    /// needs them first, then the newest.
    pub fn cards(&self) -> Result<Vec<CardRow>> {
        let inner = self.lock();
        let list: Vec<sprite_proto::Card> = client_of(&inner)?.get("/v1/cards")?;
        Ok(list
            .into_iter()
            .map(|c| {
                let map = c.map.unwrap_or_default();
                CardRow {
                    workflow_id: c.workflow_id,
                    name: c.name,
                    headline: c.headline,
                    text: c.text,
                    urgent: c.urgent,
                    at: c.at,
                    run: c.run,
                    choices: c.choices,
                    route: decode_line(&map.line, map.precision),
                    route_from: map.from,
                    route_to: map.to,
                    marks: map
                        .marks
                        .into_iter()
                        .map(|m| MapMark {
                            lat: m.lat,
                            lon: m.lon,
                            label: m.label,
                            kind: m.kind,
                        })
                        .collect(),
                    parts: c
                        .sections
                        .into_iter()
                        .map(|s| CardPart {
                            title: s.title,
                            lines: s
                                .rows
                                .into_iter()
                                .map(|r| CardLine {
                                    lead: r.lead,
                                    title: r.title,
                                    detail: r.detail,
                                    figure: r.figure,
                                })
                                .collect(),
                            empty: s.empty,
                            source: s.source,
                        })
                        .collect(),
                }
            })
            .collect())
    }

    /// The person is done with a notice: it leaves their dashboard.
    pub fn notice_done(&self, seq: u64) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.delete(&format!("/v1/notices/{seq}"))?;
        Ok(())
    }

    /// The person says how useful a notice was: `useful`, `later` (away
    /// until tomorrow) or `less` (away, and less like it).
    pub fn answer_notice(&self, seq: u64, answer: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.post(&format!("/v1/notices/{seq}/answer"), &sprite_proto::NoticeAnswer { answer })?;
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
                about_update: n.by == "update",
                run: n.run,
                choices: n.choices,
                picture: n.picture,
                judged: n.judged,
                answer: n.answer,
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_route_line_is_decoded_to_its_points() {
        // Google's own example, at precision 5.
        let points = decode_line("_p~iF~ps|U_ulLnnqC_mqNvxq`@", 5);
        let pairs: Vec<(f64, f64)> = points.iter().map(|p| (p.lat, p.lon)).collect();
        assert_eq!(pairs, vec![(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]);
        assert!(decode_line("", 7).is_empty());
        assert!(decode_line("not a line \u{1}", 7).len() <= 2);
    }
    use serde_json::json;

    #[test]
    fn the_diagram_and_a_run_come_through() {
        let wire = json!({
            "name": "At the gym", "width": 400.0, "height": 300.0,
            "start": ["Starts when a location item comes in"], "start_box": [10.0, 40.0, 380.0, 64.0],
            "nodes": [{ "id": "THERE", "kind": "wait", "title": "There", "waits": "waits for location",
                "lines": [["tell", "Tell you: “You're at ‹place›”"], ["", "and more"]], "x": 80.0, "y": 170.0, "w": 240.0, "h": 120.0, "live": 1 }],
            "edges": [{ "from": "THERE", "to": "END", "kind": "reply", "label": ["you answer “done”", "⚡ keep a note"],
                "points": [[200.0, 290.0], [200.0, 300.0], [210.0, 310.0], [220.0, 320.0]], "lx": 200.0, "ly": 300.0, "lw": 120.0, "lh": 48.0, "stub": true }],
        });
        let g = graph(wire);
        assert_eq!((g.width, g.start_w, g.nodes.len(), g.edges.len()), (400.0, 380.0, 1, 1));
        assert_eq!(
            (g.nodes[0].lines[0].kind.as_str(), g.nodes[0].lines[1].text.as_str(), g.nodes[0].live),
            ("tell", "and more", 1)
        );
        assert_eq!((g.edges[0].points.len(), g.edges[0].points[3].y, g.edges[0].stub), (4, 320.0, true));
        // A graph the app cannot read draws nothing, and breaks nothing.
        assert_eq!(graph(json!({ "boxes": [] })), FlowGraph::default());

        let run: WfRun = serde_json::from_value(json!({
            "id": "run_1", "workflow_id": "wf_1", "started_by": "Arrived at Gym", "started_at": 5, "state": "WAIT_PAID",
            "version": 2, "vars": { "trip.leave_by": "18:00", "amount": 82.4 }, "question": "Still pay it?", "choices": ["yes", "no"],
        }))
        .unwrap();
        let row = run_row(run);
        assert_eq!((row.state.as_str(), row.version, row.question.as_str()), ("Wait paid", 2, "Still pay it?"));
        assert!(row.vars.contains(&RunVar {
            name: "trip leave by".into(),
            value: "18:00".into()
        }));
        assert!(row.vars.contains(&RunVar {
            name: "amount".into(),
            value: "82.4".into()
        }));
    }
}

/// A card's section as the app draws it.
pub(crate) fn card_part(s: sprite_proto::CardSection) -> CardPart {
    CardPart {
        title: s.title,
        lines: s
            .rows
            .into_iter()
            .map(|r| CardLine {
                lead: r.lead,
                title: r.title,
                detail: r.detail,
                figure: r.figure,
            })
            .collect(),
        empty: s.empty,
        source: s.source,
    }
}
