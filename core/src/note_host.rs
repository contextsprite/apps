//! The host of the bound editor (editor/BINDING.md) on an open note.
//!
//! The editor shows blocks, sends small edits and is told small changes; the
//! note document stays here. Edits and changes are JSON in the vocabulary of
//! BINDING.md, which is the JSON of `sprite_notes::Edit` with an `id` on
//! `insert_block`.
//!
//! Two numbers keep the two sides in step:
//! - `counter` goes up with every batch of changes sent to the editor. The
//!   answer to `open` carries it, so a batch that is already in that answer
//!   is not shown twice. Each of the editor's edits says the counter it had
//!   seen; an edit made before a batch it had not seen is moved past it.
//! - `applied` counts the editor's calls. A batch of changes says how many
//!   had been applied when it was made, so the page can move the batch past
//!   the edits that were still on their way.
//!
//! A block that a writer on the box (the model or an assistant, any author
//! that is not a device) changed last is remembered in `by`, and the editor
//! is told, so it can show a quiet mark on it; the person's next edit of the
//! block takes it off. Prototype: this is kept in memory while the note is
//! open. The note document says who wrote as each peer (`Note::authors`) but
//! not which blocks a peer changed, so the writer is read from the authors a
//! merge added, and every block that merge changed is taken to be theirs.
//!
//! Prototype: marks are refused (the note document has none), and block ids
//! made by the editor are kept in a map in memory because the note document
//! names its own blocks.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use sprite_notes::{Block, BlockKind, Edit, Note};
use sprite_proto::{SyncRequest, SyncResponse, b64, unb64};

use crate::{OpenNote, Result, SpriteError, client_of, local};

/// How many batches of changes are remembered for edits that had not seen them.
const REMEMBERED: usize = 256;

/// The part that needs no box: ids, the two numbers, and what was sent.
#[derive(Default)]
pub struct HostState {
    /// Editor block id -> note block id, for blocks the editor made.
    to_note: HashMap<String, String>,
    to_editor: HashMap<String, String>,
    counter: u64,
    applied: u64,
    sent: Vec<(u64, Vec<Value>)>,
    /// Note block id -> the writer on the box that changed it last.
    by: HashMap<String, String>,
}

/// The writer on the box that a merge brought edits from: an author the
/// note did not have before it, who is not a device. The box writes every
/// tool edit as a new author entry (`Note::apply_at`).
pub fn box_writer(before: &[(u64, String)], after: &[(u64, String)]) -> Option<String> {
    after
        .iter()
        .rev()
        .find(|entry| !entry.1.starts_with("device:") && !before.contains(entry))
        .map(|(_, name)| name.clone())
}

impl HostState {
    fn note_id(&self, editor_id: &str) -> String {
        self.to_note.get(editor_id).cloned().unwrap_or_else(|| editor_id.to_string())
    }

    fn editor_id(&self, note_id: &str) -> String {
        self.to_editor.get(note_id).cloned().unwrap_or_else(|| note_id.to_string())
    }

    pub fn counter(&self) -> u64 {
        self.counter
    }

    /// The note as the editor is to show it, with where the host is.
    pub fn open(&self, note: &Note) -> Value {
        let blocks: Vec<Value> = note
            .blocks()
            .iter()
            .map(|b| {
                json!({ "id": self.editor_id(&b.id), "kind": b.kind.as_str(), "level": b.level,
                        "checked": b.checked, "text": b.text, "marks": [], "by": self.by.get(&b.id) })
            })
            .collect();
        json!({ "counter": self.counter, "applied": self.applied, "blocks": blocks })
    }

    /// Rewrite the editor's block ids to the note's, in "block" and in "at".
    fn translate(&self, edit: &mut Value) {
        if let Some(id) = edit.get("block").and_then(Value::as_str).map(str::to_string) {
            edit["block"] = Value::String(self.note_id(&id));
        }
        for side in ["after", "before"] {
            if let Some(id) = edit.get("at").and_then(|at| at.get(side)).and_then(Value::as_str).map(str::to_string) {
                edit["at"][side] = Value::String(self.note_id(&id));
            }
        }
    }

    /// Apply the editor's edits, made when it had seen changes up to `seen`.
    /// `Err` says why one was refused: it and the ones after it were not
    /// applied, and the editor must read the note again.
    pub fn apply(
        &mut self,
        edits: &[Value],
        seen: u64,
        mut write: impl FnMut(&Edit) -> std::result::Result<Vec<String>, String>,
    ) -> std::result::Result<(), String> {
        self.applied += 1;
        if seen > self.counter {
            return Err("the editor is ahead of the note".into());
        }
        if seen < self.counter && self.sent.first().is_none_or(|(first, _)| *first > seen + 1) {
            return Err("the editor is too far behind the note".into());
        }
        // What the editor had not seen when it made these edits. Each batch is
        // then moved past the edits, and kept so: the editor's next edits were
        // made after these ones, and may not have seen the batch either.
        let mut sent = std::mem::take(&mut self.sent);
        let done = self.apply_past(
            edits,
            sent.iter_mut().filter(|(n, _)| *n > seen).flat_map(|(_, c)| c.iter_mut()).collect(),
            &mut write,
        );
        self.sent = sent;
        done
    }

