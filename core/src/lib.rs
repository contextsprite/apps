//! The shared core of the Sprite apps.
//!
//! Everything that is easy to get subtly wrong lives here once and is bound
//! to Swift and Kotlin with UniFFI: pairing, the pinned and signed `/v1/`
//! connection, and notes that are edited offline and merge with what the
//! box, other devices and agents wrote.
//!
//! The apps keep their secrets (the device's signing key, the person's data
//! key, the household key and the lease) in the platform's key store through
//! [`SecretStore`]; everything else is in the app's own folder.

mod backup;
mod browser;
pub mod call;
mod client;
mod devices;
pub mod held;
pub use browser::{BrowserHistoryRow, BrowserStepRow};
pub use devices::{CarriedSprite, DeviceRow, JoinCodeRow, JoinWait, SECRET_PERSON};
mod lease;
mod lines;
mod local;
mod memory;
mod mind;
pub mod note_host;
mod people;
mod workflows;

pub use lease::{LeaseOutcome, SharedFile, answer_lease, answer_lease_unwoken, answer_run, notice_text, share_to_chat};
pub use mind::{CardTalkRow, DoneRow, MindNoteRow, MindPage, MindRow, MindStepRow, PickRow, ThoughtRow};
pub use workflows::{CardPart, WorkflowRow};

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use sprite_notes::{BlockKind, Edit, NewBlock, Note, Place};
use sprite_proto::{
    AgentCreated, BoxState, Changes, ClaimLink, ClaimRequest, ClaimResponse, DeviceKey, Info, NewAgent, NoteList, Status, SyncRequest, SyncResponse,
    UnlockRequest, b64, new_id, random_bytes, sha256_hex, short_fingerprint, unb64,
};

use client::Client;
use local::{Index, NoteEntry, Paired};

uniffi::setup_scaffolding!();

const SECRET_DEVICE: &str = "device_key";
const SECRET_DATA: &str = "data_key";
const SECRET_HOUSEHOLD: &str = "household_key";
/// Which box this phone is paired with, where the notification extension
/// can read it: it has no access to the app's folder.
const SECRET_BOX: &str = "box";

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum SpriteError {
    /// The box could not be reached. Edits stay on the phone and sync later.
    #[error("Sprite can't be reached right now: {reason}")]
    Offline { reason: String },
    /// The box restarted and holds no key until this device unlocks it.
    #[error("Sprite is locked")]
    Locked,
    #[error("This phone isn't paired with a Sprite yet")]
    NotPaired,
    #[error("{reason}")]
    Refused { reason: String },
    #[error("{reason}")]
    Invalid { reason: String },
    #[error("Sprite's storage on this device failed: {reason}")]
    Storage { reason: String },
}

impl SpriteError {
    fn invalid(reason: impl Into<String>) -> Self {
        SpriteError::Invalid { reason: reason.into() }
    }
    fn storage(e: impl std::fmt::Display) -> Self {
        SpriteError::Storage { reason: e.to_string() }
    }
}

impl From<sprite_notes::NoteError> for SpriteError {
    fn from(e: sprite_notes::NoteError) -> Self {
        SpriteError::Invalid { reason: e.to_string() }
    }
}

type Result<T> = std::result::Result<T, SpriteError>;

/// Where the app keeps its secrets: the Keychain on iOS, the Keystore on
/// Android, a file for the terminal tool.
#[uniffi::export(with_foreign)]
pub trait SecretStore: Send + Sync {
    fn get(&self, name: String) -> Option<Vec<u8>>;
    fn set(&self, name: String, value: Vec<u8>);
    fn remove(&self, name: String);
}

/// What a claim link or QR code says, to show before claiming.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ClaimPreview {
    /// `host:port`; empty when the box didn't know its own address.
    pub addr: String,
    /// The start of the box key, for the person to compare with the log.
    pub box_key: String,
    pub code: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum LockState {
    Locked,
    Ready,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct BoxStatus {
    pub state: LockState,
    pub box_id: String,
    pub version: String,
    /// Empty while locked.
    pub person_name: String,
    pub role: String,
    /// This device is in but has not been given the keys yet: it joined
    /// while the box was locked, and waits for another device to open it.
    pub needs_keys: bool,
}

/// Something that waits for the person's yes because of an answer.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatWaitRow {
    /// `approval` or `workflow`.
    pub kind: String,
    pub id: String,
}

/// One message of the conversation with the box.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatRow {
    pub seq: u64,
    /// Seconds since 1970, UTC.
    pub at: u64,
    /// The person said it; otherwise the box did.
    pub mine: bool,
    pub text: String,
    /// The box is still working on this answer.
    pub thinking: bool,
    /// The box could not answer; the text says why.
    pub failed: bool,
    /// The person stopped the answer; there is no text.
    pub stopped: bool,
    /// In a few words, what the box is doing or did for this answer.
    pub doing: String,
    pub waits: Vec<ChatWaitRow>,
    /// The files handed over with it.
    pub files: Vec<ChatFileRow>,
    /// What the box laid out under its answer.
    pub cards: Vec<ChatCardRow>,
}

/// A few things laid out under an answer: a title, a main line, and
/// parts of lines as a dashboard card has them.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatCardRow {
    pub title: String,
    pub headline: String,
    pub text: String,
    pub parts: Vec<workflows::CardPart>,
}

/// A file handed to the box in a conversation.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatFileRow {
    pub id: String,
    pub name: String,
    /// What it is, in a word: PDF, CSV, text, photo, voice note.
    pub kind: String,
    /// Its size in bytes.
    pub size: u64,
    /// What the box made of it, in a sentence.
    pub about: String,
    /// For a voice note: what the phone heard said in it.
    pub heard: String,
}

/// A file as it was handed over, to show or play again.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FileBody {
    pub name: String,
    pub kind: String,
    pub data: Vec<u8>,
}

/// The conversation as last read from the box.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatPage {
    /// Oldest first.
    pub messages: Vec<ChatRow>,
    /// The box has a model key; without one it cannot answer.
    pub has_model: bool,
    /// Where to wait from for what comes next: give it to `chat_wait`.
    pub seq: u64,
}

/// A goal and how it stands in the running period.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct GoalRow {
    pub id: String,
    pub title: String,
    /// `day`, `week` or `month`.
    pub per: String,
    pub target: f64,
    pub at_most: bool,
    pub value: f64,
    /// `met`, `on_track`, `behind`, `over` or `unknown`.
    pub state: String,
}

/// Why a goal stands as it does.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct GoalPage {
    pub goal: GoalRow,
    /// How far, how far it should be by now, and what is left.
    pub why: String,
    /// The running period's first and last day, as YYYY-MM-DD.
    pub from: String,
    pub until: String,
    /// What was counted in it, the latest first.
    pub counted: Vec<GoalCountedRow>,
    /// More was counted than is listed.
    pub more: bool,
    /// The periods before it, the latest first.
    pub before: Vec<GoalPeriodRow>,
}

/// One thing that counted towards a goal.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GoalCountedRow {
    pub title: String,
    pub day: String,
    pub figure: String,
}

/// How a goal went in an earlier period.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct GoalPeriodRow {
    pub from: String,
    pub value: f64,
    pub held: bool,
}

fn goal_row(g: sprite_proto::Goal) -> GoalRow {
    GoalRow {
        id: g.id,
        title: g.title,
        per: g.per,
        target: g.target,
        at_most: g.at_most,
        value: g.value,
        state: g.state,
    }
}

fn goal_page(d: sprite_proto::GoalDetail) -> GoalPage {
    GoalPage {
        goal: goal_row(d.goal),
        why: d.why,
        from: d.from,
        until: d.until,
        counted: d
            .counted
            .into_iter()
            .map(|c| GoalCountedRow {
                title: c.title,
                day: c.day,
                figure: c.figure,
            })
            .collect(),
        more: d.more,
        before: d
            .before
            .into_iter()
            .map(|p| GoalPeriodRow {
                from: p.from,
                value: p.value,
                held: p.held,
            })
            .collect(),
    }
}

/// A reminder or chore still to do.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TodoRow {
    pub id: String,
    /// `reminder` or `chore`.
    pub kind: String,
    pub title: String,
    /// 0: no day in particular.
    pub due_at: u64,
    /// How often it comes back, such as `7d`; empty: it does not.
    pub every: String,
}

/// Someone in the phone's address book, to give to the box.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ContactRow {
    pub name: String,
    pub org: String,
    pub emails: Vec<String>,
    pub phones: Vec<String>,
}

/// Something the box read out of a mail for the calendar, for this
/// phone to put there.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CalendarAddRow {
    pub key: String,
    pub title: String,
    /// A day as YYYY-MM-DD, or a moment on the person's clock as YYYY-MM-DDTHH:MM.
    pub start: String,
    /// As `start`; empty when none was given.
    pub end: String,
    pub place: String,
    /// Where it comes from, for the event's notes.
    pub note: String,
}

/// How many contacts the box holds, and since when.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ContactsState {
    pub count: u64,
    pub updated_at: u64,
}

/// A page the person can open, drawn from what the box holds.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ViewRow {
    pub id: String,
    pub title: String,
    pub about: String,
    pub updated_at: u64,
}

fn view_row(v: sprite_proto::ViewInfo) -> ViewRow {
    ViewRow {
        id: v.id,
        title: v.title,
        about: v.about,
        updated_at: v.updated_at,
    }
}

/// A conversation of its own beside the main one.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ThreadRow {
    pub id: String,
    pub title: String,
    /// The box opened it to tell the person something.
    pub by_sprite: bool,
    /// When something was last said in it; seconds since 1970, UTC.
    pub at: u64,
    /// The start of what was last said.
    pub last: String,
    /// The box said something here that has not been read.
    pub unread: bool,
    /// Out of the way: put there, or quiet for a month.
    pub archived: bool,
    /// The thing it was answered on, when it goes on on a card; empty:
    /// it is a conversation.
    pub card: String,
}

/// How the box works by itself, and where that stands.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RoundsRow {
    pub on: bool,
    pub every_hours: u32,
    pub most_a_day: u32,
    pub from_hour: u32,
    pub to_hour: u32,
    /// Kinds whose arrival makes the box look soon, such as `email`.
    pub wake: Vec<String>,
    /// Rounds in the last 24 hours.
    pub today: u64,
    /// When the last one began; 0: never.
    pub last_at: u64,
    pub has_model: bool,
}

/// One round the box made by itself.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DecisionRow {
    pub id: u64,
    pub at: u64,
    /// `time`, `news` or `asked`.
    pub why: String,
    pub found: String,
    pub said: String,
    /// In a few words each, what it did.
    pub steps: Vec<String>,
    /// The thread it told the person in; empty: it told nothing.
    pub thread: String,
    pub failed: bool,
    pub tokens: u64,
}

/// What one kind of work used of one model on one day.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ModelUseRow {
    /// The day, as `2026-12-22`.
    pub day: String,
    /// The kind of work in words: "Conversation", "Workflow".
    pub what: String,
    /// The workflow it was for; empty for other work.
    pub workflow: String,
    pub model: String,
    pub calls: u64,
    pub failed: u64,
    pub tokens_in: u64,
    pub tokens_out: u64,
    /// The part of `tokens_in` read from a cache.
    pub cached: u64,
    pub took_ms: u64,
}

/// One request to the model and how it went.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ModelCallRow {
    pub id: u64,
    pub at: u64,
    pub what: String,
    /// The workflow it was for; empty for other work.
    pub workflow: String,
    pub model: String,
    pub tokens_in: u64,
    pub tokens_out: u64,
    pub cached: u64,
    pub took_ms: u64,
    /// Why the model stopped, in words; empty when it ended as usual.
    pub stop: String,
    pub ok: bool,
    pub error: String,
    /// The tools the model asked for.
    pub tools: Vec<String>,
}

/// One request to the model with what the model answered, as text.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ModelCallDetail {
    pub call: ModelCallRow,
    pub answer: String,
}

/// A graphics processor of the box's machine.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AcceleratorRow {
    pub name: String,
    /// Its own memory in MB; 0 when it does not say.
    pub memory_mb: u64,
}

