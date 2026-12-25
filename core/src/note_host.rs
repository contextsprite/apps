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
//! not which blocks a peer changed, so the mark is given only when every
//! writer a merge brought edits from is a writer on the box ([`box_writer`]).
//! A merge that also brought another device's edits marks nothing and takes
//! the mark off the blocks it changed: no mark rather than a wrong one.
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

/// What a version vector (`Note::version_vector`) says each peer has
/// written: peer -> its count, as the document library encodes it (a list of
/// pairs of variable-length numbers). Prototype: read by hand here because
/// sprite-notes does not say which peers a merge brought edits from; `None`
/// when the bytes are not that.
fn peers(vv: &[u8]) -> Option<HashMap<u64, u64>> {
    let mut at = 0;
    let mut number = || -> Option<u64> {
        let mut out = 0u64;
        for shift in (0..64).step_by(7) {
            let byte = *vv.get(at)?;
            at += 1;
            out |= u64::from(byte & 0x7f) << shift;
            if byte & 0x80 == 0 {
                return Some(out);
            }
        }
        None
    };
    let mut out = HashMap::new();
    for _ in 0..number()? {
        let peer = number()?;
        out.insert(peer, number()?);
    }
    (at == vv.len()).then_some(out)
}

/// The writer on the box that a merge brought edits from, when it brought
/// edits from the box only. `before` and `after` are the note's version
/// vectors around the merge and `authors` is who writes as each peer after
/// it. `None` when any of the edits came from a device (or from a writer the
/// note does not name, or the versions cannot be read): then nobody can say
/// which block was whose. Two different assistants in one merge are "box". The box writes every tool edit as a peer of its own (`Note::apply_at`).
pub fn box_writer(before: &[u8], after: &[u8], authors: &[(u64, String)]) -> Option<String> {
    let (before, after) = (peers(before)?, peers(after)?);
    let mut names: Vec<String> = Vec::new();
    for (peer, count) in &after {
        if before.get(peer) == Some(count) {
            continue;
        }
        let name = &authors.iter().find(|(p, _)| p == peer)?.1;
        if name.starts_with("device:") {
            return None;
        }
        names.push(name.clone());
    }
    // The box's own entry beside one assistant's is the box keeping the note,
    // not a second writer: the assistant is named.
    if names.iter().any(|name| name.starts_with("agent:")) {
        names.retain(|name| name.starts_with("agent:"));
    }
    names.sort();
    names.dedup();
    match names.len() {
        0 => None,
        1 => names.pop(),
        _ => Some("box".to_string()),
    }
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
        // moved past the edits as they are moved past it, and kept so: the
        // editor's next edits were made after these ones, and may not have
        // seen the batch either.
        let mut sent = std::mem::take(&mut self.sent);
        let done = self.apply_past(edits, sent.iter_mut().filter(|(n, _)| *n > seen).map(|(_, c)| c).collect(), &mut write);
        self.sent = sent;
        done
    }

    fn apply_past(
        &mut self,
        edits: &[Value],
        mut unseen: Vec<&mut Vec<Value>>,
        write: &mut dyn FnMut(&Edit) -> std::result::Result<Vec<String>, String>,
    ) -> std::result::Result<(), String> {
        for raw in edits {
            let op = raw.get("op").and_then(Value::as_str).unwrap_or("");
            if op == "set_mark" || op == "clear_mark" {
                return Err("Bold, links and other formatting cannot be kept in a note yet".into());
            }
            // Moved past what it had not seen, batch by batch, and each batch
            // past it in turn (`crossed`). A delete that unseen text was put
            // inside comes out in two pieces, the later one first; a join
            // brings the unseen text of the block it removes with it; an
            // edit of a block that was joined away becomes an edit of the
            // joined block.
            let mut pieces = vec![raw.clone()];
            let mut moved = Vec::with_capacity(unseen.len());
            for batch in &unseen {
                // Text or a kind for a block that was truly removed (not
                // joined into its neighbour) has nowhere to go: refused.
                let lost = |piece: &Value| {
                    matches!(piece["op"].as_str(), Some("insert_text" | "delete_text" | "set_kind" | "set_checked"))
                        && batch
                            .iter()
                            .any(|c| c["op"] == "delete_block" && !c["into"].is_object() && c["block"] == piece["block"])
                };
                if pieces.iter().any(lost) {
                    return Err("that block was removed on another device".into());
                }
                let mut clash = false;
                let (past, batch) = cross_each(pieces, (**batch).clone(), false, &mut clash);
                // Joined one way here and the other way there: neither block is left to hold the text.
                if clash {
                    return Err("those blocks were joined the other way round on another device".into());
                }
                pieces = past;
                moved.push(batch);
            }
            pieces.retain(|piece| !(piece["op"] == "delete_text" && piece["len"].as_u64() == Some(0)));
            let wrote = !pieces.is_empty();
            let mut made = Vec::new();
            for mut edit in pieces {
                // What the move rule reads and the note document does not.
                if let Some(fields) = edit.as_object_mut() {
                    for name in ["was", "from", "into"] {
                        fields.remove(name);
                    }
                }
                // A kind the note document does not know is kept as a paragraph.
                if edit.get("kind").and_then(Value::as_str).is_some_and(|k| BlockKind::parse(k).is_none()) {
                    edit["kind"] = json!("paragraph");
                }
                self.translate(&mut edit);
                let parsed: Edit = serde_json::from_value(edit).map_err(|e| e.to_string())?;
                made = write(&parsed)?;
            }
            // The person changed the block: it is no longer the box's last word.
            if let (true, Some(block)) = (wrote, raw.get("block").and_then(Value::as_str)) {
                let block = self.note_id(block);
                self.by.remove(&block);
            }
            // The unseen changes are moved past this edit only once the note
            // has taken it: a refused edit leaves them where they were.
            for (batch, moved) in unseen.iter_mut().zip(moved) {
                **batch = moved;
            }
            if let (true, Some(editor_id), Some(note_id)) = (op == "insert_block", raw.get("id").and_then(Value::as_str), made.first()) {
                self.to_note.insert(editor_id.to_string(), note_id.clone());
                self.to_editor.insert(note_id.clone(), editor_id.to_string());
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

    /// Host changes that take the editor from `before` to `after`. A removed
    /// block says where it was (`was`) and a moved one where it came from
    /// (`from`), so the page can read a place named by a block that left it.
    /// A removed block whose text now ends the block before it was joined
    /// into it: the removal says where the text went (`into`), after the
    /// text edits of that block, so typing in the removed block can follow.
    pub fn changes(&self, before: &[Block], after: &[Block]) -> Vec<Value> {
        let mut out = Vec::new();
        let mut order: Vec<String> = before.iter().map(|b| b.id.clone()).collect();
        let place = |order: &[String], id: &str| -> Value {
            match order.iter().position(|other| other == id) {
                Some(i) if i > 0 => json!({ "after": self.editor_id(&order[i - 1]) }),
                _ => json!("start"),
            }
        };
        let text_changes = |out: &mut Vec<Value>, b: &Block, a: &Block| {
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
        };
        // Joins: removed blocks right after a kept one, whose texts are the end of its new text.
        let mut joined: HashMap<&str, (&str, usize)> = HashMap::new();
        let mut i = 0;
        while i < before.len() {
            let mut j = i + 1;
            while j < before.len() && !after.iter().any(|a| a.id == before[j].id) {
                j += 1;
            }
            if let Some(kept) = after.iter().find(|a| a.id == before[i].id) {
                let mut tail = kept.text.as_str();
                for gone in before[i + 1..j].iter().rev() {
                    if gone.text.is_empty() || !tail.ends_with(&gone.text) || tail.len() - gone.text.len() < before[i].text.len() {
                        break;
                    }
                    tail = &tail[..tail.len() - gone.text.len()];
                    joined.insert(&gone.id, (&kept.id, tail.encode_utf16().count()));
                }
            }
            i = j;
        }
        let targets: Vec<&str> = joined.values().map(|(id, _)| *id).collect();
        for b in before {
            if let (true, Some(a)) = (targets.contains(&b.id.as_str()), after.iter().find(|a| a.id == b.id)) {
                text_changes(&mut out, b, a);
            }
        }
        for b in before {
            if !after.iter().any(|a| a.id == b.id) {
                let mut change = json!({ "op": "delete_block", "block": self.editor_id(&b.id), "was": place(&order, &b.id) });
                if let Some((into, offset)) = joined.get(b.id.as_str()) {
                    change["into"] = json!({ "block": self.editor_id(into), "offset": offset });
                }
                out.push(change);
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
                        out.push(json!({ "op": "move_block", "block": self.editor_id(&a.id), "at": at, "from": place(&order, &a.id) }));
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
                    if !targets.contains(&a.id.as_str()) {
                        text_changes(&mut out, b, a);
                    }
                }
            }
        }
        out
    }
}

fn after_of(place: &Value) -> Option<&str> {
    place.get("after").and_then(Value::as_str)
}

/// A move that goes somewhere.
fn real_move(by: &Value) -> bool {
    by["op"] == "move_block" && by["from"] != by["at"]
}

/// The block `by` takes out of its place, and the place it was in (null: it does not say).
fn taken(by: &Value) -> Option<(&str, &Value)> {
    if by["op"] == "delete_block" {
        return Some((by["block"].as_str()?, &by["was"]));
    }
    if real_move(by) {
        return Some((by["block"].as_str()?, &by["from"]));
    }
    None
}

/// The block `by` puts at a place.
fn placed(by: &Value) -> Option<(&str, &Value)> {
    if by["op"] == "insert_block" {
        return Some((by["id"].as_str()?, &by["at"]));
    }
    if real_move(by) {
        return Some((by["block"].as_str()?, &by["at"]));
    }
    None
}

/// Where a block is to go, after `by`. A place is the gap after a block.
/// "After a block `by` took away" is the gap that block was in. Two blocks
/// put into one gap: the person's comes first, so the other writer's (the
/// one moved with `tie`) goes on the far side of it.
fn goes(mut place: Value, by: &Value, tie: bool) -> Value {
    if let Some((id, was)) = taken(by)
        && !was.is_null()
        && after_of(&place) == Some(id)
    {
        place = was.clone();
    }
    if let Some((id, at)) = placed(by)
        && tie
        && place == *at
    {
        let side = if place == "end" || place.get("before").is_some() { "before" } else { "after" };
        place = json!({ side: id });
    }
    place
}

/// Where a block was (the gap it stood in), after `by`: a block put into that gap stands before it.
fn stood(mut place: Value, by: &Value) -> Value {
    if place.is_null() {
        return place;
    }
    if let Some((id, was)) = taken(by)
        && !was.is_null()
        && after_of(&place) == Some(id)
    {
        place = was.clone();
    }
    if let Some((id, at)) = placed(by)
        && place == *at
    {
        place = json!({ "after": id });
    }
    place
}

/// An offset in a block's text after the text edit `by` in that block.
fn along(x: u64, by: &Value, on_tie: bool) -> u64 {
    let at = by["offset"].as_u64().unwrap_or(0);
    match by["op"].as_str() {
        Some("insert_text") if at < x || (on_tie && at == x) => x + by["text"].as_str().unwrap_or("").encode_utf16().count() as u64,
        Some("delete_text") if at < x => x - by["len"].as_u64().unwrap_or(0).min(x - at),
        _ => x,
    }
}

/// An edit moved past another one that was made on the same note without
/// seeing it. `tie` says `edit` is the other writer's and gives way: the
/// person's text and the person's block come first where both put one at the
/// same place. Text put exactly where `edit` inserts goes after it, unless
/// `tie`: then it goes before. A delete that `by` put text inside is cut in
/// two around that text, the later piece first, so the pieces can be applied
/// in order and the text put there is kept.
///
/// Blocks. A removal says where the block was (`was`) and a move where it
/// came from (`from`), so a place named by a block the other writer took
/// away can be read without the note. A block both removed is removed once;
/// a block both moved goes where the person put it; a removal wins over a
/// move. An edit of a block the other writer removed is dropped (`apply_past`
/// refuses it first), unless the removal was a join (`into`): then it is an
/// edit of the joined block, where the text went.
///
/// The page and the binding have the same rule in one copy
/// (editor/src/bound/moves.ts), with `tie` the other way round, so both end
/// on one note. The cases in editor/test/notes-moves.json hold the two copies
/// to each other.
pub fn shifted(mut edit: Value, by: &Value, tie: bool) -> Vec<Value> {
    let op = edit["op"].as_str().unwrap_or("").to_string();
    // A move that goes nowhere is no edit: nothing of it is left to move past `by`.
    if op == "move_block" && !real_move(&edit) {
        return vec![];
    }
    let same_block = edit.get("block").is_some_and(Value::is_string) && edit.get("block") == by.get("block");
    if by["op"] == "delete_block" && same_block {
        let into = &by["into"];
        if op == "delete_block" || op == "move_block" || !into.is_object() {
            return vec![];
        }
        let add = into["offset"].as_u64().unwrap_or(0);
        let fields: &[&str] = match op.as_str() {
            "insert_text" | "delete_text" => &["offset"],
            "set_mark" | "clear_mark" => &["start", "end"],
            _ => return vec![],
        };
        edit["block"] = into["block"].clone();
        for field in fields {
            edit[*field] = json!(edit[*field].as_u64().unwrap_or(0) + add);
        }
        return vec![edit];
    }
    if real_move(by) && same_block {
        if op == "move_block" {
            if tie {
                return vec![];
            }
            edit["from"] = by["at"].clone();
            return vec![edit];
        }
        if op == "delete_block" {
            edit["was"] = by["at"].clone();
            return vec![edit];
        }
    }
    match op.as_str() {
        "insert_block" => {
            edit["at"] = goes(edit["at"].take(), by, tie);
            return vec![edit];
        }
        "move_block" => {
            let from = stood(edit.get("from").cloned().unwrap_or(Value::Null), by);
            let mut at = goes(edit["at"].take(), by, tie);
            // "After itself": the block it was to follow left the gap right after it, so it stays.
            if after_of(&at).is_some() && after_of(&at) == edit["block"].as_str() && !from.is_null() {
                at = from.clone();
            }
            edit["at"] = at;
            if !from.is_null() {
                edit["from"] = from;
            }
            return vec![edit];
        }
        "delete_block" => {
            let was = stood(edit.get("was").cloned().unwrap_or(Value::Null), by);
            if !was.is_null() {
                edit["was"] = was;
            }
            let into = edit.get("into").cloned().unwrap_or(Value::Null);
            if into.is_object() {
                let offset = into["offset"].as_u64().unwrap_or(0);
                let text = by["op"] == "insert_text" || by["op"] == "delete_text";
                // Text the other writer put in (or took out of) the block joined away
                // is put in (or taken out of) the joined block, before the block goes.
                if text && by["block"] == edit["block"] {
                    let mut piece = by.clone();
                    piece["block"] = into["block"].clone();
                    piece["offset"] = json!(by["offset"].as_u64().unwrap_or(0) + offset);
                    return vec![piece, edit];
                }
                if text && by["block"] == into["block"] {
                    edit["into"]["offset"] = json!(along(offset, by, tie));
                } else if by["op"] == "delete_block" && by["block"] == into["block"] {
                    if by["into"].is_object() {
                        edit["into"] = json!({ "block": by["into"]["block"], "offset": by["into"]["offset"].as_u64().unwrap_or(0) + offset });
                    } else if let Some(fields) = edit.as_object_mut() {
                        fields.remove("into");
                    }
                }
            }
            return vec![edit];
        }
        _ => {}
    }
    let text = |e: &Value| e["op"] == "insert_text" || e["op"] == "delete_text";
    if !same_block || !text(&edit) || !text(by) {
        return vec![edit];
    }
    let at = by["offset"].as_u64().unwrap_or(0);
    let put_len = by["text"].as_str().unwrap_or("").encode_utf16().count() as u64;
    match op.as_str() {
        "insert_text" => {
            let offset = edit["offset"].as_u64().unwrap_or(0);
            edit["offset"] = json!(along(offset, by, tie));
        }
        _ => {
            let start = edit["offset"].as_u64().unwrap_or(0);
            let end = start + edit["len"].as_u64().unwrap_or(0);
            if by["op"] == "insert_text" && start < at && at < end {
                let mut tail = edit.clone();
                tail["offset"] = json!(at + put_len);
                tail["len"] = json!(end - at);
                edit["len"] = json!(at - start);
                return vec![tail, edit];
            }
            // Text put right before the hole stays; text put right after it stays too.
            let (start, end) = (along(start, by, true), along(end, by, false));
            edit["offset"] = json!(start);
            edit["len"] = json!(end.saturating_sub(start));
        }
    }
    vec![edit]
}

/// Two lists of edits made on the same note without seeing each other, each
/// moved past the other: `(a after b, b after a)`. Every edit of one list is
/// moved past the other list as that list stands after the edits before it,
/// so `a` then the moved `b` gives the same text as `b` then the moved `a`.
/// Text or a block that both put at one place: `a`'s goes first, unless
/// `a_after`. The page has the same function (`cross` in editor/src/bound/moves.ts).
///
/// Two joins that go opposite ways (one writer joined a block into the one
/// the other writer joined into it) have no joined block to carry text to:
/// here both count as plain removals, and `apply_past` refuses the person's.
pub fn crossed(a: Vec<Value>, b: Vec<Value>, a_after: bool) -> (Vec<Value>, Vec<Value>) {
    cross_each(a, b, a_after, &mut false)
}

/// The joins in `a` and `b` that go opposite ways, as (index in `a`, index in `b`).
fn joined_both_ways(a: &[Value], b: &[Value]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    for (i, x) in a.iter().enumerate() {
        for (j, y) in b.iter().enumerate() {
            if x["op"] == "delete_block"
                && y["op"] == "delete_block"
                && x["into"].is_object()
                && x["into"]["block"] == y["block"]
                && y["into"]["block"] == x["block"]
            {
                out.push((i, j));
            }
        }
    }
    out
}

/// `crossed`, and `clash` is set when two joins went opposite ways.
fn cross_each(mut a: Vec<Value>, mut b: Vec<Value>, a_after: bool, clash: &mut bool) -> (Vec<Value>, Vec<Value>) {
    for (i, j) in joined_both_ways(&a, &b) {
        *clash = true;
        for edit in [&mut a[i], &mut b[j]] {
            if let Some(fields) = edit.as_object_mut() {
                fields.remove("into");
            }
        }
    }
    if a.is_empty() || b.is_empty() {
        return (a, b);
    }
    if a.len() == 1 && b.len() == 1 {
        let (x, y) = (a.into_iter().next().unwrap(), b.into_iter().next().unwrap());
        let moved = shifted(x.clone(), &y, a_after);
        return (moved, shifted(y, &x, !a_after));
    }
    if a.len() > 1 {
        let mut rest = a;
        let first = vec![rest.remove(0)];
        let (mut first, b) = cross_each(first, b, a_after, clash);
        let (rest, b) = cross_each(rest, b, a_after, clash);
        first.extend(rest);
        return (first, b);
    }
    let mut rest = b;
    let first = vec![rest.remove(0)];
    let (a, mut first) = cross_each(a, first, a_after, clash);
    let (a, rest) = cross_each(a, rest, a_after, clash);
    first.extend(rest);
    (a, first)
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
        let was = note.version_vector();
        note.merge(&unb64(&resp.updates).unwrap_or_default())?;
        let after = note.blocks();
        let by = box_writer(&was, &note.version_vector(), &note.authors());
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
            let was = self.note.version_vector();
            self.note.merge(&self.other.updates_since(&was).unwrap()).unwrap();
            let by = box_writer(&was, &self.note.version_vector(), &self.note.authors());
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
        let was = pair.note.version_vector();
        pair.note.merge(&phone.updates_since(&was).unwrap()).unwrap();
        let by = box_writer(&was, &pair.note.version_vector(), &pair.note.authors());
        assert_eq!(by, None);
        let sent = pair.state.merged(&before, &pair.note.blocks(), by.as_deref()).unwrap();
        assert_eq!(sent["marks"], json!({ ids[0].as_str(): null }));
        assert_eq!(pair.by(), [Value::Null, Value::Null]);
    }

    #[test]
    fn an_assistant_and_another_device_in_one_merge_leave_no_mark() {
        let mut pair = Pair::new();
        let ids = pair.ids();
        // An earlier box edit of the second block, marked.
        pair.remote(&[json!({ "op": "insert_text", "block": ids[1], "offset": 0, "text": "[box] " })]);
        assert_eq!(pair.by(), [Value::Null, json!("agent:test")]);
        // Between two looks at the box: the assistant edits the first block,
        // and the phone, through the box, edits the second.
        let version = pair.other.version();
        pair.box_writes(&version, &[json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": "[agent] " })]);
        let phone = Note::open(&pair.other.snapshot().unwrap(), 3, "device:phone").unwrap();
        phone
            .apply(&[Edit::InsertText {
                block: ids[1].clone(),
                offset: 0,
                text: "Phone. ".into(),
            }])
            .unwrap();
        pair.other.merge(&phone.updates_since(&pair.other.version_vector()).unwrap()).unwrap();
        let sent = pair.exchange().unwrap();
        assert_eq!(pair.texts(), ["[agent] First paragraph.", "Phone. [box] Second paragraph."]);
        // Nobody can say which block was whose: the phone's block is not
        // called the assistant's, and its old mark goes.
        assert_eq!(sent["marks"], json!({ ids[1].as_str(): null }));
        assert_eq!(pair.by(), [Value::Null, Value::Null]);
        // The next edit by the assistant alone is marked again.
        pair.remote(&[json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": "!" })]);
        assert_eq!(pair.by(), [json!("agent:test"), Value::Null]);
    }

    #[test]
    fn the_writers_of_a_merge_are_read_from_the_versions_around_it() {
        let pair = Pair::new();
        let ids = pair.ids();
        let was = pair.note.version_vector();
        assert_eq!(peers(&was).unwrap().keys().copied().collect::<Vec<_>>(), [1]);
        // Nothing new: nobody.
        assert_eq!(box_writer(&was, &was, &pair.note.authors()), None);
        // Two assistants in one merge: the box, without a name.
        for name in ["agent:one", "agent:two"] {
            let edit = Edit::InsertText {
                block: ids[0].clone(),
                offset: 0,
                text: "x".into(),
            };
            pair.other.apply_at(&pair.other.version(), name, &[edit]).unwrap();
        }
        pair.note.merge(&pair.other.updates_since(&was).unwrap()).unwrap();
        let now = pair.note.version_vector();
        assert_eq!(box_writer(&was, &now, &pair.note.authors()), Some("box".to_string()));
        // A writer the note does not name, or versions that cannot be read: nobody.
        assert_eq!(box_writer(&was, &now, &[]), None);
        assert_eq!(box_writer(b"\xff", &now, &pair.note.authors()), None);
    }

    /// The page's side of desktop/ui/sections/notes.js: the text it shows,
    /// and the edits the host has not answered yet.
    fn page_shows(text: &str, mine: &[Value], changes: &[Value]) -> String {
        let mut units: Vec<u16> = text.encode_utf16().collect();
        let mut changes = changes.to_vec();
        for edit in mine {
            changes = changes.into_iter().flat_map(|change| shifted(change, edit, true)).collect();
        }
        for change in &changes {
            let at = change["offset"].as_u64().unwrap() as usize;
            match change["op"].as_str() {
                Some("insert_text") => {
                    units.splice(at..at, change["text"].as_str().unwrap().encode_utf16());
                }
                Some("delete_text") => {
                    units.drain(at..at + change["len"].as_u64().unwrap() as usize);
                }
                _ => {}
            }
        }
        String::from_utf16(&units).unwrap()
    }

    #[test]
    fn text_typed_inside_what_the_box_deletes_is_kept_and_the_page_and_the_note_agree() {
        let mut pair = Pair::new();
        let ids = pair.ids();
        // "First paragraph.": the person types X between "r" and "s" (not
        // sent yet) while the box deletes "irs".
        let mine = [json!({ "op": "insert_text", "block": ids[0], "offset": 3, "text": "X" })];
        let changes = pair.remote(&[json!({ "op": "delete_text", "block": ids[0], "offset": 1, "len": 3 })]);
        assert_eq!(page_shows("FirXst paragraph.", &mine, &changes), "FXt paragraph.");
        pair.apply(&mine, 0).unwrap();
        assert_eq!(pair.texts()[0], "FXt paragraph.");
        // The next key, still before the change was shown, lands after the X.
        let next = [json!({ "op": "insert_text", "block": ids[0], "offset": 4, "text": "Y" })];
        assert_eq!(
            page_shows("FirXYst paragraph.", &[mine[0].clone(), next[0].clone()], &changes),
            "FXYt paragraph."
        );
        pair.apply(&next, 0).unwrap();
        assert_eq!(pair.texts()[0], "FXYt paragraph.");

        // The other way round: the person deletes "ara" (not sent yet) while
        // the box puts "[box]" inside it. The box's text is kept on both sides.
        let mut pair = Pair::new();
        let ids = pair.ids();
        let mine = [json!({ "op": "delete_text", "block": ids[0], "offset": 7, "len": 3 })];
        let changes = pair.remote(&[json!({ "op": "insert_text", "block": ids[0], "offset": 8, "text": "[box]" })]);
        assert_eq!(page_shows("First pgraph.", &mine, &changes), "First p[box]graph.");
        pair.apply(&mine, 0).unwrap();
        assert_eq!(pair.texts()[0], "First p[box]graph.");

        // The pieces of a cut delete, by themselves.
        let cut = shifted(
            json!({ "op": "delete_text", "block": "b", "offset": 1, "len": 2 }),
            &json!({ "op": "insert_text", "block": "b", "offset": 2, "text": "X" }),
            true,
        );
        assert_eq!(
            cut,
            [
                json!({ "op": "delete_text", "block": "b", "offset": 3, "len": 1 }),
                json!({ "op": "delete_text", "block": "b", "offset": 1, "len": 1 })
            ]
        );
    }

    /// The page of desktop/ui/sections/notes.js on one block: the text it
    /// shows, its edits the host has not been given (as made, and as they
    /// stand after the batches shown since), and the batches not shown yet.
    struct Page {
        block: String,
        units: Vec<u16>,
        seen: u64,
        calls: u64,
        /// (call number, edits as made, as they stand now, seen when made, given to the host)
        mine: Vec<(u64, Vec<Value>, Vec<Value>, u64, bool)>,
        coming: Vec<Value>,
    }

    impl Page {
        fn new(pair: &Pair) -> Self {
            let block = pair.ids()[0].clone();
            Page {
                block,
                units: pair.texts()[0].encode_utf16().collect(),
                seen: 0,
                calls: 0,
                mine: Vec::new(),
                coming: Vec::new(),
            }
        }

        fn text(&self) -> String {
            String::from_utf16(&self.units).unwrap()
        }

        fn put(&mut self, change: &Value) {
            let at = change["offset"].as_u64().unwrap() as usize;
            match change["op"].as_str() {
                Some("insert_text") => {
                    self.units.splice(at..at, change["text"].as_str().unwrap().encode_utf16());
                }
                Some("delete_text") => {
                    self.units.drain(at..at + change["len"].as_u64().unwrap() as usize);
                }
                _ => {}
            }
        }

        fn insert(&mut self, offset: usize, text: &str) {
            self.typed(json!({ "op": "insert_text", "block": self.block, "offset": offset, "text": text }));
        }

        fn delete(&mut self, offset: usize, len: usize) {
            self.typed(json!({ "op": "delete_text", "block": self.block, "offset": offset, "len": len }));
        }

        /// The person's edit: on the page at once, to the host later.
        fn typed(&mut self, edit: Value) {
            self.put(&edit);
            self.calls += 1;
            self.mine.push((self.calls, vec![edit.clone()], vec![edit], self.seen, false));
        }

        /// The box writes; the batch for the editor is on its way.
        fn box_writes(&mut self, pair: &mut Pair, edit: Value) {
            pair.remote(&[edit]);
            self.coming.extend(pair.last.clone());
        }

        /// The oldest edit not given to the host yet is given to it.
        fn send(&mut self, pair: &mut Pair) -> bool {
            let Some(next) = self.mine.iter_mut().find(|each| !each.4) else {
                return false;
            };
            next.4 = true;
            pair.apply(&next.1, next.3).unwrap();
            true
        }

        /// The oldest batch on its way is shown, as `show` in notes.js does.
        fn show(&mut self) -> bool {
            if self.coming.is_empty() {
                return false;
            }
            let batch = self.coming.remove(0);
            let applied = batch["applied"].as_u64().unwrap();
            self.mine.retain(|each| each.0 > applied);
            let mut changes = batch["changes"].as_array().unwrap().clone();
            for each in &mut self.mine {
                let (past, now) = crossed(changes, std::mem::take(&mut each.2), true);
                changes = past;
                each.2 = now;
            }
            self.seen = batch["counter"].as_u64().unwrap();
            for change in &changes {
                self.put(change);
            }
            true
        }

        fn settle(&mut self, pair: &mut Pair) {
            while self.send(pair) || self.show() {}
        }
    }

    #[test]
    fn the_box_replaces_text_the_person_types_inside_and_the_page_and_the_note_agree() {
        let mut pair = Pair::new();
        let mut page = Page::new(&pair);
        // "First paragraph.": the person types Z between "i" and "r" while
        // the box's replace_text puts "XY" for "ir": a delete and an insert in one batch.
        page.insert(2, "Z");
        let block = page.block.clone();
        pair.remote(&[json!({ "op": "replace_text", "block": block, "find": "ir", "replace": "XY" })]);
        page.coming.extend(pair.last.clone());
        assert_eq!(
            page.coming[0]["changes"],
            json!([
                { "op": "delete_text", "block": block, "offset": 1, "len": 2 },
                { "op": "insert_text", "block": block, "offset": 1, "text": "XY" }
            ])
        );
        page.show();
        page.send(&mut pair);
        assert_eq!(page.text(), "FZXYst paragraph.");
        assert_eq!(pair.texts()[0], "FZXYst paragraph.");
        // The next key, made after the batch was shown, is taken as it is.
        page.insert(2, "!");
        page.settle(&mut pair);
        assert_eq!(pair.texts()[0], "FZ!XYst paragraph.");
    }

    #[test]
    fn two_batches_before_an_edit_on_its_way_and_the_page_and_the_note_agree() {
        let mut pair = Pair::new();
        let mut page = Page::new(&pair);
        let block = page.block.clone();
        // The person types U after "Fir"; before the host has it the box
        // writes twice, the second time after the "F" its first write moved.
        page.insert(3, "U");
        page.box_writes(&mut pair, json!({ "op": "insert_text", "block": block, "offset": 0, "text": "12345" }));
        page.box_writes(&mut pair, json!({ "op": "insert_text", "block": block, "offset": 6, "text": "Z" }));
        page.show();
        page.show();
        assert_eq!(page.text(), "12345FZirUst paragraph.");
        page.send(&mut pair);
        assert_eq!(pair.texts()[0], "12345FZirUst paragraph.");

        // The same with the edit given to the host between the two batches,
        // and a second key typed after the first batch only.
        let mut pair = Pair::new();
        let mut page = Page::new(&pair);
        page.insert(3, "U");
        page.box_writes(&mut pair, json!({ "op": "insert_text", "block": block, "offset": 0, "text": "12345" }));
        page.box_writes(&mut pair, json!({ "op": "delete_text", "block": block, "offset": 6, "len": 4 }));
        page.show();
        page.insert(9, "V");
        assert_eq!(page.text(), "12345FirUVst paragraph.");
        page.send(&mut pair);
        page.show();
        page.send(&mut pair);
        assert_eq!(page.text(), "12345FUV paragraph.");
        assert_eq!(pair.texts()[0], "12345FUV paragraph.");
    }

    #[test]
    fn typing_and_box_writes_in_any_order_end_on_one_text() {
        // The same steps every run: a small generator, no clock.
        let mut seed = 0x2545_f491_4f6c_dd1du64;
        let mut next = move |below: usize| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % below.max(1) as u64) as usize
        };
        for round in 0..300 {
            let mut pair = Pair::new();
            let mut page = Page::new(&pair);
            let block = page.block.clone();
            for step in 0..24 {
                match next(6) {
                    0 | 1 => {
                        let len = page.units.len();
                        if len > 2 && next(3) == 0 {
                            let at = next(len - 1);
                            page.delete(at, 1 + next((len - at).min(4)));
                        } else {
                            page.insert(next(len + 1), ["p", "qq", "rrr"][next(3)]);
                        }
                    }
                    2 if page.coming.len() < 6 => {
                        let len = pair.other.blocks()[0].text.encode_utf16().count();
                        let edit = if len > 2 && next(3) == 0 {
                            let at = next(len - 1);
                            let len = 1 + next((len - at).min(4));
                            json!({ "op": "delete_text", "block": block, "offset": at, "len": len })
                        } else {
                            let at = next(len + 1);
                            let text = ["B", "CC", "DDD"][next(3)];
                            json!({ "op": "insert_text", "block": block, "offset": at, "text": text })
                        };
                        page.box_writes(&mut pair, edit);
                    }
                    2 => {
                        // The box rewrites a stretch: a delete and an insert in one batch.
                        let text = pair.other.blocks()[0].text.clone();
                        if text.len() > 3 && page.coming.len() < 6 {
                            let at = next(text.len() - 2);
                            let find = text[at..at + 2].to_string();
                            if text.matches(&find).count() == 1 {
                                page.box_writes(&mut pair, json!({ "op": "replace_text", "block": block, "find": find, "replace": "EE" }));
                            }
                        }
                    }
                    3 | 4 => {
                        page.show();
                    }
                    _ => {
                        page.send(&mut pair);
                    }
                }
                let _ = step;
            }
            page.settle(&mut pair);
            assert_eq!(page.text(), pair.texts()[0], "round {round}");
        }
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

    // ---- typing together: text, blocks and the caret (notes design, section 2, card 5) ----
    //
    // The host is the real one on the real note document. The page is the
    // model below, which follows desktop/ui/sections/notes.js and the
    // binding; the real page code is tested against a stand-in host in
    // editor/test/notes-page.test.ts. The two meet in the shared cases of
    // editor/test/notes-moves.json. All text is invented.

    impl Pair {
        fn of(markdown: &str) -> Self {
            let note = Note::from_markdown(1, "device:test", "Demo", markdown).unwrap();
            let other = Note::open(&note.snapshot().unwrap(), 2, "box").unwrap();
            Pair {
                note,
                other,
                state: HostState::default(),
                last: None,
            }
        }

        /// (id, text) of every block, as the editor is given them.
        fn shown(&self) -> Vec<(String, String)> {
            self.state.open(&self.note)["blocks"]
                .as_array()
                .unwrap()
                .iter()
                .map(|b| (b["id"].as_str().unwrap().to_string(), b["text"].as_str().unwrap().to_string()))
                .collect()
        }
    }

    /// A text after text edits of one block, in order.
    fn put_all(text: &str, edits: &[Value]) -> String {
        let mut units: Vec<u16> = text.encode_utf16().collect();
        for edit in edits {
            let at = edit["offset"].as_u64().unwrap() as usize;
            match edit["op"].as_str() {
                Some("insert_text") => {
                    units.splice(at..at, edit["text"].as_str().unwrap().encode_utf16());
                }
                Some("delete_text") => {
                    units.drain(at..at + edit["len"].as_u64().unwrap() as usize);
                }
                _ => {}
            }
        }
        String::from_utf16(&units).unwrap()
    }

    #[test]
    fn moves_the_shared_cases_end_on_one_text_on_the_host_and_on_the_page() {
        let file: Value = serde_json::from_str(include_str!("../../editor/test/notes-moves.json")).unwrap();
        let text = file["text"].as_str().unwrap();
        let cases = file["cases"].as_array().unwrap();
        assert!(cases.len() >= 19);
        for case in cases {
            let name = case["name"].as_str().unwrap();
            let want = case["want"].as_str().unwrap();
            let mut pair = Pair::of(text);
            let block = pair.ids()[0].clone();
            let named = |edits: &Value| -> Vec<Value> {
                let mut edits = edits.as_array().unwrap().clone();
                for edit in &mut edits {
                    edit["block"] = json!(block);
                }
                edits
            };
            let (page, the_box) = (named(&case["page"]), named(&case["box"]));
            // The rule by itself, both ways round.
            let (page_after, box_after) = crossed(page.clone(), the_box.clone(), false);
            assert_eq!(
                put_all(&put_all(text, &the_box), &page_after),
                want,
                "the person's edits after the box's: {name}"
            );
            assert_eq!(put_all(&put_all(text, &page), &box_after), want, "the box's edits after the person's: {name}");
            // The host: the box's edits are merged, then the person's arrive, made without them.
            let changes = pair.remote(&the_box);
            pair.apply(&page, 0).unwrap();
            assert_eq!(pair.texts()[0], want, "the note: {name}");
            // The page: its own edits, then the host's changes moved past them.
            let (shown, _) = crossed(changes, page.clone(), true);
            assert_eq!(put_all(&put_all(text, &page), &shown), want, "the page: {name}");
        }
    }

    #[test]
    fn blocks_the_box_adds_removes_and_moves_blocks_next_to_the_one_being_typed_in() {
        let mut pair = Pair::of("Alpha\n\nBravo\n\nCharlie");
        let ids = pair.ids();
        pair.remote(&[json!({ "op": "insert_block", "at": { "after": ids[0] }, "kind": "paragraph", "text": "Box" })]);
        pair.remote(&[json!({ "op": "delete_block", "block": ids[0] })]);
        pair.remote(&[json!({ "op": "move_block", "block": ids[2], "at": "start" })]);
        // Typed before any of the three was shown.
        pair.apply(&[json!({ "op": "insert_text", "block": ids[1], "offset": 5, "text": "!" })], 0)
            .unwrap();
        assert_eq!(pair.texts(), ["Charlie", "Box", "Bravo!"]);
    }

    #[test]
    fn blocks_both_add_a_block_after_the_same_block_and_the_persons_comes_first_on_both_sides() {
        let mut pair = Pair::of("Alpha\n\nBravo");
        let ids = pair.ids();
        let changes = pair.remote(&[json!({ "op": "insert_block", "at": { "after": ids[0] }, "kind": "paragraph", "text": "Box" })]);
        let mine = json!({ "op": "insert_block", "at": { "after": ids[0] }, "id": "p-1", "kind": "paragraph", "level": 0, "checked": false, "text": "Mine" });
        pair.apply(std::slice::from_ref(&mine), 0).unwrap();
        assert_eq!(pair.texts(), ["Alpha", "Mine", "Box", "Bravo"]);
        // The page has its own block after Alpha and is told to put the box's after that one.
        let (shown, _) = crossed(changes, vec![mine], true);
        assert_eq!(shown.len(), 1);
        assert_eq!(shown[0]["at"], json!({ "after": "p-1" }));
    }

    #[test]
    fn blocks_the_box_removes_the_block_being_typed_in_and_the_edit_is_refused() {
        // The design: an edit of a block the note no longer has is refused,
        // not put somewhere else, and the page reads the note again. The
        // removal wins; what was typed in that block is not kept.
        let mut pair = Pair::of("Alpha\n\nBravo");
        let ids = pair.ids();
        pair.remote(&[json!({ "op": "delete_block", "block": ids[1] })]);
        let why = pair
            .apply(&[json!({ "op": "insert_text", "block": ids[1], "offset": 5, "text": "!" })], 0)
            .unwrap_err();
        assert!(why.contains("removed"), "{why}");
        assert_eq!(pair.texts(), ["Alpha"]);
        // What the page reads again is the note, with both numbers.
        let opened = pair.state.open(&pair.note);
        assert_eq!((opened["counter"].as_u64(), opened["applied"].as_u64()), (Some(1), Some(1)));
        assert_eq!(opened["blocks"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn blocks_the_box_splits_the_block_being_typed_in() {
        // A split by the box: the tail deleted, a new block with it.
        for (offset, want) in [(2, ["HePllo", " World"]), (8, ["HelloP", " World"])] {
            let mut pair = Pair::of("Hello World");
            let ids = pair.ids();
            pair.remote(&[
                json!({ "op": "delete_text", "block": ids[0], "offset": 5, "len": 6 }),
                json!({ "op": "insert_block", "at": { "after": ids[0] }, "kind": "paragraph", "text": " World" }),
            ]);
            // Typed before the split was shown. After the split point the
            // text stays in the first block, at its end: kept, not carried over.
            pair.apply(&[json!({ "op": "insert_text", "block": ids[0], "offset": offset, "text": "P" })], 0)
                .unwrap();
            assert_eq!(pair.texts(), want);
        }
    }

    #[test]
    fn blocks_the_person_splits_and_joins_blocks_the_box_types_in() {
        // Split, the box typing in what becomes the second half: its text stays in the first block.
        let mut pair = Pair::of("Hello World");
        let ids = pair.ids();
        pair.remote(&[json!({ "op": "insert_text", "block": ids[0], "offset": 8, "text": "[box]" })]);
        pair.apply(
            &[
                json!({ "op": "delete_text", "block": ids[0], "offset": 5, "len": 6 }),
                json!({ "op": "insert_block", "at": { "after": ids[0] }, "id": "p-1", "kind": "paragraph", "level": 0, "checked": false, "text": " World" }),
            ],
            0,
        )
        .unwrap();
        assert_eq!(pair.texts(), ["Hello[box]", " World"]);

        // Join, the box typing in the first block.
        let mut pair = Pair::of("Hello\n\nWorld");
        let ids = pair.ids();
        pair.remote(&[json!({ "op": "insert_text", "block": ids[0], "offset": 0, "text": "[box] " })]);
        pair.apply(
            &[
                json!({ "op": "insert_text", "block": ids[0], "offset": 5, "text": "World" }),
                json!({ "op": "delete_block", "block": ids[1] }),
            ],
            0,
        )
        .unwrap();
        assert_eq!(pair.texts(), ["[box] HelloWorld"]);
    }

    // The person joins two blocks (the second block's text put into the
    // first, then the second removed) while the box types in the second.
    // The removal is sent as the binding sends a join: it says where the
    // block's text went (`into`), so the host carries the text the box wrote
    // in that block over to the joined block instead of losing it with the
    // block.
    #[test]
    fn blocks_the_person_joins_two_blocks_while_the_box_types_in_the_second() {
        let mut pair = Pair::of("Hello\n\nWorld");
        let ids = pair.ids();
        pair.remote(&[json!({ "op": "insert_text", "block": ids[1], "offset": 5, "text": "[box]" })]);
        pair.apply(
            &[
                json!({ "op": "insert_text", "block": ids[0], "offset": 5, "text": "World" }),
                json!({ "op": "delete_block", "block": ids[1], "was": { "after": ids[0] }, "into": { "block": ids[0], "offset": 5 } }),
            ],
            0,
        )
        .unwrap();
        assert!(pair.texts().concat().contains("[box]"), "the box's text is kept: {:?}", pair.texts());
        // At the place it belongs: after the text it was typed after.
        assert_eq!(pair.texts(), ["HelloWorld[box]"]);
        // The page, which has the join already, is told to put the box's text in the joined block.
        let stored = &pair.state.sent.last().unwrap().1;
        assert_eq!(stored, &[json!({ "op": "insert_text", "block": ids[0], "offset": 10, "text": "[box]" })]);
    }

    // The same the other way round. The box joins two blocks while the
    // person types in the second: the batch says the removal was a join, so
    // the person's edit is an edit of the joined block, not a refusal.
    #[test]
    fn blocks_the_box_joins_two_blocks_while_the_person_types_in_the_second() {
        let mut pair = Pair::of("Hello\n\nWorld");
        let ids = pair.ids();
        let changes = pair.remote(&[
            json!({ "op": "insert_text", "block": ids[0], "offset": 5, "text": "World" }),
            json!({ "op": "delete_block", "block": ids[1] }),
        ]);
        assert_eq!(
            changes,
            [
                json!({ "op": "insert_text", "block": ids[0], "offset": 5, "text": "World" }),
                json!({ "op": "delete_block", "block": ids[1], "was": { "after": ids[0] }, "into": { "block": ids[0], "offset": 5 } }),
            ]
        );
        pair.apply(&[json!({ "op": "insert_text", "block": ids[1], "offset": 5, "text": "!" })], 0)
            .expect("the person's text is kept");
        assert_eq!(pair.texts(), ["HelloWorld!"]);
        // The page shows the batch after its own edit and ends on the same text.
        let mine = vec![json!({ "op": "insert_text", "block": ids[1], "offset": 5, "text": "!" })];
        let (shown, _) = crossed(changes, mine, true);
        assert_eq!(shown[1], json!({ "op": "insert_text", "block": ids[0], "offset": 10, "text": "!" }));
    }

    // Blocks Alpha, Bravo, Charlie. The person adds a block after Charlie
    // while the box moves Charlie to the start. One rule on both ends: the
    // new block stays in the place it was put (where Charlie was), and
    // Charlie goes.
    #[test]
    fn blocks_the_box_moves_a_block_while_the_person_adds_one_after_it() {
        let mut pair = Pair::of("Alpha\n\nBravo\n\nCharlie");
        let mut sheet = Sheet::new(&pair);
        let ids = pair.ids();
        sheet.typed(vec![
            json!({ "op": "insert_block", "at": { "after": ids[2] }, "id": "p-1", "kind": "paragraph", "level": 0, "checked": false, "text": "Mine" }),
        ]);
        sheet.box_writes(&mut pair, &[json!({ "op": "move_block", "block": ids[2], "at": "start" })]);
        sheet.settle(&mut pair);
        assert_eq!(sheet.shown(), pair.shown(), "one order");
        assert_eq!(pair.texts(), ["Charlie", "Alpha", "Bravo", "Mine"]);
        assert_eq!(sheet.refused, 0);
    }

    /// Every edit of blocks one writer can make on these blocks, as the
    /// binding and the host send them, with a new block called `fresh`.
    fn block_edits(blocks: &[(String, String)], fresh: &str) -> Vec<Value> {
        let sheet = Sheet::of(blocks.to_vec());
        let mut out = Vec::new();
        let gaps: Vec<Value> = std::iter::once(json!("start")).chain(blocks.iter().map(|b| json!({ "after": b.0 }))).collect();
        for gap in &gaps {
            out.push(json!({ "op": "insert_block", "at": gap, "id": fresh, "kind": "paragraph", "level": 0, "checked": false, "text": fresh }));
        }
        for (i, (id, text)) in blocks.iter().enumerate() {
            out.push(json!({ "op": "delete_block", "block": id, "was": sheet.place(id) }));
            out.push(json!({ "op": "insert_text", "block": id, "offset": 1, "text": fresh }));
            if i > 0 {
                // A join, in one piece here: the text goes over and the block goes.
                let (before, len) = (&blocks[i - 1].0, blocks[i - 1].1.encode_utf16().count());
                out.push(json!([
                    { "op": "insert_text", "block": before, "offset": len, "text": text },
                    { "op": "delete_block", "block": id, "was": sheet.place(id), "into": { "block": before, "offset": len } },
                ]));
            }
            for gap in &gaps {
                if after_of(gap) != Some(id) {
                    out.push(json!({ "op": "move_block", "block": id, "at": gap, "from": sheet.place(id) }));
                }
            }
        }
        out
    }

    #[test]
    fn moves_every_pair_of_block_edits_ends_on_one_note_whichever_writer_goes_first() {
        let blocks: Vec<(String, String)> = [("a", "Aa"), ("b", "Bb"), ("c", "Cc")]
            .iter()
            .map(|(id, text)| (id.to_string(), text.to_string()))
            .collect();
        let list = |edit: &Value| edit.as_array().cloned().unwrap_or_else(|| vec![edit.clone()]);
        let after = |edits: &[Value]| {
            let mut sheet = Sheet::of(blocks.clone());
            for edit in edits {
                sheet.put(edit, false);
            }
            sheet.shown()
        };
        // One edit, and two in a row (the second made on what the first left).
        let runs = |names: [&str; 2]| -> Vec<Vec<Value>> {
            let mut out = Vec::new();
            for first in block_edits(&blocks, names[0]) {
                let first = list(&first);
                for second in block_edits(&after(&first), names[1]) {
                    out.push(first.iter().cloned().chain(list(&second)).collect());
                }
                out.push(first);
            }
            out
        };
        let (mut pairs, mut clashes, mut failed) = (0, 0, Vec::new());
        let boxes = runs(["x", "y"]);
        for page in runs(["p", "q"]) {
            for the_box in &boxes {
                let mut clash = false;
                let (page_after, box_after) = cross_each(page.clone(), the_box.clone(), false, &mut clash);
                // Two joins that go opposite ways: the host refuses the person's (tested below).
                if clash {
                    clashes += 1;
                    continue;
                }
                let run = |first: &[Value], then: &[Value]| after(&first.iter().chain(then).cloned().collect::<Vec<_>>());
                let (one, other) = (run(the_box, &page_after), run(&page, &box_after));
                pairs += 1;
                if one != other && failed.len() < 4 {
                    failed.push(format!("page {}\n box {}\n host {one:?}\n page {other:?}", json!(page), json!(the_box)));
                }
            }
        }
        assert!(
            pairs >= 100_000 && clashes * 100 < pairs,
            "{pairs} pairs, {clashes} with joins that go opposite ways"
        );
        println!("{pairs} pairs of block edits, {clashes} left out (joins that go opposite ways)");
        assert!(failed.is_empty(), "pairs that end on two notes, the first ones:\n{}", failed.join("\n\n"));
    }

    #[test]
    fn moves_the_shared_block_cases_end_on_one_note_whichever_writer_goes_first() {
        let file: Value = serde_json::from_str(include_str!("../../editor/test/notes-moves.json")).unwrap();
        let cases = file["blocks"]["cases"].as_array().unwrap();
        assert!(cases.len() >= 16);
        let pairs = |list: &Value| -> Vec<(String, String)> {
            list.as_array()
                .unwrap()
                .iter()
                .map(|b| (b[0].as_str().unwrap().to_string(), b[1].as_str().unwrap().to_string()))
                .collect()
        };
        for case in cases {
            let name = case["name"].as_str().unwrap();
            let (page, the_box) = (case["page"].as_array().unwrap().clone(), case["box"].as_array().unwrap().clone());
            let (page_after, box_after) = crossed(page.clone(), the_box.clone(), false);
            for (what, first, then) in [
                ("the person's edits after the box's", &the_box, &page_after),
                ("the box's edits after the person's", &page, &box_after),
            ] {
                let mut sheet = Sheet::of(pairs(&case["start"]));
                for edit in first.iter().chain(then) {
                    sheet.put(edit, false);
                }
                assert_eq!(sheet.shown(), pairs(&case["want"]), "{what}: {name}");
            }
        }
    }

    /// The page on every block: notes.js (`show`, the edits on their way)
    /// and the binding (where a new block goes, where the caret is).
    struct Sheet {
        blocks: Vec<(String, Vec<u16>)>,
        seen: u64,
        calls: u64,
        /// (call number, edits as made, as they stand now, seen when made, given to the host)
        mine: Vec<(u64, Vec<Value>, Vec<Value>, u64, bool)>,
        coming: Vec<Value>,
        /// Blocks the person removed, and the block before each.
        gone: HashMap<String, Option<String>>,
        caret: Option<(String, usize)>,
        made: u64,
        refused: u64,
    }

    impl Sheet {
        fn new(pair: &Pair) -> Self {
            let mut sheet = Sheet::of(Vec::new());
            sheet.read(pair);
            sheet
        }

        fn of(blocks: Vec<(String, String)>) -> Self {
            Sheet {
                blocks: blocks.into_iter().map(|(id, text)| (id, text.encode_utf16().collect())).collect(),
                seen: 0,
                calls: 0,
                mine: Vec::new(),
                coming: Vec::new(),
                gone: HashMap::new(),
                caret: None,
                made: 0,
                refused: 0,
            }
        }

        /// Where a block is, as the binding says it: "start" or after the block before it.
        fn place(&self, block: &str) -> Value {
            match self.blocks.iter().position(|b| b.0 == block) {
                Some(i) if i > 0 => json!({ "after": self.blocks[i - 1].0 }),
                _ => json!("start"),
            }
        }

        /// The note is read from the host, as after `open`.
        fn read(&mut self, pair: &Pair) {
            let opened = pair.state.open(&pair.note);
            self.blocks = pair.shown().into_iter().map(|(id, text)| (id, text.encode_utf16().collect())).collect();
            self.seen = opened["counter"].as_u64().unwrap();
            self.calls = opened["applied"].as_u64().unwrap();
            self.mine.clear();
            self.gone.clear();
            let seen = self.seen;
            self.coming.retain(|batch| batch["counter"].as_u64().unwrap() > seen);
            // The caret stays in its block if the block is still there, inside its text.
            self.caret = self.caret.take().and_then(|(block, offset)| {
                let len = self.blocks.iter().find(|b| b.0 == block)?.1.len();
                Some((block, offset.min(len)))
            });
        }

        fn shown(&self) -> Vec<(String, String)> {
            self.blocks.iter().map(|(id, units)| (id.clone(), String::from_utf16(units).unwrap())).collect()
        }

        fn index(&self, at: &Value) -> usize {
            if at == "start" {
                return 0;
            }
            if let Some(id) = at["after"].as_str() {
                let mut id = Some(id.to_string());
                while let Some(before) = id.as_ref().and_then(|now| self.gone.get(now)) {
                    id = before.clone();
                }
                let Some(id) = id else { return 0 };
                return self.blocks.iter().position(|b| b.0 == id).map_or(self.blocks.len(), |i| i + 1);
            }
            let id = at["before"].as_str().unwrap_or("");
            self.blocks.iter().position(|b| b.0 == id).unwrap_or(self.blocks.len())
        }

        fn put(&mut self, change: &Value, mine: bool) {
            let block = change["block"].as_str().unwrap_or("").to_string();
            let at = self.blocks.iter().position(|b| b.0 == block);
            let offset = change["offset"].as_u64().unwrap_or(0) as usize;
            match (change["op"].as_str(), at) {
                (Some("insert_text"), Some(i)) => {
                    let text: Vec<u16> = change["text"].as_str().unwrap().encode_utf16().collect();
                    match &mut self.caret {
                        Some((b, c)) if !mine && *b == block && offset < *c => *c += text.len(),
                        _ => {}
                    }
                    if mine {
                        self.caret = Some((block, offset + text.len()));
                    }
                    self.blocks[i].1.splice(offset..offset, text);
                }
                (Some("delete_text"), Some(i)) => {
                    let len = change["len"].as_u64().unwrap() as usize;
                    match &mut self.caret {
                        Some((b, c)) if !mine && *b == block && offset < *c => *c -= len.min(*c - offset),
                        _ => {}
                    }
                    if mine {
                        self.caret = Some((block, offset));
                    }
                    self.blocks[i].1.drain(offset..offset + len);
                }
                (Some("insert_block"), _) => {
                    let i = self.index(&change["at"]);
                    let id = change["id"].as_str().unwrap().to_string();
                    // A block the person removed and a merge brought back (another writer had moved it) is not gone.
                    self.gone.remove(&id);
                    self.blocks.insert(i, (id, change["text"].as_str().unwrap_or("").encode_utf16().collect()));
                }
                (Some("delete_block"), Some(i)) => {
                    if mine {
                        self.gone.insert(block.clone(), i.checked_sub(1).map(|before| self.blocks[before].0.clone()));
                    }
                    self.blocks.remove(i);
                    if self.caret.as_ref().is_some_and(|(b, _)| *b == block) {
                        self.caret = None;
                    }
                }
                (Some("move_block"), Some(i)) => {
                    let moved = self.blocks.remove(i);
                    let to = self.index(&change["at"]);
                    self.blocks.insert(to, moved);
                }
                _ => {}
            }
        }

        /// The person's edits: on the page at once, to the host later, as one call.
        fn typed(&mut self, mut edits: Vec<Value>) {
            for edit in &mut edits {
                // As the binding sends them: a removal says where the block
                // was, a move where it came from.
                let block = edit["block"].as_str().unwrap_or("").to_string();
                if edit["op"] == "delete_block" && edit.get("was").is_none() {
                    edit["was"] = self.place(&block);
                }
                if edit["op"] == "move_block" && edit.get("from").is_none() {
                    edit["from"] = self.place(&block);
                }
                self.put(edit, true);
            }
            self.calls += 1;
            self.mine.push((self.calls, edits.clone(), edits, self.seen, false));
        }

        /// Enter at a place: the tail goes into a new block the page names.
        fn split(&mut self, i: usize, at: usize) {
            let (id, units) = self.blocks[i].clone();
            self.made += 1;
            let mut edits = Vec::new();
            if at < units.len() {
                edits.push(json!({ "op": "delete_text", "block": id, "offset": at, "len": units.len() - at }));
            }
            edits.push(json!({ "op": "insert_block", "at": { "after": id }, "id": format!("p-{}", self.made),
                "kind": "paragraph", "level": 0, "checked": false, "text": String::from_utf16(&units[at..]).unwrap() }));
            self.typed(edits);
        }

        /// Backspace at the start of a block: its text goes to the end of the one before.
        fn join(&mut self, i: usize) {
            let (id, units) = self.blocks[i].clone();
            let (before, len) = (self.blocks[i - 1].0.clone(), self.blocks[i - 1].1.len());
            let mut edits = Vec::new();
            if !units.is_empty() {
                edits.push(json!({ "op": "insert_text", "block": before, "offset": len, "text": String::from_utf16(&units).unwrap() }));
            }
            // A join of a block with text says where the text went.
            if units.is_empty() {
                edits.push(json!({ "op": "delete_block", "block": id }));
            } else {
                edits.push(json!({ "op": "delete_block", "block": id, "into": { "block": before, "offset": len } }));
            }
            self.typed(edits);
        }

        fn box_writes(&mut self, pair: &mut Pair, edits: &[Value]) {
            pair.remote(edits);
            self.coming.extend(pair.last.clone());
        }

        /// The oldest call not given to the host is given to it. A refusal: the page reads the note again.
        fn send(&mut self, pair: &mut Pair) -> bool {
            let Some(next) = self.mine.iter_mut().find(|each| !each.4) else {
                return false;
            };
            next.4 = true;
            if pair.apply(&next.1, next.3).is_err() {
                self.refused += 1;
                self.read(pair);
            }
            true
        }

        fn show(&mut self) -> bool {
            if self.coming.is_empty() {
                return false;
            }
            let batch = self.coming.remove(0);
            let applied = batch["applied"].as_u64().unwrap();
            self.mine.retain(|each| each.0 > applied);
            let mut changes = batch["changes"].as_array().unwrap().clone();
            for each in &mut self.mine {
                let (past, now) = crossed(changes, std::mem::take(&mut each.2), true);
                changes = past;
                each.2 = now;
            }
            self.seen = batch["counter"].as_u64().unwrap();
            for change in &changes {
                if !(change["op"] == "delete_text" && change["len"] == 0) {
                    self.put(change, false);
                }
            }
            true
        }

        fn settle(&mut self, pair: &mut Pair) {
            while self.send(pair) || self.show() {}
        }

        fn caret_is_valid(&self) -> bool {
            self.caret
                .as_ref()
                .is_none_or(|(block, offset)| self.blocks.iter().any(|b| b.0 == *block && *offset <= b.1.len()))
        }
    }

    /// One round of the random test. Both write text; blocks are put in,
    /// taken out, split, joined and moved by the box when `by` is `BOX`,
    /// split and joined by the person when it is `PERSON`, and by both in
    /// the same round when it is `BOTH`: then the person also moves and
    /// removes blocks.
    const BOX: u8 = 0;
    const PERSON: u8 = 1;
    const BOTH: u8 = 2;
    fn together_round(seed: u64, by: u8) -> u64 {
        let mut state = seed | 1;
        let mut next = move |below: usize| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state % below.max(1) as u64) as usize
        };
        let mut pair = Pair::of("First paragraph.\n\nSecond one.\n\nThird.");
        let mut sheet = Sheet::new(&pair);
        for step in 0..20 {
            match next(10) {
                0..=2 if !sheet.blocks.is_empty() => {
                    let i = next(sheet.blocks.len());
                    let (id, len) = (sheet.blocks[i].0.clone(), sheet.blocks[i].1.len());
                    if len > 2 && next(3) == 0 {
                        let at = next(len - 1);
                        let len = 1 + next((len - at).min(3));
                        sheet.typed(vec![json!({ "op": "delete_text", "block": id, "offset": at, "len": len })]);
                    } else {
                        let (at, text) = (next(len + 1), ["p", "qq", "rrr"][next(3)]);
                        sheet.typed(vec![json!({ "op": "insert_text", "block": id, "offset": at, "text": text })]);
                    }
                }
                3 if by != BOX && !sheet.blocks.is_empty() => {
                    let i = next(sheet.blocks.len());
                    if by == BOTH && sheet.blocks.len() > 1 && next(3) == 0 {
                        let id = sheet.blocks[i].0.clone();
                        if next(3) == 0 {
                            sheet.typed(vec![json!({ "op": "delete_block", "block": id })]);
                        } else {
                            // Where it goes is read with the block taken out, as the binding sends it.
                            let rest: Vec<&String> = sheet.blocks.iter().map(|b| &b.0).filter(|other| **other != id).collect();
                            let to = next(rest.len() + 1);
                            let at = if to == 0 { json!("start") } else { json!({ "after": rest[to - 1] }) };
                            sheet.typed(vec![json!({ "op": "move_block", "block": id, "at": at })]);
                        }
                    } else if i > 0 && next(2) == 0 {
                        sheet.join(i);
                    } else {
                        let at = next(sheet.blocks[i].1.len() + 1);
                        sheet.split(i, at);
                    }
                }
                4 if sheet.coming.len() < 6 => {
                    let blocks = pair.other.blocks();
                    // Both writers removed blocks until none was left.
                    if blocks.is_empty() {
                        continue;
                    }
                    let b = &blocks[next(blocks.len())];
                    let len = b.text.len();
                    let kind = next(4);
                    let edits = if len > 3 && kind == 0 {
                        let at = next(len - 1);
                        vec![json!({ "op": "delete_text", "block": b.id, "offset": at, "len": 1 + next((len - at).min(4)) })]
                    } else if len > 3 && kind == 1 {
                        let at = next(len - 2);
                        vec![
                            json!({ "op": "delete_text", "block": b.id, "offset": at, "len": 2 }),
                            json!({ "op": "insert_text", "block": b.id, "offset": at, "text": "EE" }),
                        ]
                    } else {
                        let (at, text) = (next(len + 1), ["B", "CC", "DDD"][next(3)]);
                        vec![json!({ "op": "insert_text", "block": b.id, "offset": at, "text": text })]
                    };
                    sheet.box_writes(&mut pair, &edits);
                }
                5 if by != PERSON && sheet.coming.len() < 6 => {
                    let blocks = pair.other.blocks();
                    // Both writers removed blocks until none was left.
                    if blocks.is_empty() {
                        continue;
                    }
                    let i = next(blocks.len());
                    let b = &blocks[i];
                    let edits = match next(5) {
                        0 => vec![json!({ "op": "insert_block", "at": { "after": b.id }, "kind": "paragraph", "text": "Box block" })],
                        1 if blocks.len() > 1 => vec![json!({ "op": "delete_block", "block": b.id })],
                        2 if b.text.len() > 1 => {
                            let at = next(b.text.len());
                            vec![
                                json!({ "op": "delete_text", "block": b.id, "offset": at, "len": b.text.len() - at }),
                                json!({ "op": "insert_block", "at": { "after": b.id }, "kind": "paragraph", "text": b.text[at..] }),
                            ]
                        }
                        3 if i > 0 && !b.text.is_empty() => vec![
                            json!({ "op": "insert_text", "block": blocks[i - 1].id, "offset": blocks[i - 1].text.len(), "text": b.text }),
                            json!({ "op": "delete_block", "block": b.id }),
                        ],
                        _ if blocks.len() > 1 => vec![json!({ "op": "move_block", "block": b.id, "at": if i == 0 { "end" } else { "start" } })],
                        _ => vec![],
                    };
                    if !edits.is_empty() {
                        sheet.box_writes(&mut pair, &edits);
                    }
                }
                6 | 7 => {
                    sheet.show();
                }
                _ => {
                    sheet.send(&mut pair);
                }
            }
            assert!(sheet.caret_is_valid(), "the caret after step {step}: {:?} in {:?}", sheet.caret, sheet.shown());
            // NOTES_TRACE=1 with NOTES_SEED says what each step left.
            if std::env::var("NOTES_TRACE").is_ok() {
                let short = |v: &Value| v.to_string().replace("\"op\":", "").replace("\"block\":", "");
                eprintln!(
                    "{step}: page {:?}\n   note {:?}\n   mine {}\n   coming {}",
                    sheet.shown().iter().map(|b| &b.0[..3]).collect::<Vec<_>>(),
                    pair.shown().iter().map(|b| &b.0[..3]).collect::<Vec<_>>(),
                    sheet
                        .mine
                        .iter()
                        .filter(|m| m.1.iter().any(|e| e["op"].as_str().unwrap().contains("block")))
                        .map(|m| format!("#{} seen {} sent {} {} NOW {}", m.0, m.3, m.4, short(&json!(m.1)), short(&json!(m.2))))
                        .collect::<Vec<_>>()
                        .join(" | "),
                    sheet
                        .coming
                        .iter()
                        .map(|c| format!("n{} applied {} {}", c["counter"], c["applied"], short(&c["changes"])))
                        .collect::<Vec<_>>()
                        .join(" | ")
                );
            }
        }
        sheet.settle(&mut pair);
        assert_eq!(sheet.shown(), pair.shown(), "the page and the note");
        assert!(sheet.caret_is_valid(), "the caret at rest: {:?} in {:?}", sheet.caret, sheet.shown());
        sheet.refused
    }

    #[test]
    fn any_order_1000_rounds_of_typing_and_block_moves_end_on_one_text_and_a_valid_caret() {
        // NOTES_SEED=<number> runs that one round again.
        let only: Option<u64> = std::env::var("NOTES_SEED").ok().and_then(|s| s.parse().ok());
        let first = 0x2545_f491_4f6c_dd1du64;
        let mut refused = 0;
        for round in 0..1000u64 {
            let seed = only.unwrap_or(first.wrapping_add(round.wrapping_mul(0x9e37_79b9_7f4a_7c15)));
            let by_box = only.map_or(round % 2 == 0, |_| std::env::var("NOTES_BY_BOX").is_ok());
            match std::panic::catch_unwind(|| together_round(seed, if by_box { BOX } else { PERSON })) {
                Ok(count) => refused += count,
                Err(why) => {
                    eprintln!(
                        "typing together, from the host: failed with seed {seed}{} (NOTES_SEED={seed}{} runs it again)",
                        if by_box {
                            ", blocks moved by the box"
                        } else {
                            ", blocks moved by the person"
                        },
                        if by_box { " NOTES_BY_BOX=1" } else { "" }
                    );
                    std::panic::resume_unwind(why);
                }
            }
            if only.is_some() {
                break;
            }
        }
        // The refusal and the reading again are part of what is tested.
        assert!(only.is_some() || refused > 0, "no round had a refused edit");
    }

    #[test]
    fn any_order_1000_rounds_with_blocks_moved_by_both_writers_in_one_round_end_on_one_note() {
        // NOTES_SEED=<number> runs that one round again.
        let only: Option<u64> = std::env::var("NOTES_SEED").ok().and_then(|s| s.parse().ok());
        let first = 0x6a09_e667_f3bc_c909u64;
        println!("typing together, blocks moved by both writers: 1000 rounds, first seed {first}, step 11400714819323198485");
        for round in 0..1000u64 {
            let seed = only.unwrap_or(first.wrapping_add(round.wrapping_mul(0x9e37_79b9_7f4a_7c15)));
            if let Err(why) = std::panic::catch_unwind(|| together_round(seed, BOTH)) {
                eprintln!("typing together, blocks moved by both writers: failed with seed {seed} (NOTES_SEED={seed} runs it again)");
                std::panic::resume_unwind(why);
            }
            if only.is_some() {
                break;
            }
        }
    }
}