    fn apply_past(
        &mut self,
        edits: &[Value],
        mut unseen: Vec<&mut Value>,
        write: &mut dyn FnMut(&Edit) -> std::result::Result<Vec<String>, String>,
    ) -> std::result::Result<(), String> {
        for raw in edits {
            let op = raw.get("op").and_then(Value::as_str).unwrap_or("");
            if op == "set_mark" || op == "clear_mark" {
                return Err("Bold, links and other formatting cannot be kept in a note yet".into());
            }
            let mut edit = raw.clone();
            if let Some(block) = raw.get("block").and_then(Value::as_str)
                && unseen.iter().any(|c| c["op"] == "delete_block" && c["block"] == block)
            {
                return Err("that block was removed on another device".into());
            }
            for change in &unseen {
                shift(&mut edit, change, false);
            }
            // The unseen changes are moved past this edit only once the note
            // has taken it: a refused edit leaves them where they were.
            if op == "delete_text" && edit["len"].as_u64() == Some(0) {
                for change in &mut unseen {
                    shift(change, raw, true);
                }
                continue;
            }
            // A kind the note document does not know is kept as a paragraph.
            if edit.get("kind").and_then(Value::as_str).is_some_and(|k| BlockKind::parse(k).is_none()) {
                edit["kind"] = json!("paragraph");
            }
            self.translate(&mut edit);
            let editor_id = if op == "insert_block" {
                edit.get("id").and_then(Value::as_str).map(str::to_string)
            } else {
                None
            };
            let touched = edit.get("block").and_then(Value::as_str).map(str::to_string);
            let parsed: Edit = serde_json::from_value(edit).map_err(|e| e.to_string())?;
            let made = write(&parsed)?;
            // The person changed the block: it is no longer the box's last word.
            if let Some(block) = touched {
                self.by.remove(&block);
            }
            for change in &mut unseen {
                shift(change, raw, true);
            }
            if let (Some(editor_id), Some(note_id)) = (editor_id, made.first()) {
                self.to_note.insert(editor_id.clone(), note_id.clone());
                self.to_editor.insert(note_id.clone(), editor_id);
            }
        }
        Ok(())
    }

    /// Another writer's edits were merged: what to send the editor, if anything.
    /// `by` is the writer on the box they came from ([`box_writer`]), or
    /// `None` for another of the person's devices. `marks` in the answer says,
    /// for each block whose mark changed, who (or null: the mark goes).
    pub fn merged(&mut self, before: &[Block], after: &[Block], by: Option<&str>) -> Option<Value> {
        let changes = self.changes(before, after);
        if changes.is_empty() {
            return None;
        }
        let mut marks = serde_json::Map::new();
        for change in &changes {
            let key = match change["op"].as_str() {
                Some("insert_block") => "id",
                Some("move_block") => continue,
                _ => "block",
            };
            let Some(editor_id) = change[key].as_str() else { continue };
            let note_id = self.note_id(editor_id);
            match by {
                Some(name) if change["op"] != "delete_block" => {
                    self.by.insert(note_id, name.to_string());
                    marks.insert(editor_id.to_string(), json!(name));
                }
                _ => {
                    if self.by.remove(&note_id).is_some() {
                        marks.insert(editor_id.to_string(), Value::Null);
                    }
                }
            }
        }
        self.counter += 1;
        self.sent.push((self.counter, changes.clone()));
        if self.sent.len() > REMEMBERED {
            self.sent.remove(0);
        }
        Some(json!({ "counter": self.counter, "applied": self.applied, "changes": changes, "marks": marks }))
    }