/// The machine the box runs on.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MachineRow {
    /// The machine's name, or its processor's when it has none.
    pub name: String,
    pub cpu: String,
    pub cores: u32,
    pub memory_mb: u64,
    pub memory_free_mb: u64,
    pub disk_mb: u64,
    pub disk_free_mb: u64,
    pub accelerators: Vec<AcceleratorRow>,
    /// What size of model it could run by itself: `none`, `small` or `large`.
    pub local_models: String,
}

/// A kind of work for the model in words, and the workflow it was for.
fn work(task: &str, step: &str) -> (String, String) {
    if let Some(id) = task.strip_prefix("workflow:") {
        let what = match step {
            "start" => "Workflow, reading what came in",
            "judge" => "Workflow, deciding",
            "think" => "Workflow, thinking",
            _ => "Workflow",
        };
        return (what.into(), id.to_string());
    }
    let what = match task {
        "chat" => "Conversation",
        "ask" => "Ask Sprite",
        "fill" => "Filling a form",
        "round" => "Looking by itself",
        "browse" => "Browser",
        other => other,
    };
    (what.to_string(), String::new())
}

fn model_call_row(c: sprite_proto::ModelCall) -> ModelCallRow {
    let (what, workflow) = work(&c.task, &c.step);
    ModelCallRow {
        id: c.id,
        at: c.at,
        what,
        workflow,
        model: c.model,
        tokens_in: c.tokens_in,
        tokens_out: c.tokens_out,
        cached: c.cached,
        took_ms: c.took_ms,
        stop: match c.stop.as_str() {
            "" | "end_turn" | "tool_use" | "stop" | "tool_calls" => String::new(),
            "max_tokens" | "length" => "Cut off at its longest answer".into(),
            "refusal" => "Refused".into(),
            other => other.to_string(),
        },
        ok: c.ok,
        error: c.error,
        tools: c.tools,
    }
}

/// A model's answer as text: its words, and each tool it asked for with
/// what it gave the tool.
fn answer_text(answer: &str) -> String {
    let Ok(serde_json::Value::Array(blocks)) = serde_json::from_str::<serde_json::Value>(answer) else {
        return answer.to_string();
    };
    let parts: Vec<String> = blocks
        .iter()
        .filter_map(|b| match b["type"].as_str()? {
            "text" => b["text"].as_str().map(str::to_string),
            "tool_use" => Some(format!("{} {}", b["name"].as_str().unwrap_or("tool"), b["input"])),
            _ => None,
        })
        .filter(|p| !p.trim().is_empty())
        .collect();
    parts.join("\n\n")
}

/// What went wrong, as the person chose it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ProblemKind {
    WrongAnswer,
    MissingInformation,
    RefusedOrStuck,
    Slower,
    Other,
}

impl ProblemKind {
    fn to_box(self) -> sprite_proto::ProblemKind {
        use sprite_proto::ProblemKind as K;
        match self {
            Self::WrongAnswer => K::WrongAnswer,
            Self::MissingInformation => K::MissingInformation,
            Self::RefusedOrStuck => K::RefusedOrStuck,
            Self::Slower => K::Slower,
            Self::Other => K::Other,
        }
    }

    fn from_box(kind: sprite_proto::ProblemKind) -> Self {
        use sprite_proto::ProblemKind as K;
        match kind {
            K::WrongAnswer => Self::WrongAnswer,
            K::MissingInformation => Self::MissingInformation,
            K::RefusedOrStuck => Self::RefusedOrStuck,
            K::Slower => Self::Slower,
            K::Other => Self::Other,
        }
    }
}

/// Something the box does differently for a while, on or off.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ExperimentRow {
    /// The name it is switched by.
    pub name: String,
    /// The name for a person to read.
    pub title: String,
    pub on: bool,
}

/// What a report is about, so the app can lead back to it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum ProblemAbout {
    /// Nothing in particular: it was made from a screen.
    Nothing,
    /// An answer in the conversation; an empty thread is the main one.
    Answer { thread: String, seq: u64 },
    /// A run of a workflow.
    Run { id: String },
    /// A request to the model, by its number.
    Call { id: u64 },
}

/// A person's report that something went wrong, as the box keeps it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ProblemRow {
    pub id: u64,
    pub at: u64,
    /// Where in the app it was made: `chat`, `workflow`, `card`, or a screen's name.
    pub place: String,
    pub about: ProblemAbout,
    /// The experiments that were on when it was made, as names to read.
    pub experiments: Vec<String>,
    pub kind: ProblemKind,
    /// A sentence in the person's words; may be empty.
    pub said: String,
    /// Somebody has looked at it.
    pub seen: bool,
}

/// What a report is about, as the box keeps it: an answer as
/// `answer:<thread>:<seq>`, a request to the model as its number, and a
/// run as its id.
fn about_text(about: &ProblemAbout) -> String {
    match about {
        ProblemAbout::Nothing => String::new(),
        ProblemAbout::Answer { thread, seq } => format!("answer:{thread}:{seq}"),
        ProblemAbout::Run { id } => id.clone(),
        ProblemAbout::Call { id } => id.to_string(),
    }
}

fn about_of(about: &str) -> ProblemAbout {
    if about.is_empty() {
        return ProblemAbout::Nothing;
    }
    if let Some((thread, seq)) = about.strip_prefix("answer:").and_then(|rest| rest.rsplit_once(':'))
        && let Ok(seq) = seq.parse()
    {
        return ProblemAbout::Answer {
            thread: thread.to_string(),
            seq,
        };
    }
    match about.parse() {
        Ok(id) => ProblemAbout::Call { id },
        Err(_) => ProblemAbout::Run { id: about.to_string() },
    }
}

/// A report with its experiments named as a person reads them. An
/// experiment the box no longer lists keeps the name it was stored under.
fn problem_row(r: sprite_proto::ProblemReport, known: &[sprite_proto::Experiment]) -> ProblemRow {
    ProblemRow {
        id: r.id,
        at: r.at,
        place: r.place,
        about: about_of(&r.about),
        experiments: r
            .experiments
            .into_iter()
            .map(|name| match known.iter().find(|e| e.name == name) {
                Some(e) if !e.title.is_empty() => e.title.clone(),
                _ => name.replace('_', " "),
            })
            .collect(),
        kind: ProblemKind::from_box(r.kind),
        said: r.said,
        seen: r.seen,
    }
}

fn experiment_rows(all: Vec<sprite_proto::Experiment>) -> Vec<ExperimentRow> {
    all.into_iter()
        .map(|e| ExperimentRow {
            name: e.name,
            title: e.title,
            on: e.on,
        })
        .collect()
}

impl Sprite {
    fn change_thread(&self, set: sprite_proto::ThreadSet) -> Result<ThreadRow> {
        let client = client_of(&self.lock())?.clone();
        Ok(thread_row(client.put("/v1/threads", &set)?))
    }
}

/// Words as part of an address.
fn escaped(words: &str) -> String {
    words
        .trim()
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

fn thread_row(t: sprite_proto::ChatThread) -> ThreadRow {
    ThreadRow {
        id: t.id,
        title: t.title,
        by_sprite: t.by == "sprite",
        at: t.at,
        last: t.last,
        unread: t.unread,
        archived: t.archived,
        card: t.card,
    }
}

fn rounds_row(i: sprite_proto::RoundsInfo) -> RoundsRow {
    RoundsRow {
        on: i.rounds.on,
        every_hours: i.rounds.every_hours,
        most_a_day: i.rounds.most_a_day,
        from_hour: i.rounds.from_hour,
        to_hour: i.rounds.to_hour,
        wake: i.rounds.wake,
        today: i.today,
        last_at: i.last_at,
        has_model: i.model,
    }
}

fn decision_row(d: sprite_proto::Decision) -> DecisionRow {
    DecisionRow {
        id: d.id,
        at: d.at,
        why: d.why,
        found: d.found,
        said: d.said,
        steps: d.steps.iter().map(|s| if s == "tell" { "Told you".to_string() } else { doing(s) }).collect(),
        thread: d.thread,
        failed: d.state == "failed",
        tokens: d.tokens,
    }
}

/// What waiting for the box brought.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatNews {
    /// Where to wait from next time.
    pub seq: u64,
    /// Something in the conversation changed: read it again.
    pub changed: bool,
    /// What waits for the person changed: an approval, or a workflow or
    /// one of its runs. It may have been answered on another device.
    pub asks: bool,
}

/// In a few words, what the box is doing with a tool.
fn doing(tool: &str) -> String {
    match tool {
        "schema" | "sources" => "Looking at what is here".into(),
        "search" | "get" => "Reading".into(),
        "save" | "update" | "table_define" | "table_put" | "fact_save" | "place_save" => "Writing it down".into(),
        "query" => "Counting".into(),
        "about" | "who_is" => "Looking someone up".into(),
        "view_save" => "Laying it out".into(),
        "file_read" => "Reading the file".into(),
        "statement_keep" => "Keeping the statement".into(),
        "refresh" => "Checking for news".into(),
        "send_email" => "Writing an email".into(),
        "request_status" => "Checking what waits".into(),
        "workflows" => "Looking at your workflows".into(),
        "workflow_propose" => "Writing a workflow".into(),
        other => {
            // A plugin's tool is named for the plugin: `train-ns_departures`.
            let plugin = other.split('_').next().unwrap_or(other);
            format!("Asking {plugin}")
        }
    }
}

fn chat_row(m: sprite_proto::ChatMessage) -> ChatRow {
    ChatRow {
        seq: m.seq,
        at: m.at,
        mine: m.from == "you",
        thinking: m.state == "thinking",
        failed: m.state == "failed",
        stopped: m.state == "stopped",
        // The model's own words for what it is doing; without them, a few for the tool it uses.
        doing: if m.state == "thinking" && !m.doing.is_empty() {
            m.doing
        } else if m.state == "thinking" {
            m.steps.last().map(|tool| doing(tool)).unwrap_or_default()
        } else {
            String::new()
        },
        text: m.text,
        waits: m.waits.into_iter().map(|w| ChatWaitRow { kind: w.kind, id: w.id }).collect(),
        files: m.files.into_iter().map(file_row).collect(),
        cards: m
            .cards
            .into_iter()
            .map(|c| ChatCardRow {
                title: c.title,
                headline: c.headline,
                text: c.text,
                parts: c.sections.into_iter().map(workflows::card_part).collect(),
            })
            .collect(),
    }
}