    /// Host changes that take the editor from `before` to `after`.
    pub fn changes(&self, before: &[Block], after: &[Block]) -> Vec<Value> {
        let mut out = Vec::new();
        let mut order: Vec<String> = before.iter().map(|b| b.id.clone()).collect();
        for b in before {
            if !after.iter().any(|a| a.id == b.id) {
                out.push(json!({ "op": "delete_block", "block": self.editor_id(&b.id) }));
                order.retain(|id| id != &b.id);
            }
        }
        for (i, a) in after.iter().enumerate() {
            let at = if i == 0 {
                json!("start")
            } else {
                json!({ "after": self.editor_id(&after[i - 1].id) })
            };
            match before.iter().find(|b| b.id == a.id) {
                None => {
                    out.push(json!({ "op": "insert_block", "at": at, "id": self.editor_id(&a.id),
                        "kind": a.kind.as_str(), "level": a.level, "checked": a.checked, "text": a.text }));
                    order.insert(i, a.id.clone());
                }
                Some(b) => {
                    if order.get(i) != Some(&a.id) {
                        out.push(json!({ "op": "move_block", "block": self.editor_id(&a.id), "at": at }));
                        order.retain(|id| id != &a.id);
                        order.insert(i, a.id.clone());
                    }
                    if b.kind != a.kind || b.level != a.level {
                        out.push(json!({ "op": "set_kind", "block": self.editor_id(&a.id),
                            "kind": a.kind.as_str(), "level": a.level }));
                    }
                    if b.checked != a.checked {
                        out.push(json!({ "op": "set_checked", "block": self.editor_id(&a.id), "checked": a.checked }));
                    }
                    if b.text != a.text {
                        // Last run first, so every offset is still an offset in the old text.
                        for (offset, del, ins) in text_runs(&b.text, &a.text).into_iter().rev() {
                            if del > 0 {
                                out.push(json!({ "op": "delete_text", "block": self.editor_id(&a.id), "offset": offset, "len": del }));
                            }
                            if !ins.is_empty() {
                                out.push(json!({ "op": "insert_text", "block": self.editor_id(&a.id), "offset": offset, "text": ins }));
                            }
                        }
                    }
                }
            }
        }
        out
    }
}

/// Move a text edit past another one that was made on the same text without
/// seeing it. Text put exactly where `edit` inserts goes after it, unless
/// `tie`: then it goes before. The page has the same rule with `tie` the
/// other way round (desktop/ui/sections/notes.js), so both end on one text.
pub fn shift(edit: &mut Value, by: &Value, tie: bool) {
    if edit["block"] != by["block"] || !edit["block"].is_string() {
        return;
    }
    let at = by["offset"].as_u64().unwrap_or(0);
    let put = |x: u64, on_tie: bool| -> u64 {
        match by["op"].as_str() {
            Some("insert_text") if at < x || (on_tie && at == x) => x + by["text"].as_str().unwrap_or("").encode_utf16().count() as u64,
            Some("delete_text") if at < x => x - by["len"].as_u64().unwrap_or(0).min(x - at),
            _ => x,
        }
    };
    match edit["op"].as_str() {
        Some("insert_text") => {
            let offset = edit["offset"].as_u64().unwrap_or(0);
            edit["offset"] = json!(put(offset, tie));
        }
        Some("delete_text") => {
            let start = edit["offset"].as_u64().unwrap_or(0);
            let end = start + edit["len"].as_u64().unwrap_or(0);
            // Text put right before the hole stays; text put right after it stays too.
            let (start, end) = (put(start, true), put(end, false));
            edit["offset"] = json!(start);
            edit["len"] = json!(end.saturating_sub(start));
        }
        _ => {}
    }
}

/// The runs that differ between two texts, first to last, each as (offset in
/// the old text, units removed, text put there), in UTF-16 units. Text that
/// did not change is left alone, so a caret in it stays where it is. Compared
/// character by character, so a surrogate pair is never cut in two.
pub fn text_runs(before: &str, after: &str) -> Vec<(usize, usize, String)> {
    let a: Vec<char> = before.chars().collect();
    let b: Vec<char> = after.chars().collect();
    let mut start = 0;
    while start < a.len() && start < b.len() && a[start] == b[start] {
        start += 1;
    }
    let mut end = 0;
    while end < a.len() - start && end < b.len() - start && a[a.len() - 1 - end] == b[b.len() - 1 - end] {
        end += 1;
    }
    let units = |chars: &[char]| chars.iter().map(|c| c.len_utf16()).sum::<usize>();
    let lead = units(&a[..start]);
    let (a, b) = (&a[start..a.len() - end], &b[start..b.len() - end]);
    // Long-block fallback: a very long changed stretch is sent as one replaced run.
    if a.is_empty() || b.is_empty() || a.len() * b.len() > 4_000_000 {
        return vec![(lead, units(a), b.iter().collect())];
    }
    // common[i][j]: the longest common subsequence of a[i..] and b[j..].
    let width = b.len() + 1;
    let mut common = vec![0u32; (a.len() + 1) * width];
    for i in (0..a.len()).rev() {
        for j in (0..b.len()).rev() {
            common[i * width + j] = if a[i] == b[j] {
                common[(i + 1) * width + j + 1] + 1
            } else {
                common[(i + 1) * width + j].max(common[i * width + j + 1])
            };
        }
    }
    let mut runs: Vec<(usize, usize, String)> = Vec::new();
    let (mut i, mut j, mut at) = (0, 0, lead);
    let mut open = false;
    while i < a.len() || j < b.len() {
        if i < a.len() && j < b.len() && a[i] == b[j] {
            at += a[i].len_utf16();
            i += 1;
            j += 1;
            open = false;
            continue;
        }
        if !open {
            runs.push((at, 0, String::new()));
            open = true;
        }
        let run = runs.last_mut().unwrap();
        if j == b.len() || (i < a.len() && common[(i + 1) * width + j] >= common[i * width + j + 1]) {
            run.1 += a[i].len_utf16();
            at += a[i].len_utf16();
            i += 1;
        } else {
            run.2.push(b[j]);
            j += 1;
        }
    }
    runs
}