fn file_row(f: sprite_proto::ChatFile) -> ChatFileRow {
    ChatFileRow {
        id: f.id,
        name: f.name,
        kind: f.kind,
        size: f.size,
        about: f.about,
        heard: f.heard,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct NoteRow {
    pub id: String,
    /// `note`, `task`, `list_item` and others; `memory` for a note Sprite
    /// keeps for itself, which the person may change.
    pub kind: String,
    pub title: String,
    /// Seconds since 1970, UTC.
    pub updated_at: u64,
    /// This device has edits the box hasn't confirmed yet.
    pub unsynced: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct BlockRow {
    pub id: String,
    /// `paragraph`, `heading`, `list_item`, `task`, `quote` or `code`.
    pub kind: String,
    pub level: u8,
    pub checked: bool,
    pub text: String,
}

/// What a sync changed in an open note, so the editor redraws only that.
#[derive(Debug, Clone, Default, PartialEq, Eq, uniffi::Record)]
pub struct NoteChanges {
    pub blocks: Vec<String>,
    /// Blocks were added, removed or reordered.
    pub structure: bool,
    pub title: bool,
}

/// A caret position: a block and a UTF-16 offset inside it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Caret {
    pub block: String,
    pub offset: u32,
}

/// What to give an agent on this person's computer.
#[derive(Debug, Clone, uniffi::Record)]
pub struct AgentSetup {
    pub agent_id: String,
    /// Shown once; the box keeps only its hash.
    pub token: String,
    /// The file for `sprite-mcp <file>`: address, certificate and token.
    pub config_json: String,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct AccessRow {
    pub at: u64,
    pub agent: String,
    pub tool: String,
    pub detail: String,
    pub ok: bool,
    /// The entry's number, for `access_sent`.
    pub id: u64,
    /// What the answer held, by title.
    pub gave: Vec<String>,
    /// How much was sent to the assistant, in bytes.
    pub bytes: u64,
}

/// The "Connect an assistant" screen: the address to give the assistant, and
/// who is asking to be let in.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ConnectInfo {
    /// Such as `https://…/mcp`. Empty when the box has no public address.
    pub mcp_url: String,
    /// Seconds since 1970 until which an assistant may ask; 0 when closed.
    pub open_until: u64,
    pub requests: Vec<ConnectAsk>,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct ConnectAsk {
    pub id: String,
    /// The name the assistant gave itself.
    pub client_name: String,
    /// The site its sign-in returns to, such as `claude.ai`. It cannot fake this.
    pub returns_to: String,
    /// Also shown on the sign-in page.
    pub code: String,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct AssistantRow {
    pub agent_id: String,
    pub name: String,
    pub can_write: bool,
    /// What it may do with mail: `none`, `read`, or `send` (read, and ask
    /// to send; each message still waits for approval).
    pub mail: String,
    /// The ids of the plugins shared with it.
    pub plugins: Vec<String>,
    /// Those of them it may also do things with: small things at once,
    /// others after the person's yes.
    pub plugins_act: Vec<String>,
    /// The kinds of record shared with it, such as `bill`.
    pub records: Vec<String>,
    pub created_at: u64,
    pub revoked: bool,
}

/// A kind of record the person's workflows keep, such as `bill`.
#[derive(Debug, Clone, uniffi::Record)]
pub struct RecordKindRow {
    pub kind: String,
    pub count: u64,
    /// The names of the workflows that keep them.
    pub kept_by: Vec<String>,
}

/// One thing a connector asks for when it is connected.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SettingRow {
    pub name: String,
    pub label: String,
    pub secret: bool,
    /// Empty when the person must fill it in.
    pub default_value: String,
    pub required: bool,
    /// How to get what is asked for, and the page where; empty if the
    /// plugin does not say.
    pub help: String,
    pub link: String,
}

/// One item this phone sends into a source it feeds, or reads back.
#[derive(Debug, Clone, uniffi::Record)]
pub struct FedRow {
    pub id: String,
    /// Seconds since 1970.
    pub at: u64,
    pub title: String,
    /// What a search should find it by.
    pub text: String,
    /// The item's fields, as a JSON object.
    pub fields_json: String,
}

/// A plugin the box has or could get from its index.
#[derive(Debug, Clone, uniffi::Record)]
pub struct PluginOfferRow {
    pub id: String,
    pub name: String,
    pub about: String,
    /// The version on the box; empty when it is not installed.
    pub installed: String,
    /// The version the index offers; empty when it lists none.
    pub available: String,
    pub removable: bool,
    /// The names of the other plugins it uses; they come with it.
    pub uses: Vec<String>,
}

/// Which voice service calls go through.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct VoiceRow {
    /// "mistral" or "openai".
    pub provider: String,
    /// Whether the box has a key for OpenAI's voice.
    pub openai: bool,
}

/// The model a person's box may ask, with a key of their own.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ModelRow {
    /// Whether the box has a key. The key itself never comes back.
    pub set: bool,
    pub model: String,
    /// The models that can be chosen.
    pub models: Vec<String>,
    /// The page where a key is made.
    pub link: String,
    /// Why the model could not be asked the last time; empty when all is well.
    pub trouble: String,
    /// Who makes the model asked: the key is theirs.
    pub maker: String,
    /// The makers there are; choosing a maker's first model changes maker.
    pub makers: Vec<ModelMakerRow>,
}

/// Someone whose models the box can ask.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ModelMakerRow {
    pub name: String,
    pub first: String,
    /// Whether the box keeps a key of theirs.
    pub set: bool,
}

fn model_row(info: sprite_proto::ModelInfo) -> ModelRow {
    ModelRow {
        set: info.set,
        model: info.model,
        models: info.models,
        link: info.link,
        trouble: info.trouble,
        maker: info.maker,
        makers: info
            .makers
            .into_iter()
            .map(|m| ModelMakerRow {
                name: m.name,
                first: m.first,
                set: m.set,
            })
            .collect(),
    }
}

/// The plugins on offer, and why the index could not be read if it could not.
#[derive(Debug, Clone, uniffi::Record)]
pub struct PluginOffers {
    pub plugins: Vec<PluginOfferRow>,
    pub problem: String,
}

/// A kind of source this box can connect.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ConnectorRow {
    pub id: String,
    pub name: String,
    pub about: String,
    pub version: String,
    pub settings: Vec<SettingRow>,
    /// The item types it brings in, such as `email`.
    pub writes: Vec<String>,
    /// What it may reach, as `host:port`, with `{setting}` where the
    /// person's own settings decide.
    pub reaches: Vec<String>,
    /// What it can do only with the person's OK each time, in words.
    pub actions: Vec<String>,
    /// What assistants it is shared with can ask it, in words.
    pub tools: Vec<String>,
    /// What leaves the box when it is used, in a sentence; may be empty.
    pub leaves: String,
    /// `phone` when this app sends its items in, such as where the phone is.
    pub fed_by: String,
    /// The names of the other plugins it uses: setting it up sets them up too.
    pub uses: Vec<String>,
    /// What it asks for above the room plugins usually get, in words, such
    /// as "downloads of up to 16 MB at a time"; empty when it asks for none.
    pub more_room: String,
}

/// A connected source and how it is doing.
#[derive(Debug, Clone, uniffi::Record)]
pub struct SourceRow {
    pub id: String,
    pub connector: String,
    pub name: String,
    /// `paused`, `working`, `starting` or `trouble`.
    pub state: String,
    pub paused: bool,
    /// Seconds since 1970; 0 for never.
    pub last_ok: u64,
    pub error: String,
    pub items: u64,
    /// For health, which stays on the box: the types the person shares.
    pub shared: Vec<String>,
    /// Its newest log lines, newest first. Only filled in by `source`.
    pub log: Vec<String>,
}

/// Something an assistant asked to do that waits for the person's answer.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ApprovalRow {
    pub id: String,
    pub source_name: String,
    pub action: String,
    pub about: String,
    pub asked_by: String,
    pub asked_at: u64,
    /// `waiting`, `approved`, `done`, `failed` or `declined`.
    pub state: String,
    pub result: String,
    /// For a message to send: who it goes to, its subject and its text.
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub subject: String,
    pub body: String,
    /// The action's whole input as JSON, for actions the app has no screen for.
    pub input_json: String,
}

/// What is above the usual in the room a plugin asks for, in words.
fn more_room(asks: &sprite_proto::Room) -> String {
    let usual = sprite_proto::Room::USUAL;
    let mut parts = Vec::new();
    if asks.download_mb > usual.download_mb {
        parts.push(format!("downloads of up to {} MB at a time", asks.download_mb));
    }
    if asks.keep_mb > usual.keep_mb {
        parts.push(format!("up to {} MB kept on your box", asks.keep_mb));
    }
    if asks.memory_mb > usual.memory_mb {
        parts.push(format!("up to {} MB of memory while it works", asks.memory_mb));
    }
    parts.join(", ")
}

fn source_row(s: sprite_proto::SourceInfo) -> SourceRow {
    SourceRow {
        id: s.id,
        connector: s.connector,
        name: s.name,
        state: s.state,
        paused: s.paused,
        last_ok: s.last_ok,
        error: s.error,
        items: s.items,
        shared: s.shared,
        log: s.log.into_iter().map(|l| l.text).collect(),
    }
}

fn approval_row(a: sprite_proto::ApprovalInfo) -> ApprovalRow {
    let list = |key: &str| {
        a.input
            .get(key)
            .and_then(|v| v.as_array())
            .map(|l| l.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
            .unwrap_or_default()
    };
    let text = |key: &str| a.input.get(key).and_then(|v| v.as_str()).unwrap_or("").to_string();
    ApprovalRow {
        to: list("to"),
        cc: list("cc"),
        subject: text("subject"),
        body: text("body"),
        input_json: serde_json::to_string_pretty(&a.input).unwrap_or_default(),
        id: a.id,
        source_name: a.source_name,
        action: a.action,
        about: a.about,
        asked_by: a.asked_by,
        asked_at: a.asked_at,
        state: a.state,
        result: a.result,
    }
}

/// What the app shows about updating the box.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct UpdateInfo {
    /// The version the box runs.
    pub running: String,
    /// A newer release the box has seen, if any.
    pub available: Option<String>,
    /// False when this box does not update itself.
    pub can_update: bool,
    /// How the last update went: its version, then `installed`,
    /// `rolled_back` or `refused`, then why in a sentence. Empty when there
    /// has been none.
    pub last_version: String,
    pub last_result: String,
    pub last_reason: String,
    pub last_at: u64,
}

fn update_info(state: sprite_proto::update::UpdateState) -> UpdateInfo {
    let last = state.last;
    UpdateInfo {
        running: state.running,
        available: state.available,
        can_update: state.can_update,
        last_version: last.as_ref().map(|l| l.version.clone()).unwrap_or_default(),
        last_result: last.as_ref().map(|l| l.result.clone()).unwrap_or_default(),
        last_reason: last.as_ref().map(|l| l.reason.clone()).unwrap_or_default(),
        last_at: last.as_ref().map(|l| l.at).unwrap_or(0),
    }
}

fn connect_info(state: sprite_proto::ConnectState) -> ConnectInfo {
    ConnectInfo {
        mcp_url: state.mcp_url,
        open_until: state.open_until,
        requests: state
            .requests
            .into_iter()
            .map(|r| ConnectAsk {
                id: r.id,
                client_name: r.client_name,
                returns_to: r.returns_to,
                code: r.code,
            })
            .collect(),
    }
}

struct Inner {
    paired: Option<Paired>,
    client: Option<Client>,
    index: Index,
    /// Change feed position this device has caught up to.
    seq: u64,
}

/// One paired Sprite box, as an app sees it.
#[derive(uniffi::Object)]
pub struct Sprite {
    dir: PathBuf,
    secrets: Arc<dyn SecretStore>,
    inner: Mutex<Inner>,
}

#[uniffi::export]
impl Sprite {
    /// Open the app's state in `dir`, a folder only this app can read.
    #[uniffi::constructor]
    pub fn open(dir: String, secrets: Arc<dyn SecretStore>) -> Result<Arc<Self>> {
        let dir = PathBuf::from(dir);
        std::fs::create_dir_all(dir.join("notes")).map_err(SpriteError::storage)?;
        let paired = local::load_paired(&dir)?;
        let index = local::load_index(&dir)?;
        let client = match &paired {
            Some(p) => Some(connect(p, &secrets)?),
            None => None,
        };
        if let Some(p) = &paired
            && secrets.get(SECRET_BOX.into()).is_none()
        {
            secrets.set(SECRET_BOX.into(), serde_json::to_vec(p).unwrap_or_default());
        }
        let seq = index.seq;
        Ok(Arc::new(Sprite {
            dir,
            secrets,
            inner: Mutex::new(Inner { paired, client, index, seq }),
        }))
    }

    /// Whether this device is in. One that still waits for another device
    /// to allow it is not: see `join_wait`.
    pub fn is_paired(&self) -> bool {
        self.lock().paired.as_ref().is_some_and(|p| !p.waiting)
    }

    /// Read a claim link or scanned QR code without contacting anything.
    pub fn read_claim_link(&self, link: String) -> Result<ClaimPreview> {
        let link = ClaimLink::parse(&link).map_err(|_| SpriteError::invalid("That isn't a Sprite claim code"))?;
        Ok(ClaimPreview {
            box_key: short_fingerprint(&link.fingerprint),
            addr: link.addr,
            code: link.code,
        })
    }

    /// The box key of the Sprite at `addr`, for the person to compare with
    /// the box's log when they type the address and code by hand.
    pub fn box_key_at(&self, addr: String) -> Result<String> {
        let (_, fingerprint) = client::fetch_info(&addr)?;
        Ok(short_fingerprint(&fingerprint))
    }

    /// Claim a new box with a scanned link. `addr` overrides the link's
    /// address when the link has none.
    pub fn claim_with_link(&self, link: String, addr: Option<String>, person_name: String, device_name: String) -> Result<()> {
        let link = ClaimLink::parse(&link).map_err(|_| SpriteError::invalid("That isn't a Sprite claim code"))?;
        let addr = addr.filter(|a| !a.trim().is_empty()).unwrap_or_else(|| link.addr.clone());
        if addr.trim().is_empty() {
            return Err(SpriteError::invalid(
                "Type the address of the computer Sprite runs on, such as 192.168.1.20:8443",
            ));
        }
        self.claim(addr.trim(), Some(&link.fingerprint), &link.code, &person_name, &device_name)
    }

    /// Claim a new box by typing its address and the code from its log. The
    /// app should show [`Sprite::box_key_at`] for the person to check first.
    pub fn claim_with_code(&self, addr: String, code: String, person_name: String, device_name: String) -> Result<()> {
        self.claim(addr.trim(), None, &code, &person_name, &device_name)
    }

    pub fn status(&self) -> Result<BoxStatus> {
        let inner = self.lock();
        let client = client_of(&inner)?;
        let status: Status = client.get("/v1/status")?;
        // A device that joined a locked box takes its keys as soon as
        // another device has opened it.
        let mut needs_keys = self.secrets.get(SECRET_DATA.into()).is_none();
        if needs_keys && status.state == BoxState::Ready {
            needs_keys = self.fetch_keys(client).is_err();
        }
        Ok(BoxStatus {
            needs_keys,
            state: if status.state == BoxState::Ready {
                LockState::Ready
            } else {
                LockState::Locked
            },
            box_id: status.box_id,
            version: status.version,
            person_name: status.person_name,
            role: status.role,
        })
    }

    /// Send this person's key back to a box that restarted.
    pub fn unlock(&self) -> Result<()> {
        let inner = self.lock();
        if inner.paired.is_some() && self.secrets.get(SECRET_DATA.into()).is_none() {
            return Err(SpriteError::Refused {
                reason: "Waiting for one of your other devices to open Sprite".into(),
            });
        }
        let data_key = self.secrets.get(SECRET_DATA.into()).ok_or(SpriteError::NotPaired)?;
        let household_key = self.secrets.get(SECRET_HOUSEHOLD.into());
        let req = UnlockRequest {
            data_key: b64(&data_key),
            household_key: household_key.map(|k| b64(&k)),
        };
        let _: serde_json::Value = client_of(&inner)?.post("/v1/unlock", &req)?;
        Ok(())
    }