/// The host on a note this device holds: edits are saved on the device as
/// they are made, and `sync` exchanges them with the box.
pub struct NoteHost {
    note: Arc<OpenNote>,
    state: Mutex<HostState>,
}

impl NoteHost {
    pub fn new(note: Arc<OpenNote>) -> Arc<Self> {
        Arc::new(NoteHost { note, state: Mutex::default() })
    }

    fn state(&self) -> std::sync::MutexGuard<'_, HostState> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn id(&self) -> String {
        self.note.id()
    }

    pub fn title(&self) -> String {
        self.note.title()
    }

    /// `{ counter, applied, blocks }`.
    pub fn open(&self) -> Value {
        let state = self.state();
        state.open(&self.note.doc())
    }

    /// The editor's edits. `Err` is a refusal, in words for the person.
    pub fn apply(&self, edits: &[Value], seen: u64) -> std::result::Result<(), String> {
        let mut state = self.state();
        state.apply(edits, seen, |edit| self.note.edit(std::slice::from_ref(edit)).map_err(|e| e.to_string()))
    }

    /// This device has edits in this note that the box has not confirmed.
    pub fn unsent(&self) -> bool {
        self.note.sprite.lock().index.notes.get(&self.note.id).is_some_and(|e| e.unsynced)
    }

    /// Send this note's edits to the box and merge what others wrote: the
    /// same exchange as [`OpenNote::sync`], but nothing is held while the
    /// box answers, so typing goes on. Returns the changes for the editor
    /// (`{ counter, applied, changes, marks }`) when the merge changed what it shows.
    pub fn sync(&self) -> Result<Option<Value>> {
        let gone = || SpriteError::invalid("That note isn't on this device");
        let (client, req, had) = {
            let inner = self.note.sprite.lock();
            let note = self.note.doc();
            let entry = inner.index.notes.get(&self.note.id).ok_or_else(gone)?;
            let had = note.version_vector();
            let req = SyncRequest {
                kind: entry.kind.clone(),
                have: b64(&had),
                updates: b64(&note.updates_since(&unb64(&entry.box_vv).unwrap_or_default())?),
            };
            (client_of(&inner)?.clone(), req, had)
        };
        let resp: SyncResponse = client.post(&format!("/v1/notes/{}/sync", self.note.id), &req)?;

        let mut state = self.state();
        let mut inner = self.note.sprite.lock();
        let note = self.note.doc();
        // Typed while the box was answering: that is not on the box yet.
        let quiet = note.version_vector() == had;
        let before = note.blocks();
        let writers = note.authors();
        note.merge(&unb64(&resp.updates).unwrap_or_default())?;
        let after = note.blocks();
        let by = box_writer(&writers, &note.authors());
        local::save_note(&self.note.sprite.dir, &self.note.id, &note)?;
        let entry = inner.index.notes.get_mut(&self.note.id).ok_or_else(gone)?;
        entry.box_vv = resp.vv;
        entry.unsynced = !quiet;
        if quiet {
            entry.updated_at = resp.summary.updated_at;
        }
        entry.title = note.display_title();
        local::save_index(&self.note.sprite.dir, &inner.index)?;
        Ok(state.merged(&before, &after, by.as_deref()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A note on this device with the host's state, and the box's copy, which
    /// a writer on the box edits as the box's `update` tool does (`apply_at`).
    struct Pair {
        note: Note,
        other: Note,
        state: HostState,
        /// The last batch sent to the editor.
        last: Option<Value>,
    }

    impl Pair {
        fn new() -> Self {
            let note = Note::from_markdown(1, "device:test", "Demo", "First paragraph.\n\nSecond paragraph.").unwrap();
            let other = Note::open(&note.snapshot().unwrap(), 2, "box").unwrap();
            Pair {
                note,
                other,
                state: HostState::default(),
                last: None,
            }
        }

        fn ids(&self) -> Vec<String> {
            self.state.open(&self.note)["blocks"]
                .as_array()
                .unwrap()
                .iter()
                .map(|b| b["id"].as_str().unwrap().to_string())
                .collect()
        }

        fn apply(&mut self, edits: &[Value], seen: u64) -> std::result::Result<(), String> {
            let note = &self.note;
            self.state
                .apply(edits, seen, |edit| note.apply(std::slice::from_ref(edit)).map_err(|e| e.to_string()))
        }

        /// A writer on the box edits the box's copy, which has not seen what
        /// the editor typed since the last merge; this copy merges it.
        fn remote(&mut self, edits: &[Value]) -> Vec<Value> {
            let version = self.other.version();
            self.remote_at(&version, edits)
        }

        /// The same, against the version of the note the writer read.
        fn remote_at(&mut self, version: &[u8], edits: &[Value]) -> Vec<Value> {
            self.last = self.box_writes(version, edits).and_then(|()| self.exchange());
            self.other.merge(&self.note.updates_since(&self.other.version_vector()).unwrap()).unwrap();
            self.last.as_ref().map(|s| s["changes"].as_array().unwrap().clone()).unwrap_or_default()
        }

        /// The box's `update` tool: nothing reaches this device yet.
        fn box_writes(&mut self, version: &[u8], edits: &[Value]) -> Option<()> {
            let edits: Vec<Edit> = edits.iter().map(|e| serde_json::from_value(e.clone()).unwrap()).collect();
            if !edits.is_empty() {
                self.other.apply_at(version, "agent:test", &edits).unwrap();
            }
            Some(())
        }

        /// What `NoteHost::sync` does with the box's answer.
        fn exchange(&mut self) -> Option<Value> {
            let before = self.note.blocks();
            let writers = self.note.authors();
            self.note.merge(&self.other.updates_since(&self.note.version_vector()).unwrap()).unwrap();
            let by = box_writer(&writers, &self.note.authors());
            self.state.merged(&before, &self.note.blocks(), by.as_deref())
        }

        /// Who the editor is told changed each block last, by block id.
        fn by(&self) -> Vec<Value> {
            self.state.open(&self.note)["blocks"]
                .as_array()
                .unwrap()
                .iter()
                .map(|b| b["by"].clone())
                .collect()
        }

        fn texts(&self) -> Vec<String> {
            self.note.blocks().into_iter().map(|b| b.text).collect()
        }
    }

    /// Where the editor's own rule puts a caret after these changes (BINDING.md).
    fn shift_caret(block: &str, mut caret: usize, changes: &[Value]) -> usize {
        for c in changes {
            if c["block"].as_str() != Some(block) {
                continue;
            }
            let offset = c["offset"].as_u64().unwrap_or(0) as usize;
            match c["op"].as_str() {
                Some("insert_text") if offset < caret => caret += c["text"].as_str().unwrap_or("").encode_utf16().count(),
                Some("delete_text") if offset < caret => caret -= (c["len"].as_u64().unwrap_or(0) as usize).min(caret - offset),
                _ => {}
            }
        }
        caret
    }

    #[test]
    fn the_editors_edits_land_in_the_note_and_a_new_block_keeps_the_editors_id() {
        let mut pair = Pair::new();
        let first = pair.ids()[0].clone();
        pair.apply(
            &[
                json!({ "op": "insert_text", "block": first, "offset": 16, "text": " Typed here." }),
                json!({ "op": "insert_block", "at": { "after": first }, "id": "editor-made-1", "kind": "task", "level": 0, "checked": false, "text": "" }),
                json!({ "op": "insert_text", "block": "editor-made-1", "offset": 0, "text": "Buy milk" }),
                json!({ "op": "set_checked", "block": "editor-made-1", "checked": true }),
                json!({ "op": "insert_block", "at": "end", "id": "editor-made-2", "kind": "table", "level": 0, "checked": false, "text": "a kind the note does not know" }),
            ],
            0,
        )
        .unwrap();
        let blocks = pair.note.blocks();
        assert_eq!(blocks[0].text, "First paragraph. Typed here.");
        assert_eq!(
            (blocks[1].text.as_str(), blocks[1].kind.as_str(), blocks[1].checked),
            ("Buy milk", "task", true)
        );
        assert_eq!(blocks[3].kind.as_str(), "paragraph");
        // The editor goes on calling the block by the name it gave it.
        assert_eq!(pair.ids()[1], "editor-made-1");
        let opened = pair.state.open(&pair.note);
        assert_eq!((opened["counter"].as_u64(), opened["applied"].as_u64()), (Some(0), Some(1)));
    }

    #[test]
    fn a_remote_insert_before_the_caret_moves_it_as_the_document_says() {
        let mut pair = Pair::new();
        let ids = pair.ids();
        pair.apply(&[json!({ "op": "insert_text", "block": ids[0], "offset": 16, "text": " Typed here." })], 0)
            .unwrap();
        let caret = 5;
        let anchor = pair.note.anchor(&ids[0], caret).unwrap();
        let changes = pair.remote(&[
            json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": "[box] " }),
            json!({ "op": "insert_text", "block": ids[1], "offset": 17, "text": " The box added this." }),
            json!({ "op": "insert_block", "at": "end", "kind": "paragraph", "text": "A new block from the box." }),
        ]);
        assert_eq!(
            pair.texts(),
            [
                "[box] First paragraph. Typed here.",
                "Second paragraph. The box added this.",
                "A new block from the box."
            ]
        );
        assert_eq!(changes[0], json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": "[box] " }));
        assert!(changes.iter().any(|c| c["op"] == "insert_block" && c["text"] == "A new block from the box."));
        assert_eq!(pair.state.counter(), 1);
        let by_rule = shift_caret(&ids[0], caret, &changes);
        assert_eq!(by_rule, 11);
        assert_eq!(pair.note.resolve(&anchor).map(|(_, offset)| offset), Some(by_rule));

        // Both ends of the block the caret is in: two small inserts, and the caret stays on its letter.
        let anchor = pair.note.anchor(&ids[1], 6).unwrap();
        let changes = pair.remote(&[
            json!({ "op": "insert_text", "block": ids[1], "offset": 0, "text": "X" }),
            json!({ "op": "insert_text", "block": ids[1], "offset": 38, "text": "Y" }),
        ]);
        assert_eq!(changes.len(), 2, "{changes:?}");
        assert_eq!(pair.note.resolve(&anchor).map(|(_, offset)| offset), Some(shift_caret(&ids[1], 6, &changes)));
        assert_eq!(pair.state.counter(), 2);
        // A merge that changes nothing the editor shows sends nothing and counts nothing.
        assert!(pair.remote(&[]).is_empty());
        assert_eq!(pair.state.counter(), 2);
    }

    #[test]
    fn a_refused_edit_is_an_error_and_what_came_before_it_is_kept() {
        let mut pair = Pair::new();
        let ids = pair.ids();
        let why = pair
            .apply(
                &[
                    json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": "Kept. " }),
                    json!({ "op": "set_mark", "block": ids[0], "start": 0, "end": 5, "name": "bold", "value": true }),
                    json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": "Not applied. " }),
                ],
                0,
            )
            .unwrap_err();
        assert!(why.contains("formatting"), "{why}");
        assert_eq!(pair.texts()[0], "Kept. First paragraph.");
        // An offset past the end, a block that is not there, an edit that is not one.
        assert!(
            pair.apply(&[json!({ "op": "insert_text", "block": ids[0], "offset": 999, "text": "x" })], 0)
                .is_err()
        );
        assert!(
            pair.apply(&[json!({ "op": "insert_text", "block": "nowhere", "offset": 0, "text": "x" })], 0)
                .is_err()
        );
        assert!(pair.apply(&[json!({ "op": "dance" })], 0).is_err());
        assert!(
            pair.apply(&[json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": "x" })], 7)
                .is_err(),
            "ahead of the note"
        );
        assert_eq!(pair.texts(), ["Kept. First paragraph.", "Second paragraph."]);
        // Every call was counted, so the page knows which of its edits a batch of changes had seen.
        assert_eq!(pair.state.open(&pair.note)["applied"], 5);
    }

    #[test]
    fn an_edit_made_before_a_change_it_had_not_seen_lands_on_its_letters() {
        let mut pair = Pair::new();
        let ids = pair.ids();
        // The box writes at the start; the editor has not been told yet (seen 0)
        // and types after "First", then deletes "paragraph".
        pair.remote(&[json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": "[box] " })]);
        pair.apply(
            &[
                json!({ "op": "insert_text", "block": ids[0], "offset": 5, "text": "!" }),
                json!({ "op": "delete_text", "block": ids[0], "offset": 7, "len": 9 }),
            ],
            0,
        )
        .unwrap();
        assert_eq!(pair.texts()[0], "[box] First! .");
        // The next call was made after those edits, still without seeing the change.
        pair.apply(&[json!({ "op": "insert_text", "block": ids[0], "offset": 8, "text": "?" })], 0)
            .unwrap();
        assert_eq!(pair.texts()[0], "[box] First! .?");
        pair.apply(&[json!({ "op": "delete_text", "block": ids[0], "offset": 8, "len": 1 })], 0)
            .unwrap();
        // Once it has seen the change, offsets are taken as they are.
        pair.apply(&[json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": ">" })], 1)
            .unwrap();
        assert_eq!(pair.texts()[0], ">[box] First! .");
        // A block the box removed meanwhile: the edit is refused, not put somewhere else.
        pair.remote(&[json!({ "op": "delete_block", "block": ids[1] })]);
        assert!(
            pair.apply(&[json!({ "op": "insert_text", "block": ids[1], "offset": 0, "text": "x" })], 1)
                .is_err()
        );
    }

    #[test]
    fn a_refused_edit_does_not_move_the_changes_it_had_not_seen() {
        let mut pair = Pair::new();
        let ids = pair.ids();
        pair.remote(&[json!({ "op": "insert_text", "block": ids[0], "offset": 10, "text": "[box] " })]);
        // Refused by the note: it would have pulled the unseen change to the start.
        assert!(
            pair.apply(&[json!({ "op": "delete_text", "block": ids[0], "offset": 0, "len": 500 })], 0)
                .is_err()
        );
        assert_eq!(pair.texts()[0], "First para[box] graph.");
        // An edit before the unseen change, still without seeing it, stays where it was made.
        pair.apply(&[json!({ "op": "insert_text", "block": ids[0], "offset": 5, "text": "!" })], 0)
            .unwrap();
        assert_eq!(pair.texts()[0], "First! para[box] graph.");
    }

    // ---- the box as the second writer: the cases of the prototype 8 card ----

    #[test]
    fn a_the_box_edits_another_block_while_the_person_types_in_one() {
        let mut pair = Pair::new();
        let ids = pair.ids();
        pair.apply(&[json!({ "op": "insert_text", "block": ids[0], "offset": 16, "text": " Typ" })], 0)
            .unwrap();
        let changes = pair.remote(&[json!({ "op": "replace_text", "block": ids[1], "find": "Second", "replace": "2nd" })]);
        // Typed before the change was shown.
        pair.apply(&[json!({ "op": "insert_text", "block": ids[0], "offset": 20, "text": "ed." })], 0)
            .unwrap();
        assert_eq!(pair.texts(), ["First paragraph. Typed.", "2nd paragraph."]);
        // Only the box's block is touched, so the caret's block is not redrawn.
        assert!(changes.iter().all(|c| c["block"] == ids[1].as_str()), "{changes:?}");
        assert_eq!(pair.by(), [Value::Null, json!("agent:test")]);
        assert_eq!(pair.last.as_ref().unwrap()["marks"], json!({ ids[1].as_str(): "agent:test" }));
    }

    #[test]
    fn b_the_box_edits_the_same_block_before_the_caret() {
        let mut pair = Pair::new();
        let ids = pair.ids();
        pair.apply(&[json!({ "op": "insert_text", "block": ids[0], "offset": 16, "text": " Typ" })], 0)
            .unwrap();
        let anchor = pair.note.anchor(&ids[0], 20).unwrap();
        let changes = pair.remote(&[json!({ "op": "replace_text", "block": ids[0], "find": "First", "replace": "The first" })]);
        assert_eq!(pair.texts()[0], "The first paragraph. Typ");
        // The caret stays on its letter, by the editor's rule and by the document's.
        let caret = shift_caret(&ids[0], 20, &changes);
        assert_eq!(caret, 24);
        assert_eq!(pair.note.resolve(&anchor).map(|(_, offset)| offset), Some(caret));
        assert_eq!(pair.by()[0], "agent:test");
        // Keys pressed before the change was shown (seen 0) land after "Typ".
        pair.apply(&[json!({ "op": "insert_text", "block": ids[0], "offset": 20, "text": "ed." })], 0)
            .unwrap();
        assert_eq!(pair.texts()[0], "The first paragraph. Typed.");
        // The person edited the block: the mark is off.
        assert_eq!(pair.by(), [Value::Null, Value::Null]);
    }

    #[test]
    fn c_the_box_appends_a_block() {
        let mut pair = Pair::new();
        let ids = pair.ids();
        pair.apply(&[json!({ "op": "insert_text", "block": ids[1], "offset": 17, "text": " Mine." })], 0)
            .unwrap();
        let changes = pair.remote(&[json!({ "op": "insert_block", "at": "end", "kind": "task", "text": "From the box" })]);
        assert_eq!(pair.texts(), ["First paragraph.", "Second paragraph. Mine.", "From the box"]);
        assert_eq!(changes.len(), 1);
        assert_eq!((changes[0]["op"].as_str(), changes[0]["kind"].as_str()), (Some("insert_block"), Some("task")));
        assert_eq!(changes[0]["at"], json!({ "after": ids[1] }));
        assert_eq!(pair.by(), [Value::Null, Value::Null, json!("agent:test")]);
        // The person ticks it: an edit of the block, so the mark goes.
        let new = pair.ids()[2].clone();
        pair.apply(&[json!({ "op": "set_checked", "block": new, "checked": true })], 1).unwrap();
        assert_eq!(pair.by()[2], Value::Null);
    }

    #[test]
    fn d_the_box_edits_twice_while_this_device_is_away_and_both_arrive_in_one_merge() {
        let mut pair = Pair::new();
        let ids = pair.ids();
        let version = pair.other.version();
        pair.box_writes(&version, &[json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": "[1] " })]);
        let version = pair.other.version();
        pair.box_writes(&version, &[json!({ "op": "insert_block", "at": "end", "text": "Added while away" })]);
        // Meanwhile the person types here, with nothing sent.
        pair.apply(&[json!({ "op": "insert_text", "block": ids[0], "offset": 16, "text": " Offline words." })], 0)
            .unwrap();
        let sent = pair.exchange().unwrap();
        assert_eq!(pair.texts(), ["[1] First paragraph. Offline words.", "Second paragraph.", "Added while away"]);
        assert_eq!(sent["changes"].as_array().unwrap().len(), 2);
        assert_eq!(pair.by(), [json!("agent:test"), Value::Null, json!("agent:test")]);
    }

    #[test]
    fn e_the_box_edits_against_an_old_version_of_the_note() {
        let mut pair = Pair::new();
        let ids = pair.ids();
        // The assistant read the note here.
        let old = pair.other.version();
        // Since then the person rewrote the start of the first block and typed in the second; the box has both.
        pair.apply(
            &[
                json!({ "op": "delete_text", "block": ids[0], "offset": 0, "len": 5 }),
                json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": "Opening" }),
                json!({ "op": "insert_text", "block": ids[1], "offset": 17, "text": " Mine." }),
            ],
            0,
        )
        .unwrap();
        assert!(pair.remote(&[]).is_empty());
        let anchor = pair.note.anchor(&ids[0], 7).unwrap();
        // The assistant's edits were made on what it read.
        let changes = pair.remote_at(
            &old,
            &[
                json!({ "op": "insert_text", "block": ids[0], "offset": 16, "text": " (checked)" }),
                json!({ "op": "set_text", "block": ids[1], "text": "Second paragraph, reworded." }),
            ],
        );
        assert_eq!(pair.texts(), ["Opening paragraph. (checked)", "Second paragraph, reworded. Mine."]);
        // Nothing the person wrote is in a delete.
        assert!(changes.iter().all(|c| c["op"] != "delete_text" || c["block"] == ids[1].as_str()), "{changes:?}");
        assert_eq!(pair.note.resolve(&anchor).map(|(_, offset)| offset), Some(shift_caret(&ids[0], 7, &changes)));
        assert_eq!(pair.by(), [json!("agent:test"), json!("agent:test")]);
        // A version the box never gave out is refused by the document, and nothing changes.
        assert!(pair.other.apply_at(b"not a version", "agent:test", &[]).is_err());
    }

    #[test]
    fn another_device_of_the_person_takes_the_boxs_mark_off_and_leaves_none() {
        let mut pair = Pair::new();
        let ids = pair.ids();
        pair.remote(&[json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": "[box] " })]);
        assert_eq!(pair.by()[0], "agent:test");
        // The phone: a device author, with a peer of its own.
        let phone = Note::open(&pair.note.snapshot().unwrap(), 3, "device:phone").unwrap();
        phone
            .apply(&[
                Edit::InsertText {
                    block: ids[0].clone(),
                    offset: 0,
                    text: "Phone. ".into(),
                },
                Edit::InsertText {
                    block: ids[1].clone(),
                    offset: 0,
                    text: "Phone. ".into(),
                },
            ])
            .unwrap();
        let before = pair.note.blocks();
        let writers = pair.note.authors();
        pair.note.merge(&phone.updates_since(&pair.note.version_vector()).unwrap()).unwrap();
        let by = box_writer(&writers, &pair.note.authors());
        assert_eq!(by, None);
        let sent = pair.state.merged(&before, &pair.note.blocks(), by.as_deref()).unwrap();
        assert_eq!(sent["marks"], json!({ ids[0].as_str(): null }));
        assert_eq!(pair.by(), [Value::Null, Value::Null]);
    }

    #[test]
    fn text_runs_are_small_and_never_cut_a_pair() {
        assert_eq!(text_runs("ab", "XabY"), vec![(0, 0, "X".to_string()), (2, 0, "Y".to_string())]);
        assert_eq!(text_runs("a😀b", "a😁b"), vec![(1, 2, "😁".to_string())]);
        assert_eq!(text_runs("one two three", "one three"), vec![(5, 4, String::new())]);
        assert_eq!(text_runs("", "abc"), vec![(0, 0, "abc".to_string())]);
        // The long-block fallback: one replaced run.
        let (long_a, long_b) = ("a".repeat(3000), "b".repeat(3000));
        assert_eq!(text_runs(&long_a, &long_b), vec![(0, 3000, long_b.clone())]);
    }
}