    /// "Lock now": the box forgets this person's key until a device unlocks
    /// it, and no phone brings it back unasked: the leases go too.
    pub fn lock_now(&self) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.post("/v1/lock", &serde_json::json!({}))?;
        lease::forget(&self.secrets);
        Ok(())
    }

    /// Let this phone unlock the box after a restart without its person, for
    /// the next 30 days, or renew that with a fresh key. Call it whenever
    /// the app finds the box open. Returns when the lease runs out, in
    /// seconds since 1970.
    pub fn lease_renew(&self) -> Result<u64> {
        let (client, paired) = {
            let inner = self.lock();
            (client_of(&inner)?.clone(), inner.paired.clone().ok_or(SpriteError::NotPaired)?)
        };
        lease::renew(&self.secrets, &paired, &client)
    }

    /// Stop this phone unlocking the box unasked.
    pub fn lease_drop(&self) -> Result<()> {
        lease::forget(&self.secrets);
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.delete("/v1/lease")?;
        Ok(())
    }

    /// Tell the box where it may send this phone a wake-up. `platform` is
    /// `apns` or `fcm`; an empty token takes it back.
    pub fn set_push_token(&self, platform: String, token: String, sandbox: bool) -> Result<()> {
        let inner = self.lock();
        let target = sprite_proto::PushTarget {
            platform,
            token,
            environment: if sandbox { "sandbox".into() } else { "production".into() },
        };
        let _: serde_json::Value = client_of(&inner)?.put("/v1/push", &target)?;
        Ok(())
    }

    /// The version the box runs and how its last update went.
    pub fn update_state(&self) -> Result<UpdateInfo> {
        let inner = self.lock();
        Ok(update_info(client_of(&inner)?.get("/v1/update")?))
    }

    /// Ask the box to look for a newer release.
    pub fn update_check(&self) -> Result<UpdateInfo> {
        let client = client_of(&self.lock())?.clone();
        Ok(update_info(client.post("/v1/update", &serde_json::json!({ "action": "check" }))?))
    }

    /// "Update now": the box fetches the newest release and swaps to it.
    /// Nobody is locked out, and a release that does not come up is rolled
    /// back; ask [`Sprite::update_state`] a little later for how it went.
    pub fn update_install(&self) -> Result<UpdateInfo> {
        let client = client_of(&self.lock())?.clone();
        Ok(update_info(client.post_slow("/v1/update", &serde_json::json!({ "action": "install" }), 600)?))
    }

    /// The notes on this device, newest first. Works offline.
    pub fn notes(&self) -> Vec<NoteRow> {
        let inner = self.lock();
        let mut rows: Vec<NoteRow> = inner.index.notes.iter().filter(|(_, e)| !e.archived).map(|(id, e)| row(id, e)).collect();
        rows.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then(a.id.cmp(&b.id)));
        rows
    }

    /// Write a quick note. It is saved on the device at once and reaches the
    /// box on the next sync.
    pub fn create_note(&self, text: String) -> Result<String> {
        let mut inner = self.lock();
        let device = inner.paired.as_ref().ok_or(SpriteError::NotPaired)?.device_id.clone();
        let id = new_id("n");
        let peer = u64::from_le_bytes(random_bytes());
        let note = Note::new(peer, &format!("device:{device}"))?;
        let edits: Vec<Edit> = text
            .split('\n')
            .map(|line| Edit::InsertBlock {
                place: Place::End,
                block: NewBlock {
                    kind: BlockKind::Paragraph,
                    level: 0,
                    checked: false,
                    text: line.to_string(),
                },
            })
            .collect();
        note.apply(&edits)?;
        let entry = NoteEntry {
            kind: "note".into(),
            title: note.display_title(),
            updated_at: now(),
            peer,
            box_vv: String::new(),
            unsynced: true,
            archived: false,
        };
        local::save_note(&self.dir, &id, &note)?;
        inner.index.notes.insert(id.clone(), entry);
        local::save_index(&self.dir, &inner.index)?;
        Ok(id)
    }

    /// Open a note to read or edit. Works offline for any note this device
    /// has a copy of.
    pub fn open_note(self: Arc<Self>, id: String) -> Result<Arc<OpenNote>> {
        let inner = self.lock();
        let paired = inner.paired.as_ref().ok_or(SpriteError::NotPaired)?;
        let entry = inner
            .index
            .notes
            .get(&id)
            .ok_or_else(|| SpriteError::invalid("That note isn't on this device"))?;
        let note = local::load_note(&self.dir, &id, entry.peer, &format!("device:{}", paired.device_id))?;
        drop(inner);
        Ok(Arc::new(OpenNote {
            id,
            sprite: self.clone(),
            note: Mutex::new(note),
        }))
    }

    /// Take a note off the lists, or put it back; what it says is kept.
    pub fn archive_note(&self, id: String, archived: bool) -> Result<()> {
        let mut inner = self.lock();
        // One made out of reach is on the box first.
        if inner.index.notes.get(&id).is_some_and(|e| e.unsynced) {
            self.sync_one(&mut inner, &id, None)?;
        }
        let _: serde_json::Value = client_of(&inner)?.post(&format!("/v1/notes/{id}/archive"), &serde_json::json!({ "archived": archived }))?;
        if let Some(entry) = inner.index.notes.get_mut(&id) {
            entry.archived = archived;
        }
        local::save_index(&self.dir, &inner.index)
    }

    /// Bring this device and the box up to date with each other: send every
    /// unsynced note, fetch every note the box changed. Returns the ids of
    /// notes that changed on this device.
    pub fn sync(&self) -> Result<Vec<String>> {
        let mut inner = self.lock();
        let list: NoteList = client_of(&inner)?.get("/v1/notes")?;
        let mut changed = Vec::new();
        let on_box: std::collections::HashMap<&str, &sprite_proto::NoteSummary> = list.notes.iter().map(|n| (n.id.as_str(), n)).collect();

        let mine: Vec<String> = inner.index.notes.keys().cloned().collect();
        for id in mine {
            let entry = inner.index.notes[&id].clone();
            let differs = on_box.get(id.as_str()).map(|n| n.vv != entry.box_vv).unwrap_or(true);
            if entry.unsynced || differs {
                if self.sync_one(&mut inner, &id, None)? {
                    changed.push(id);
                }
            }
        }
        for summary in &list.notes {
            if !inner.index.notes.contains_key(&summary.id) {
                self.sync_one(&mut inner, &summary.id, Some(&summary.kind))?;
                changed.push(summary.id.clone());
            }
        }
        for summary in &list.notes {
            if let Some(entry) = inner.index.notes.get_mut(&summary.id).filter(|e| e.archived != summary.archived) {
                entry.archived = summary.archived;
                changed.push(summary.id.clone());
            }
        }
        changed.sort();
        changed.dedup();
        inner.seq = inner.seq.max(list.seq);
        inner.index.seq = inner.seq;
        local::save_index(&self.dir, &inner.index)?;
        Ok(changed)
    }

    /// Wait up to `seconds` for the box to announce a change, then sync.
    /// Call this in a loop while the app is open, off the main thread.
    pub fn wait_for_changes(&self, seconds: u32) -> Result<Vec<String>> {
        // Don't hold the lock while waiting on the network.
        let (client, since) = {
            let inner = self.lock();
            (client_of(&inner)?.clone(), inner.seq)
        };
        let feed: Changes = client.get_slow(&format!("/v1/changes?since={since}&wait={}", seconds.min(55)), seconds as u64 + 10)?;
        if feed.changes.is_empty() {
            return Ok(Vec::new());
        }
        let changed = self.sync()?;
        let mut inner = self.lock();
        inner.seq = inner.seq.max(feed.seq);
        Ok(changed)
    }

    /// Let an agent on this person's computer use this Sprite.
    pub fn add_agent(&self, name: String) -> Result<AgentSetup> {
        let inner = self.lock();
        let paired = inner.paired.as_ref().ok_or(SpriteError::NotPaired)?;
        let created: AgentCreated = client_of(&inner)?.post("/v1/agents", &NewAgent { name, grants: Vec::new() })?;
        let config = serde_json::json!({ "addr": paired.addr, "cert_pem": paired.cert_pem, "token": created.token });
        Ok(AgentSetup {
            agent_id: created.agent_id,
            token: created.token,
            config_json: serde_json::to_string_pretty(&config).unwrap_or_default(),
        })
    }

    /// Which agent read or changed what, newest first.
    pub fn access_log(&self, limit: u32) -> Result<Vec<AccessRow>> {
        let inner = self.lock();
        let log: Vec<sprite_proto::AccessEntry> = client_of(&inner)?.get(&format!("/v1/access_log?limit={limit}"))?;
        Ok(log
            .into_iter()
            .map(|e| AccessRow {
                at: e.at,
                agent: e.agent,
                tool: e.tool,
                detail: e.detail,
                ok: e.ok,
                id: e.id,
                gave: e.gave,
                bytes: e.bytes,
            })
            .collect())
    }

    /// Everything one call of an assistant was sent, word for word.
    pub fn access_sent(&self, id: u64) -> Result<String> {
        let inner = self.lock();
        let sent: sprite_proto::AccessSent = client_of(&inner)?.get(&format!("/v1/access_log/{id}"))?;
        Ok(sent.sent)
    }

    /// "Connect an assistant" was tapped: for ten minutes the box lets an
    /// assistant in a provider's cloud ask to sign in.
    pub fn connect_open(&self) -> Result<ConnectInfo> {
        let inner = self.lock();
        Ok(connect_info(client_of(&inner)?.post("/v1/connect", &serde_json::json!({}))?))
    }

    /// Whether the window is open, and which assistants are waiting.
    pub fn connect_state(&self) -> Result<ConnectInfo> {
        let inner = self.lock();
        Ok(connect_info(client_of(&inner)?.get("/v1/connect")?))
    }

    /// Let a waiting assistant in, to read or to read and change, or refuse it.
    pub fn connect_answer(&self, id: String, approve: bool, write: bool) -> Result<()> {
        let inner = self.lock();
        let _: sprite_proto::ConnectDone = client_of(&inner)?.post(&format!("/v1/connect/{id}"), &sprite_proto::ConnectAnswer { approve, write })?;
        Ok(())
    }

    /// Every assistant this person has let in, oldest first.
    pub fn assistants(&self) -> Result<Vec<AssistantRow>> {
        let inner = self.lock();
        let agents: Vec<sprite_proto::AgentInfo> = client_of(&inner)?.get("/v1/agents")?;
        // A box from before records has none to tell of.
        let kinds: Vec<sprite_proto::RecordKind> = client_of(&inner)?.get("/v1/records").unwrap_or_default();
        Ok(agents
            .into_iter()
            .map(|a| AssistantRow {
                records: a
                    .grants
                    .iter()
                    .filter(|g| kinds.iter().any(|k| k.kind == g.kind))
                    .map(|g| g.kind.clone())
                    .collect(),
                can_write: a
                    .grants
                    .iter()
                    .any(|g| g.kind != "email" && !g.kind.starts_with("plugin:") && !kinds.iter().any(|k| k.kind == g.kind) && g.access == "write"),
                plugins: a.grants.iter().filter_map(|g| g.kind.strip_prefix("plugin:").map(str::to_string)).collect(),
                plugins_act: a
                    .grants
                    .iter()
                    .filter(|g| g.access == "write")
                    .filter_map(|g| g.kind.strip_prefix("plugin:").map(str::to_string))
                    .collect(),
                mail: match a.grants.iter().find(|g| g.kind == "email").map(|g| g.access.as_str()) {
                    Some("write") => "send".into(),
                    Some(_) => "read".into(),
                    None => "none".into(),
                },
                agent_id: a.agent_id,
                name: a.name,
                created_at: a.created_at,
                revoked: a.revoked,
            })
            .collect())
    }

    /// Change what an assistant may do with mail: `none`, `read` or `send`.
    /// Its other access stays as it is.
    pub fn set_assistant_mail(&self, agent_id: String, mail: String) -> Result<()> {
        let inner = self.lock();
        let client = client_of(&inner)?;
        let agents: Vec<sprite_proto::AgentInfo> = client.get("/v1/agents")?;
        let agent = agents.into_iter().find(|a| a.agent_id == agent_id).ok_or(SpriteError::Invalid {
            reason: "no such assistant".into(),
        })?;
        let mut grants: Vec<sprite_proto::Grant> = agent.grants.into_iter().filter(|g| g.kind != "email").collect();
        match mail.as_str() {
            "read" => grants.push(sprite_proto::Grant {
                kind: "email".into(),
                access: "read".into(),
            }),
            "send" => grants.push(sprite_proto::Grant {
                kind: "email".into(),
                access: "write".into(),
            }),
            _ => {}
        }
        let _: serde_json::Value = client.put(&format!("/v1/agents/{agent_id}"), &sprite_proto::GrantsChange { grants })?;
        Ok(())
    }

    /// Share a plugin with an assistant, or stop sharing it. Its other
    /// access stays as it is.
    pub fn set_assistant_plugin(&self, agent_id: String, plugin: String, shared: bool) -> Result<()> {
        self.set_assistant_plugin_level(agent_id, plugin, if shared { "use".into() } else { "none".into() })
    }

    /// What an assistant may do with a plugin: `none`, `use` (read what
    /// it brings in and use the tools that only read) or `act` (also do
    /// things with it). Its other access stays as it is.
    pub fn set_assistant_plugin_level(&self, agent_id: String, plugin: String, level: String) -> Result<()> {
        let shared = level != "none";
        let access = if level == "act" { "write" } else { "read" };
        let inner = self.lock();
        let client = client_of(&inner)?;
        let agents: Vec<sprite_proto::AgentInfo> = client.get("/v1/agents")?;
        let agent = agents.into_iter().find(|a| a.agent_id == agent_id).ok_or(SpriteError::Invalid {
            reason: "no such assistant".into(),
        })?;
        let kind = format!("plugin:{plugin}");
        let mut grants: Vec<sprite_proto::Grant> = agent.grants.into_iter().filter(|g| g.kind != kind).collect();
        if shared {
            grants.push(sprite_proto::Grant { kind, access: access.into() });
        }
        let _: serde_json::Value = client.put(&format!("/v1/agents/{agent_id}"), &sprite_proto::GrantsChange { grants })?;
        Ok(())
    }

    /// The kinds of record the person's workflows keep.
    pub fn record_kinds(&self) -> Result<Vec<RecordKindRow>> {
        let inner = self.lock();
        let kinds: Vec<sprite_proto::RecordKind> = client_of(&inner)?.get("/v1/records")?;
        Ok(kinds
            .into_iter()
            .map(|k| RecordKindRow {
                kind: k.kind,
                count: k.count,
                kept_by: k.kept_by,
            })
            .collect())
    }

    /// Share a kind of record with an assistant, to read, or stop
    /// sharing it. Its other access stays as it is.
    pub fn set_assistant_record(&self, agent_id: String, kind: String, shared: bool) -> Result<()> {
        let inner = self.lock();
        let client = client_of(&inner)?;
        let kinds: Vec<sprite_proto::RecordKind> = client.get("/v1/records")?;
        if !kinds.iter().any(|k| k.kind == kind) {
            return Err(SpriteError::Invalid {
                reason: "no such kind of record".into(),
            });
        }
        let agents: Vec<sprite_proto::AgentInfo> = client.get("/v1/agents")?;
        let agent = agents.into_iter().find(|a| a.agent_id == agent_id).ok_or(SpriteError::Invalid {
            reason: "no such assistant".into(),
        })?;
        let mut grants: Vec<sprite_proto::Grant> = agent.grants.into_iter().filter(|g| g.kind != kind).collect();
        if shared {
            grants.push(sprite_proto::Grant { kind, access: "read".into() });
        }
        let _: serde_json::Value = client.put(&format!("/v1/agents/{agent_id}"), &sprite_proto::GrantsChange { grants })?;
        Ok(())
    }

    /// Ask the box a question: its model answers, in a sentence or two,
    /// from what the box holds. It needs a model key on the box.
    pub fn ask(&self, question: String) -> Result<String> {
        let inner = self.lock();
        let said: serde_json::Value = client_of(&inner)?.post_slow("/v1/ask", &serde_json::json!({ "question": question }), 120)?;
        Ok(said["answer"].as_str().unwrap_or_default().to_string())
    }

    // ---- the conversation ----

    /// A conversation with the box: the latest messages, or with
    /// `before`, the ones before that message. `thread` empty is the
    /// main conversation. Reading a thread's latest marks it read.
    pub fn chat(&self, thread: String, before: u64) -> Result<ChatPage> {
        let inner = self.lock();
        let chat: sprite_proto::Chat = client_of(&inner)?.get(&format!("/v1/chat?before={before}&limit=60&thread={thread}"))?;
        Ok(ChatPage {
            messages: chat.messages.into_iter().map(chat_row).collect(),
            has_model: chat.model,
            seq: chat.seq,
        })
    }

    /// Say something to the box. What comes back is what was said, as
    /// kept, and the place where the answer will appear; the answer
    /// itself arrives later: see `chat_wait`.
    /// `files` are the ids `attach` gave for what goes along with it.
    pub fn say(&self, thread: String, text: String, files: Vec<String>) -> Result<Vec<ChatRow>> {
        let inner = self.lock();
        let chat: sprite_proto::Chat = client_of(&inner)?.post("/v1/chat", &sprite_proto::ChatSay { text, thread, files })?;
        Ok(chat.messages.into_iter().map(chat_row).collect())
    }

    /// Stop the answer being worked on in a conversation; what was said
    /// meanwhile is answered next.
    pub fn chat_stop(&self, thread: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.post(&format!("/v1/chat/stop?thread={thread}"), &serde_json::json!({}))?;
        Ok(())
    }

    /// Hand the box a file to say something with next. The box reads it
    /// and says what it made of it. `heard` is what the phone heard in a
    /// voice note; empty for anything else.
    pub fn attach(&self, name: String, data: Vec<u8>, heard: String) -> Result<ChatFileRow> {
        let up = sprite_proto::FileUp { name, data: b64(&data), heard };
        let inner = self.lock();
        let kept: sprite_proto::ChatFile = client_of(&inner)?.post_slow("/v1/files", &up, 180)?;
        Ok(file_row(kept))
    }

    /// A file as it was handed over: a photo to show, a voice note to play.
    pub fn file(&self, id: String) -> Result<FileBody> {
        // Don't hold the lock while waiting on the network: a photo
        // coming down must not hold up what is said meanwhile.
        let client = client_of(&self.lock())?.clone();
        let down: sprite_proto::FileDown = client.get_slow(&format!("/v1/files/{id}"), 60)?;
        Ok(FileBody {
            name: down.name,
            kind: down.kind,
            data: sprite_proto::unb64(&down.data).map_err(|_| SpriteError::invalid("The file did not arrive whole"))?,
        })
    }

    /// The threads beside the main conversation, the latest spoken in first.
    pub fn threads(&self) -> Result<Vec<ThreadRow>> {
        let inner = self.lock();
        let all: Vec<sprite_proto::ChatThread> = client_of(&inner)?.get("/v1/threads")?;
        Ok(all.into_iter().map(thread_row).collect())
    }

    /// Every conversation, the latest spoken in first: the first one,
    /// whose id is empty, and the archived ones too. With `find`, those
    /// where that was said. What goes on on a card has its `card`.
    pub fn conversations(&self, find: String) -> Result<Vec<ThreadRow>> {
        let client = client_of(&self.lock())?.clone();
        let all: Vec<serde_json::Value> = client.get(&format!("/v1/threads?all=true&q={}", escaped(&find)))?;
        // A box from before the archive lists them without saying so, and
        // leaves the first one out.
        let older = all.iter().any(|t| t.get("archived").is_none());
        let first = all.iter().any(|t| t["id"] == "");
        let mut rows: Vec<ThreadRow> = all
            .into_iter()
            .filter_map(|t| serde_json::from_value::<sprite_proto::ChatThread>(t).ok())
            .map(thread_row)
            .collect();
        if (older || rows.is_empty()) && !first && find.trim().is_empty() {
            let chat: sprite_proto::Chat = client.get("/v1/chat?limit=1&thread=")?;
            if let Some(last) = chat.messages.last() {
                rows.push(ThreadRow {
                    id: String::new(),
                    title: "Earlier with Sprite".into(),
                    by_sprite: false,
                    at: last.at,
                    last: last.text.chars().take(140).collect(),
                    unread: false,
                    archived: false,
                    card: String::new(),
                });
            }
            rows.sort_by_key(|t| std::cmp::Reverse(t.at));
        }
        Ok(rows)
    }

    /// Archive a conversation, or bring it back.
    pub fn archive_conversation(&self, id: String, archived: bool) -> Result<ThreadRow> {
        self.change_thread(sprite_proto::ThreadSet {
            id,
            archived: Some(archived),
            conversation: false,
        })
    }

    /// Make a conversation of what went on on a card.
    pub fn card_to_conversation(&self, thread: String) -> Result<ThreadRow> {
        self.change_thread(sprite_proto::ThreadSet {
            id: thread,
            archived: None,
            conversation: true,
        })
    }

    /// Open a thread to talk about one thing in.
    pub fn new_thread(&self) -> Result<ThreadRow> {
        let inner = self.lock();
        Ok(thread_row(client_of(&inner)?.post("/v1/threads", &sprite_proto::ThreadNew::default())?))
    }

    /// The person's open goals, as the box last counted them.
    pub fn goals(&self) -> Result<Vec<GoalRow>> {
        let inner = self.lock();
        let all: Vec<sprite_proto::Goal> = client_of(&inner)?.get("/v1/goals")?;
        Ok(all.into_iter().map(goal_row).collect())
    }

    /// Why a goal stands as it does, counted now.
    pub fn goal(&self, id: String) -> Result<GoalPage> {
        let client = client_of(&self.lock())?.clone();
        Ok(goal_page(client.get(&format!("/v1/goals/{id}"))?))
    }

    /// Hold to another number from now on.
    pub fn set_goal(&self, id: String, target: f64) -> Result<GoalPage> {
        let client = client_of(&self.lock())?.clone();
        Ok(goal_page(client.post(&format!("/v1/goals/{id}"), &sprite_proto::GoalChange { target })?))
    }

    /// No longer hold to a goal.
    pub fn stop_goal(&self, id: String) -> Result<()> {
        let client = client_of(&self.lock())?.clone();
        let _: serde_json::Value = client.delete(&format!("/v1/goals/{id}"))?;
        Ok(())
    }

    /// The reminders and chores still to do, the soonest first.
    pub fn todo(&self) -> Result<Vec<TodoRow>> {
        let inner = self.lock();
        let all: Vec<sprite_proto::Todo> = client_of(&inner)?.get("/v1/todo")?;
        Ok(all
            .into_iter()
            .map(|t| TodoRow {
                id: t.id,
                kind: t.kind,
                title: t.title,
                due_at: t.due_at,
                every: t.every,
            })
            .collect())
    }

    /// The person did it.
    pub fn todo_done(&self, id: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.post(&format!("/v1/todo/{id}/done"), &serde_json::json!({}))?;
        Ok(())
    }

    /// What waits to be put in the calendar.
    pub fn calendar_adds(&self) -> Result<Vec<CalendarAddRow>> {
        let client = client_of(&self.lock())?.clone();
        let all: Vec<sprite_proto::CalendarAdd> = client.get("/v1/calendar/adds")?;
        Ok(all
            .into_iter()
            .map(|a| CalendarAddRow {
                key: a.key,
                title: a.title,
                start: a.start,
                end: a.end,
                place: a.place,
                note: a.note,
            })
            .collect())
    }

    /// This phone put one in the calendar (`event_id` is the calendar's
    /// own id of it), or left it out (empty).
    pub fn calendar_added(&self, key: String, event_id: String) -> Result<()> {
        let client = client_of(&self.lock())?.clone();
        let _: serde_json::Value = client.post("/v1/calendar/adds", &sprite_proto::CalendarAdded { key, event_id })?;
        Ok(())
    }

    /// How many contacts the box holds.
    pub fn contacts(&self) -> Result<ContactsState> {
        let inner = self.lock();
        let info: sprite_proto::ContactsInfo = client_of(&inner)?.get("/v1/contacts")?;
        Ok(ContactsState {
            count: info.count,
            updated_at: info.updated_at,
        })
    }

    /// Give the box the phone's address book, whole, in place of what it
    /// held; an empty list takes it away from the box.
    pub fn set_contacts(&self, contacts: Vec<ContactRow>) -> Result<ContactsState> {
        let client = client_of(&self.lock())?.clone();
        let all: Vec<sprite_proto::Contact> = contacts
            .into_iter()
            .map(|c| sprite_proto::Contact {
                name: c.name,
                org: c.org,
                emails: c.emails,
                phones: c.phones,
            })
            .collect();
        let info: sprite_proto::ContactsInfo = client.put_slow("/v1/contacts", &all, 60)?;
        Ok(ContactsState {
            count: info.count,
            updated_at: info.updated_at,
        })
    }

    /// The views the person can open, by title.
    pub fn views(&self) -> Result<Vec<ViewRow>> {
        let inner = self.lock();
        let all: Vec<sprite_proto::ViewInfo> = client_of(&inner)?.get("/v1/views")?;
        Ok(all.into_iter().map(view_row).collect())
    }

    /// A view drawn now: a whole HTML document with its data inside. It
    /// fetches nothing; show it where it cannot reach the network.
    pub fn view_page(&self, id: String) -> Result<String> {
        let inner = self.lock();
        let page: sprite_proto::ViewPage = client_of(&inner)?.get(&format!("/v1/views/{id}"))?;
        Ok(page.page)
    }

    pub fn remove_view(&self, id: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.delete(&format!("/v1/views/{id}"))?;
        Ok(())
    }

    /// How the box works by itself.
    pub fn rounds(&self) -> Result<RoundsRow> {
        let inner = self.lock();
        Ok(rounds_row(client_of(&inner)?.get("/v1/rounds")?))
    }

    pub fn set_rounds(&self, on: bool, every_hours: u32, most_a_day: u32, from_hour: u32, to_hour: u32, wake: Vec<String>) -> Result<RoundsRow> {
        let inner = self.lock();
        let rounds = sprite_proto::Rounds {
            on,
            every_hours,
            most_a_day,
            from_hour,
            to_hour,
            wake,
            // Not said, so the box keeps what it has: never the defaults,
            // which would undo what the person chose elsewhere.
            every_minutes: 0,
            tokens_a_day: 0,
            suggest: None,
            leave_out: None,
        };
        Ok(rounds_row(client_of(&inner)?.put("/v1/rounds", &rounds)?))
    }

    /// Have the box look now at what came in. This asks the model, so
    /// it can take a while: call it off the main thread.
    pub fn round_now(&self) -> Result<DecisionRow> {
        let client = client_of(&self.lock())?.clone();
        Ok(decision_row(client.post_slow("/v1/rounds/now", &serde_json::json!({}), 300)?))
    }

    /// What the box did by itself, newest first.
    pub fn decisions(&self) -> Result<Vec<DecisionRow>> {
        let inner = self.lock();
        let all: Vec<sprite_proto::Decision> = client_of(&inner)?.get("/v1/decisions?limit=100")?;
        Ok(all.into_iter().map(decision_row).collect())
    }

    /// Wait up to `seconds` for something to change in the conversation.
    /// Call this in a loop while the conversation is on screen, off the
    /// main thread, starting from the `seq` that `chat` gave.
    pub fn chat_wait(&self, since: u64, seconds: u32) -> Result<ChatNews> {
        // Don't hold the lock while waiting on the network.
        let client = client_of(&self.lock())?.clone();
        let feed: Changes = client.get_slow(&format!("/v1/changes?since={since}&wait={}", seconds.min(55)), seconds as u64 + 10)?;
        Ok(ChatNews {
            seq: feed.seq.max(since),
            changed: feed.changes.iter().any(|c| c.kind == "chat"),
            asks: feed.changes.iter().any(|c| c.kind == "approval" || c.kind == "workflow"),
        })
    }

    /// Have the box forget a conversation; a thread goes with it.
    pub fn forget_chat(&self, thread: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.delete(&format!("/v1/chat?thread={thread}"))?;
        Ok(())
    }

    // ---- the model ----

    /// Whether the box has a model to ask, and which.
    pub fn model(&self) -> Result<ModelRow> {
        let inner = self.lock();
        Ok(model_row(client_of(&inner)?.get("/v1/model")?))
    }

    /// Give the box a model key. The box tries it first and keeps it
    /// only if the model's service accepts it.
    pub fn set_model_key(&self, key: String) -> Result<ModelRow> {
        let inner = self.lock();
        let set = sprite_proto::ModelSet { key: Some(key), model: None };
        Ok(model_row(client_of(&inner)?.put("/v1/model", &set)?))
    }

    /// Which voice service calls go through, and whether the box has
    /// the key for OpenAI's.
    pub fn voice(&self) -> Result<VoiceRow> {
        let inner = self.lock();
        let now: sprite_proto::VoiceInfo = client_of(&inner)?.get("/v1/voice/info")?;
        Ok(VoiceRow {
            provider: now.provider,
            openai: now.openai,
        })
    }

    /// Choose the voice service ("mistral" or "openai"), give the key
    /// for OpenAI's, or both; an empty key takes it away. The next call
    /// uses it.
    pub fn set_voice(&self, provider: Option<String>, openai_key: Option<String>) -> Result<VoiceRow> {
        let inner = self.lock();
        let set = sprite_proto::VoiceSet { provider, openai_key };
        let now: sprite_proto::VoiceInfo = client_of(&inner)?.put("/v1/voice", &set)?;
        Ok(VoiceRow {
            provider: now.provider,
            openai: now.openai,
        })
    }

    pub fn choose_model(&self, model: String) -> Result<ModelRow> {
        let inner = self.lock();
        let set = sprite_proto::ModelSet { key: None, model: Some(model) };
        Ok(model_row(client_of(&inner)?.put("/v1/model", &set)?))
    }

    /// Take the key away. Workflows that need a model are switched off.
    pub fn remove_model_key(&self) -> Result<ModelRow> {
        let inner = self.lock();
        Ok(model_row(client_of(&inner)?.delete("/v1/model")?))
    }

    /// What the model was used for over the last days, today included,
    /// newest day first.
    pub fn model_use(&self, days: u32) -> Result<Vec<ModelUseRow>> {
        let inner = self.lock();
        let all: Vec<sprite_proto::ModelUse> = client_of(&inner)?.get(&format!("/v1/model/use?days={days}"))?;
        Ok(all
            .into_iter()
            .map(|u| {
                let (what, workflow) = work(&u.task, &u.step);
                ModelUseRow {
                    day: u.day,
                    what,
                    workflow,
                    model: u.model,
                    calls: u.calls,
                    failed: u.failed,
                    tokens_in: u.tokens_in,
                    tokens_out: u.tokens_out,
                    cached: u.cached,
                    took_ms: u.took_ms,
                }
            })
            .collect())
    }

    /// The latest requests to the model, newest first.
    pub fn model_calls(&self, limit: u32) -> Result<Vec<ModelCallRow>> {
        let inner = self.lock();
        let all: Vec<sprite_proto::ModelCall> = client_of(&inner)?.get(&format!("/v1/model/calls?limit={limit}"))?;
        Ok(all.into_iter().map(model_call_row).collect())
    }

    /// One request to the model with what the model answered.
    pub fn model_call(&self, id: u64) -> Result<ModelCallDetail> {
        let inner = self.lock();
        let full: sprite_proto::ModelCallFull = client_of(&inner)?.get(&format!("/v1/model/calls/{id}"))?;
        Ok(ModelCallDetail {
            answer: answer_text(&full.answer),
            call: model_call_row(full.call),
        })
    }

    /// The machine the box runs on.
    pub fn machine(&self) -> Result<MachineRow> {
        let inner = self.lock();
        let m: sprite_proto::Machine = client_of(&inner)?.get("/v1/machine")?;
        Ok(MachineRow {
            name: if m.device.is_empty() { m.cpu.clone() } else { m.device },
            cpu: m.cpu,
            cores: m.cores,
            memory_mb: m.memory_usable_mb,
            memory_free_mb: m.memory_free_mb,
            disk_mb: m.disk_mb,
            disk_free_mb: m.disk_free_mb,
            accelerators: m
                .accelerators
                .into_iter()
                .map(|a| AcceleratorRow {
                    name: if a.name.is_empty() { a.maker } else { a.name },
                    memory_mb: a.memory_mb,
                })
                .collect(),
            local_models: m.local_models,
        })
    }

    // ---- this broke for me ----

    /// Say that something went wrong. `place` is where in the app it was
    /// said: `chat`, `workflow`, `card`, or a screen's name. The box keeps
    /// it with the experiments that are on at this moment.
    pub fn report_problem(&self, place: String, about: ProblemAbout, kind: ProblemKind, said: String) -> Result<ProblemRow> {
        let inner = self.lock();
        let client = client_of(&inner)?;
        let new = sprite_proto::ProblemNew {
            place,
            about: about_text(&about),
            kind: kind.to_box(),
            said: said.trim().chars().take(sprite_proto::PROBLEM_SAID_MAX).collect(),
        };
        let report: sprite_proto::ProblemReport = client.post("/v1/problems", &new)?;
        let known: Vec<sprite_proto::Experiment> = client.get("/v1/experiments").unwrap_or_default();
        Ok(problem_row(report, &known))
    }

    /// The latest reports, newest first.
    pub fn problems(&self, limit: u32) -> Result<Vec<ProblemRow>> {
        let inner = self.lock();
        let client = client_of(&inner)?;
        let all: Vec<sprite_proto::ProblemReport> = client.get(&format!("/v1/problems?limit={limit}"))?;
        let known: Vec<sprite_proto::Experiment> = client.get("/v1/experiments").unwrap_or_default();
        Ok(all.into_iter().map(|r| problem_row(r, &known)).collect())
    }

    /// A report was looked at.
    pub fn problem_seen(&self, id: u64) -> Result<()> {
        let inner = self.lock();
        client_of(&inner)?.post::<serde_json::Value>(&format!("/v1/problems/{id}/seen"), &serde_json::json!({}))?;
        Ok(())
    }

    /// What the box does differently for a while, each on or off.
    pub fn experiments(&self) -> Result<Vec<ExperimentRow>> {
        let inner = self.lock();
        Ok(experiment_rows(client_of(&inner)?.get("/v1/experiments")?))
    }

    /// Switch an experiment on or off: the list as it is then.
    pub fn set_experiment(&self, name: String, on: bool) -> Result<Vec<ExperimentRow>> {
        let inner = self.lock();
        Ok(experiment_rows(
            client_of(&inner)?.put("/v1/experiments", &sprite_proto::ExperimentSet { name, on })?,
        ))
    }

    // ---- sources ----

    /// The kinds of source this box can connect.
    pub fn connectors(&self) -> Result<Vec<ConnectorRow>> {
        let inner = self.lock();
        let list: Vec<sprite_proto::ConnectorInfo> = client_of(&inner)?.get("/v1/connectors")?;
        let names: HashMap<String, String> = list.iter().map(|c| (c.id.clone(), c.name.clone())).collect();
        Ok(list
            .into_iter()
            .map(|c| ConnectorRow {
                more_room: more_room(&c.asks()),
                uses: c.uses.iter().map(|id| names.get(id).cloned().unwrap_or_else(|| id.clone())).collect(),
                id: c.id,
                name: c.name,
                about: c.about,
                version: c.version,
                writes: c.writes,
                reaches: c.hosts,
                tools: c.actions.iter().filter(|a| a.approval == "never").map(|a| a.about.clone()).collect(),
                actions: c.actions.into_iter().filter(|a| a.approval != "never").map(|a| a.about).collect(),
                leaves: c.leaves,
                fed_by: c.fed_by,
                settings: c
                    .settings
                    .into_iter()
                    .map(|f| SettingRow {
                        required: f.default.is_none(),
                        default_value: f.default.unwrap_or_default(),
                        name: f.name,
                        label: f.label,
                        secret: f.secret,
                        help: f.help,
                        link: f.link,
                    })
                    .collect(),
            })
            .collect())
    }

    pub fn sources(&self) -> Result<Vec<SourceRow>> {
        let inner = self.lock();
        let list: Vec<sprite_proto::SourceInfo> = client_of(&inner)?.get("/v1/sources")?;
        Ok(list.into_iter().map(source_row).collect())
    }

    /// One source, with its newest log lines.
    pub fn source(&self, id: String) -> Result<SourceRow> {
        let inner = self.lock();
        Ok(source_row(client_of(&inner)?.get(&format!("/v1/sources/{id}"))?))
    }

    /// Connect a source. Its settings, secrets included, go to the box
    /// and are kept only there.
    pub fn add_source(&self, connector: String, name: String, settings: HashMap<String, String>) -> Result<SourceRow> {
        let inner = self.lock();
        let new = sprite_proto::NewSource {
            connector,
            name,
            settings: settings.into_iter().collect(),
            room: Default::default(),
        };
        Ok(source_row(client_of(&inner)?.post("/v1/sources", &new)?))
    }

    /// Connect a source whose plugin asks for more room than plugins
    /// usually get, after the person said yes to what it asks.
    pub fn add_source_with_room(&self, connector: String, name: String, settings: HashMap<String, String>) -> Result<SourceRow> {
        let inner = self.lock();
        let client = client_of(&inner)?;
        let list: Vec<sprite_proto::ConnectorInfo> = client.get("/v1/connectors")?;
        let room = list.iter().find(|c| c.id == connector).map(|c| c.asks()).unwrap_or_default();
        let new = sprite_proto::NewSource {
            connector,
            name,
            settings: settings.into_iter().collect(),
            room,
        };
        Ok(source_row(client.post("/v1/sources", &new)?))
    }

    pub fn pause_source(&self, id: String, paused: bool) -> Result<SourceRow> {
        let inner = self.lock();
        let change = sprite_proto::SourceChange {
            paused: Some(paused),
            ..Default::default()
        };
        Ok(source_row(client_of(&inner)?.post(&format!("/v1/sources/{id}"), &change)?))
    }

    /// Have a source look for new items now.
    pub fn refresh_source(&self, id: String) -> Result<SourceRow> {
        let inner = self.lock();
        let change = sprite_proto::SourceChange {
            refresh: true,
            ..Default::default()
        };
        Ok(source_row(client_of(&inner)?.post(&format!("/v1/sources/{id}"), &change)?))
    }

    /// Choose what of a source that stays on the box, health, may be read
    /// by the person's models, and by the assistants and workflows they
    /// let: these types and no others.
    pub fn share_source(&self, id: String, kinds: Vec<String>) -> Result<SourceRow> {
        let inner = self.lock();
        let change = sprite_proto::SourceChange {
            shared: Some(kinds),
            ..Default::default()
        };
        Ok(source_row(client_of(&inner)?.post(&format!("/v1/sources/{id}"), &change)?))
    }

    /// Remove a source and everything it brought in. Nothing else changes.
    pub fn remove_source(&self, id: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.delete(&format!("/v1/sources/{id}"))?;
        Ok(())
    }

    // ---- sources this phone feeds ----

    /// Send items of one type into a source this phone feeds. With `keep`,
    /// the source's other items of that type are dropped.
    pub fn feed_items(&self, source_id: String, kind: String, items: Vec<FedRow>, keep: Option<Vec<String>>) -> Result<()> {
        let inner = self.lock();
        let body = sprite_proto::FedItems {
            kind,
            items: items
                .into_iter()
                .map(|i| sprite_proto::FedItem {
                    id: i.id,
                    at: i.at,
                    title: i.title,
                    text: i.text,
                    fields: serde_json::from_str(&i.fields_json).unwrap_or_else(|_| serde_json::json!({})),
                })
                .collect(),
            keep,
        };
        let _: serde_json::Value = client_of(&inner)?.post(&format!("/v1/sources/{source_id}/items"), &body)?;
        Ok(())
    }

    /// What a source this phone feeds holds of one type, latest first.
    pub fn fed_items(&self, source_id: String, kind: String, limit: u32) -> Result<Vec<FedRow>> {
        let inner = self.lock();
        let list: Vec<sprite_proto::FedItem> = client_of(&inner)?.get(&format!("/v1/sources/{source_id}/items?kind={kind}&limit={limit}"))?;
        Ok(list
            .into_iter()
            .map(|i| FedRow {
                id: i.id,
                at: i.at,
                title: i.title,
                text: i.text,
                fields_json: i.fields.to_string(),
            })
            .collect())
    }

    // ---- plugins ----

    /// What the box has installed and what its index offers.
    pub fn plugin_offers(&self) -> Result<PluginOffers> {
        let inner = self.lock();
        let list: sprite_proto::PluginList = client_of(&inner)?.get_slow("/v1/plugins", 30)?;
        Ok(PluginOffers {
            problem: list.problem,
            plugins: list
                .plugins
                .into_iter()
                .map(|p| PluginOfferRow {
                    id: p.id,
                    name: p.name,
                    about: p.about,
                    installed: p.installed,
                    available: p.available,
                    removable: p.removable,
                    uses: p.uses,
                })
                .collect(),
        })
    }

    /// Have the box install a plugin from its index, or update it.
    pub fn install_plugin(&self, id: String) -> Result<()> {
        let inner = self.lock();
        let done: Result<serde_json::Value> = client_of(&inner)?.post_slow(&format!("/v1/plugins/{id}"), &serde_json::json!({}), 180);
        done.map(|_| ()).map_err(plainly)
    }

    /// Remove an installed plugin from the box.
    pub fn uninstall_plugin(&self, id: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.delete(&format!("/v1/plugins/{id}"))?;
        Ok(())
    }

    // ---- approvals ----

    /// What assistants asked to do: waiting first, then recent answers.
    pub fn approvals(&self) -> Result<Vec<ApprovalRow>> {
        let inner = self.lock();
        let list: Vec<sprite_proto::ApprovalInfo> = client_of(&inner)?.get("/v1/approvals")?;
        Ok(list.into_iter().map(approval_row).collect())
    }

    /// Approve or decline. Approving carries the action out, once.
    pub fn answer_approval(&self, id: String, approve: bool) -> Result<ApprovalRow> {
        let inner = self.lock();
        Ok(approval_row(
            client_of(&inner)?.post(&format!("/v1/approvals/{id}"), &sprite_proto::ApprovalAnswer { approve })?,
        ))
    }

    /// Take an assistant's access away, at once.
    pub fn revoke_assistant(&self, agent_id: String) -> Result<()> {
        let inner = self.lock();
        let _: serde_json::Value = client_of(&inner)?.delete(&format!("/v1/agents/{agent_id}"))?;
        Ok(())
    }

    /// Forget the box on this device: pairing, keys and local copies.
    pub fn forget(&self) -> Result<()> {
        let mut inner = self.lock();
        // The person key in the synced keychain stays: it belongs to the
        // person's other devices too.
        for name in [SECRET_DEVICE, SECRET_DATA, SECRET_HOUSEHOLD, SECRET_BOX, lease::SECRET_LEASE] {
            self.secrets.remove(name.into());
        }
        local::wipe(&self.dir)?;
        *inner = Inner {
            paired: None,
            client: None,
            index: Index::default(),
            seq: 0,
        };
        Ok(())
    }
}

impl Sprite {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn claim(&self, addr: &str, fingerprint: Option<&str>, code: &str, person_name: &str, device_name: &str) -> Result<()> {
        let mut inner = self.lock();
        if inner.paired.as_ref().is_some_and(|p| !p.waiting) {
            return Err(SpriteError::invalid("This phone is already paired with a Sprite"));
        }
        let (info, seen): (Info, String) = client::fetch_info(addr)?;
        if let Some(expected) = fingerprint {
            if !expected.eq_ignore_ascii_case(&seen) {
                return Err(SpriteError::Refused {
                    reason: "The computer at that address is not the Sprite this code came from".into(),
                });
            }
        }
        if info.claimed {
            return Err(SpriteError::Refused {
                reason: "This Sprite is already claimed".into(),
            });
        }
        let key = DeviceKey::generate();
        let pinned = Client::pinned(addr, &info.cert_pem, String::new(), DeviceKey::from_secret(&key.secret()).expect("32 bytes"))?;
        let req = ClaimRequest {
            code: code.trim().to_string(),
            person_name: person_name.trim().to_string(),
            device_name: device_name.trim().to_string(),
            device_key: key.public_b64(),
            person_key: String::new(),
        };
        let done: ClaimResponse = pinned.post_unsigned("/v1/claim", &req)?;

        self.now_paired(&mut inner, addr, info.cert_pem, seen, &key, done)
    }

    /// Keep what the box gave this device, and talk to it from now on.
    fn now_paired(&self, inner: &mut Inner, addr: &str, cert_pem: String, fingerprint: String, key: &DeviceKey, done: ClaimResponse) -> Result<()> {
        let unb = |s: &str| {
            unb64(s).map_err(|_| SpriteError::Refused {
                reason: "The box sent a key this app can't read".into(),
            })
        };
        self.secrets.set(SECRET_DEVICE.into(), key.secret().to_vec());
        self.secrets.set(SECRET_DATA.into(), unb(&done.data_key)?);
        self.secrets.set(SECRET_HOUSEHOLD.into(), unb(&done.household_key)?);
        let paired = Paired {
            addr: addr.to_string(),
            cert_pem,
            fingerprint,
            box_id: done.box_id,
            device_id: done.device_id,
            person_id: done.person_id,
            waiting: false,
        };
        local::save_paired(&self.dir, &paired)?;
        self.secrets.set(SECRET_BOX.into(), serde_json::to_vec(&paired).unwrap_or_default());
        inner.client = Some(connect(&paired, &self.secrets)?);
        inner.paired = Some(paired);
        Ok(())
    }

    /// Exchange updates for one note. Returns whether the local copy changed.
    fn sync_one(&self, inner: &mut Inner, id: &str, new_kind: Option<&str>) -> Result<bool> {
        let paired = inner.paired.as_ref().ok_or(SpriteError::NotPaired)?;
        let author = format!("device:{}", paired.device_id);
        let (note, mut entry) = match inner.index.notes.get(id) {
            Some(entry) => (local::load_note(&self.dir, id, entry.peer, &author)?, entry.clone()),
            None => {
                let peer = u64::from_le_bytes(random_bytes());
                let entry = NoteEntry {
                    kind: new_kind.unwrap_or("note").to_string(),
                    title: String::new(),
                    updated_at: 0,
                    peer,
                    box_vv: String::new(),
                    unsynced: false,
                    archived: false,
                };
                (Note::new(peer, &author)?, entry)
            }
        };
        let box_vv = unb64(&entry.box_vv).unwrap_or_default();
        let req = SyncRequest {
            kind: entry.kind.clone(),
            have: b64(&note.version_vector()),
            updates: b64(&note.updates_since(&box_vv)?),
        };
        let resp: SyncResponse = client_of(inner)?.post(&format!("/v1/notes/{id}/sync"), &req)?;
        let changed = !note.merge(&unb64(&resp.updates).unwrap_or_default())?.is_empty();
        entry.box_vv = resp.vv;
        entry.unsynced = false;
        entry.kind = resp.summary.kind;
        entry.archived = resp.summary.archived;
        entry.updated_at = resp.summary.updated_at;
        entry.title = note.display_title();
        local::save_note(&self.dir, id, &note)?;
        inner.index.notes.insert(id.to_string(), entry);
        Ok(changed)
    }
}

/// A note open in an editor. Edits are saved on the device as they are made.
#[derive(uniffi::Object)]
pub struct OpenNote {
    id: String,
    sprite: Arc<Sprite>,
    note: Mutex<Note>,
}

#[uniffi::export]
impl OpenNote {
    pub fn id(&self) -> String {
        self.id.clone()
    }

    pub fn title(&self) -> String {
        self.doc().display_title()
    }

    pub fn blocks(&self) -> Vec<BlockRow> {
        self.doc()
            .blocks()
            .into_iter()
            .map(|b| BlockRow {
                id: b.id,
                kind: b.kind.as_str().to_string(),
                level: b.level,
                checked: b.checked,
                text: b.text,
            })
            .collect()
    }

    pub fn markdown(&self) -> String {
        self.doc().to_markdown()
    }

    /// Who has written in this note, such as `device:…` and `agent:claude`.
    pub fn writers(&self) -> Vec<String> {
        let mut names: Vec<String> = self.doc().authors().into_iter().map(|(_, n)| n).collect();
        names.sort();
        names.dedup();
        names
    }

    /// Typed text: insert at a UTF-16 offset, as the text views report it.
    pub fn insert_text(&self, block: String, offset: u32, text: String) -> Result<()> {
        self.edit(&[Edit::InsertText {
            block,
            offset: offset as usize,
            text,
        }])
        .map(|_| ())
    }

    pub fn delete_text(&self, block: String, offset: u32, len: u32) -> Result<()> {
        self.edit(&[Edit::DeleteText {
            block,
            offset: offset as usize,
            len: len as usize,
        }])
        .map(|_| ())
    }

    /// Replace a block's text with what the text view now shows. Only the
    /// difference is recorded, so it merges like typed edits.
    pub fn set_text(&self, block: String, text: String) -> Result<()> {
        self.edit(&[Edit::SetText { block, text }]).map(|_| ())
    }

    /// Add a block after `after`, or at the end when `after` is nil.
    /// Returns the new block's id.
    pub fn add_block(&self, after: Option<String>, kind: String, text: String) -> Result<String> {
        let kind = BlockKind::parse(&kind).ok_or_else(|| SpriteError::invalid("Unknown kind of block"))?;
        let place = after.map(Place::After).unwrap_or(Place::End);
        let mut ids = self.edit(&[Edit::InsertBlock {
            place,
            block: NewBlock {
                kind,
                level: 0,
                checked: false,
                text,
            },
        }])?;
        Ok(ids.remove(0))
    }

    /// For a plain text view that shows one block per line: record the
    /// difference between `base` (the rows it showed before the keystroke)
    /// and `lines` (its text now, split at newlines) as small edits. Safe
    /// when the view is a moment behind the note. Returns the rows the view
    /// now shows; pass them as `base` next time.
    pub fn apply_lines(&self, base: Vec<BlockRow>, lines: Vec<String>) -> Result<Vec<BlockRow>> {
        let mut inner = self.sprite.lock();
        let note = self.doc();
        let shown = lines::apply_lines(&note, &base, &lines)?;
        self.saved(&mut inner, &note)?;
        Ok(shown)
    }

    pub fn delete_block(&self, block: String) -> Result<()> {
        self.edit(&[Edit::DeleteBlock { block }]).map(|_| ())
    }

    pub fn set_checked(&self, block: String, checked: bool) -> Result<()> {
        self.edit(&[Edit::SetChecked { block, checked }]).map(|_| ())
    }

    /// Make a block a heading, a list item and so on. `level` is how large
    /// a heading is, from 1, or how deep a list item is, from 0.
    pub fn set_kind(&self, block: String, kind: String, level: u8) -> Result<()> {
        let kind = BlockKind::parse(&kind).ok_or_else(|| SpriteError::invalid("Unknown kind of block"))?;
        self.edit(&[Edit::SetKind { block, kind, level }]).map(|_| ())
    }

    /// Swap a block with the one above or below it. At either end it stays.
    pub fn move_line(&self, block: String, down: bool) -> Result<()> {
        let ids: Vec<String> = self.doc().blocks().into_iter().map(|b| b.id).collect();
        let Some(at) = ids.iter().position(|id| *id == block) else { return Ok(()) };
        let place = if down {
            ids.get(at + 1).cloned().map(Place::After)
        } else {
            at.checked_sub(1).map(|i| Place::Before(ids[i].clone()))
        };
        let Some(place) = place else { return Ok(()) };
        self.edit(&[Edit::MoveBlock { block, place }]).map(|_| ())
    }

    /// The title it was given; empty when it goes by its first line.
    pub fn own_title(&self) -> String {
        self.doc().title()
    }

    pub fn set_title(&self, title: String) -> Result<()> {
        self.edit(&[Edit::SetTitle { title }]).map(|_| ())
    }

    /// Remember where the caret is before a sync, as bytes to hand back to
    /// [`OpenNote::resolve`] afterwards.
    pub fn anchor(&self, block: String, offset: u32) -> Result<Vec<u8>> {
        Ok(self.doc().anchor(&block, offset as usize)?.0)
    }

    /// Where a remembered caret is now; nil when its block was deleted.
    pub fn resolve(&self, anchor: Vec<u8>) -> Option<Caret> {
        self.doc()
            .resolve(&sprite_notes::Anchor(anchor))
            .map(|(block, offset)| Caret { block, offset: offset as u32 })
    }

    /// Send this note's edits to the box and merge what others wrote.
    /// When the box can't be reached the edits stay on the device.
    pub fn sync(&self) -> Result<NoteChanges> {
        let mut inner = self.sprite.lock();
        let note = self.doc();
        let entry = inner
            .index
            .notes
            .get(&self.id)
            .cloned()
            .ok_or_else(|| SpriteError::invalid("That note isn't on this device"))?;
        let box_vv = unb64(&entry.box_vv).unwrap_or_default();
        let req = SyncRequest {
            kind: entry.kind.clone(),
            have: b64(&note.version_vector()),
            updates: b64(&note.updates_since(&box_vv)?),
        };
        let resp: SyncResponse = client_of(&inner)?.post(&format!("/v1/notes/{}/sync", self.id), &req)?;
        let changed = note.merge(&unb64(&resp.updates).unwrap_or_default())?;
        local::save_note(&self.sprite.dir, &self.id, &note)?;
        let entry = inner.index.notes.get_mut(&self.id).expect("checked above");
        entry.box_vv = resp.vv;
        entry.unsynced = false;
        entry.updated_at = resp.summary.updated_at;
        entry.title = note.display_title();
        local::save_index(&self.sprite.dir, &inner.index)?;
        Ok(NoteChanges {
            blocks: changed.blocks,
            structure: changed.structure,
            title: changed.title,
        })
    }
}

impl OpenNote {
    fn doc(&self) -> std::sync::MutexGuard<'_, Note> {
        self.note.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Apply edits, save the note on the device and mark it unsynced.
    fn edit(&self, edits: &[Edit]) -> Result<Vec<String>> {
        let mut inner = self.sprite.lock();
        let note = self.doc();
        let created = note.apply(edits)?;
        self.saved(&mut inner, &note)?;
        Ok(created)
    }

    /// Save the note on the device and mark it unsynced.
    fn saved(&self, inner: &mut Inner, note: &Note) -> Result<()> {
        local::save_note(&self.sprite.dir, &self.id, note)?;
        if let Some(entry) = inner.index.notes.get_mut(&self.id) {
            entry.unsynced = true;
            entry.updated_at = now();
            entry.title = note.display_title();
        }
        local::save_index(&self.sprite.dir, &inner.index)
    }
}

fn row(id: &str, e: &NoteEntry) -> NoteRow {
    NoteRow {
        id: id.to_string(),
        kind: e.kind.clone(),
        title: e.title.clone(),
        updated_at: e.updated_at,
        unsynced: e.unsynced,
    }
}

/// A box too old for a plugin says so with what its loader made of it:
/// what the person can do is all they need.
fn plainly(e: SpriteError) -> SpriteError {
    match e {
        SpriteError::Refused { reason } if reason.contains("the box may need an update first") => SpriteError::Refused {
            reason: "Update your box first. This plugin needs the newer version.".into(),
        },
        other => other,
    }
}

#[cfg(test)]
mod plainly_tests {
    use super::*;

    #[test]
    fn a_plugin_that_needs_a_newer_box_says_only_that() {
        let refused = |reason: &str| plainly(SpriteError::Refused { reason: reason.into() }).to_string();
        let said = "home-assistant is not a plugin this box can run: it needs something this box does not offer; the box may need an update first: component imports instance";
        assert_eq!(refused(said), "Update your box first. This plugin needs the newer version.");
        assert_eq!(refused("no such plugin"), "no such plugin");
    }
}

fn client_of(inner: &Inner) -> Result<&Client> {
    inner.client.as_ref().ok_or(SpriteError::NotPaired)
}

fn connect(paired: &Paired, secrets: &Arc<dyn SecretStore>) -> Result<Client> {
    let secret = secrets.get(SECRET_DEVICE.into()).ok_or(SpriteError::NotPaired)?;
    let key = DeviceKey::from_secret(&secret).map_err(|_| SpriteError::storage("the device key is damaged"))?;
    debug_assert_eq!(sha256_hex(&client::pem_to_der(&paired.cert_pem).unwrap_or_default()), paired.fingerprint);
    Client::pinned(&paired.addr, &paired.cert_pem, paired.device_id.clone(), key)
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}
