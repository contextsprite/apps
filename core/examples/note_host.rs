//! A host for the bound editor (editor/BINDING.md) that owns a real
//! sprite-notes document.
//!
//!   cargo run -p sprite-core --example note_host              # self-check and timings
//!   cargo run -p sprite-core --example note_host -- --stdio   # one JSON message per line
//!
//! Over stdio, each line in is one of
//!   {"open":true}             -> {"blocks":[…]}
//!   {"edits":[…]}             -> {"ok":true,"refused":[…]}      the editor's edits
//!   {"remote":[…]}            -> {"changes":[…]}                a second writer edits its own
//!                                                              copy; this copy merges it
//! Prototype: marks are refused (the note document has none yet), and block
//! ids made by the editor are kept in a map here because the note document
//! names its own blocks.

use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::time::Instant;

use serde_json::{Value, json};
use sprite_notes::{Block, Edit, Note};

type AnyResult<T> = Result<T, Box<dyn std::error::Error>>;

struct Host {
    /// The device's copy: the editor's edits go here.
    note: Note,
    /// Another writer's copy (the box, or the model), merged in on demand.
    other: Note,
    /// Editor block id -> note block id, for blocks the editor made.
    to_note: HashMap<String, String>,
    to_editor: HashMap<String, String>,
}

impl Host {
    fn new() -> AnyResult<Self> {
        let note = Note::from_markdown(1, "device:demo", "Demo", "First paragraph.\n\nSecond paragraph.")?;
        let other = Note::open(&note.snapshot()?, 2, "agent:demo")?;
        Ok(Host {
            note,
            other,
            to_note: HashMap::new(),
            to_editor: HashMap::new(),
        })
    }

    fn note_id(&self, editor_id: &str) -> String {
        self.to_note.get(editor_id).cloned().unwrap_or_else(|| editor_id.to_string())
    }

    fn editor_id(&self, note_id: &str) -> String {
        self.to_editor.get(note_id).cloned().unwrap_or_else(|| note_id.to_string())
    }

    fn block_json(&self, b: &Block) -> Value {
        json!({ "id": self.editor_id(&b.id), "kind": b.kind.as_str(), "level": b.level,
                "checked": b.checked, "text": b.text, "marks": [] })
    }

    fn open(&self) -> Value {
        Value::Array(self.note.blocks().iter().map(|b| self.block_json(b)).collect())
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

    /// Apply the editor's edits. Returns the ones that were refused, with why.
    fn apply(&mut self, edits: &[Value]) -> Vec<Value> {
        let mut refused = Vec::new();
        for raw in edits {
            let op = raw.get("op").and_then(Value::as_str).unwrap_or("");
            if op == "set_mark" || op == "clear_mark" {
                refused.push(json!({ "edit": raw, "why": "the note document has no marks yet" }));
                continue;
            }
            let mut edit = raw.clone();
            self.translate(&mut edit);
            let editor_id = edit.get("id").and_then(Value::as_str).map(str::to_string);
            let parsed: Edit = match serde_json::from_value(edit) {
                Ok(e) => e,
                Err(e) => {
                    refused.push(json!({ "edit": raw, "why": e.to_string() }));
                    continue;
                }
            };
            match self.note.apply(&[parsed]) {
                Ok(made) => {
                    if let (Some(editor_id), Some(note_id)) = (editor_id, made.first()) {
                        self.to_note.insert(editor_id.clone(), note_id.clone());
                        self.to_editor.insert(note_id.clone(), editor_id);
                    }
                }
                Err(e) => refused.push(json!({ "edit": raw, "why": e.to_string() })),
            }
        }
        refused
    }

    /// The other writer makes edits on its own copy (it has not seen what the
    /// editor typed since the last merge), then this copy merges them. The
    /// result is what the editor must be told, in the editor's vocabulary.
    fn remote(&mut self, edits: &[Value]) -> AnyResult<Vec<Value>> {
        let mut parsed = Vec::new();
        for raw in edits {
            let mut edit = raw.clone();
            self.translate(&mut edit);
            parsed.push(serde_json::from_value::<Edit>(edit)?);
        }
        self.other.apply(&parsed)?;
        let before = self.note.blocks();
        let updates = self.other.updates_since(&self.note.version_vector())?;
        self.note.merge(&updates)?;
        // Keep the other writer roughly in step for the next round.
        let back = self.note.updates_since(&self.other.version_vector())?;
        self.other.merge(&back)?;
        Ok(self.changes(&before, &self.note.blocks()))
    }

    /// Host changes that take the editor from `before` to `after`.
    fn changes(&self, before: &[Block], after: &[Block]) -> Vec<Value> {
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

/// The runs that differ between two texts, first to last, each as (offset in
/// the old text, units removed, text put there), in UTF-16 units. Text that
/// did not change is left alone, so a caret in it stays where it is. Compared
/// character by character, so a surrogate pair is never cut in two.
fn text_runs(before: &str, after: &str) -> Vec<(usize, usize, String)> {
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
    // Prototype: a very long changed stretch is sent as one replaced run.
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

fn self_check() -> AnyResult<()> {
    let mut host = Host::new()?;
    let opened = host.open();
    let first = opened[0]["id"].as_str().unwrap().to_string();
    let second = opened[1]["id"].as_str().unwrap().to_string();
    println!("opened: {opened}");

    // The editor types, splits a block (new block with the editor's own id), and types in it.
    let refused = host.apply(&[
        json!({ "op": "insert_text", "block": first, "offset": 16, "text": " Typed here." }),
        json!({ "op": "insert_block", "at": { "after": first }, "id": "editor-made-1", "kind": "task", "level": 0, "checked": false, "text": "" }),
        json!({ "op": "insert_text", "block": "editor-made-1", "offset": 0, "text": "Buy milk" }),
        json!({ "op": "set_mark", "block": first, "start": 0, "end": 5, "name": "bold", "value": true }),
    ]);
    assert_eq!(refused.len(), 1, "only the mark is refused");
    assert_eq!(host.note.blocks()[1].text, "Buy milk");
    println!("after the editor's edits: {}", host.open());
    println!("refused: {}", Value::Array(refused));

    // The caret sits in the first block after "First"; the document remembers it.
    let caret = 5;
    let anchor = host.note.anchor(&host.note_id(&first), caret)?;

    // The other writer has not seen any of that. It writes before the caret in
    // the first block, appends to the second, ticks nothing, and adds a block.
    let changes = host.remote(&[
        json!({ "op": "insert_text", "block": first, "offset": 0, "text": "[box] " }),
        json!({ "op": "insert_text", "block": second, "offset": 17, "text": " The box added this." }),
        json!({ "op": "insert_block", "at": "end", "kind": "paragraph", "text": "A new block from the box." }),
    ])?;
    println!("host changes from the merge: {}", Value::Array(changes.clone()));
    let blocks = host.note.blocks();
    assert_eq!(blocks[0].text, "[box] First paragraph. Typed here.");
    assert_eq!(blocks[1].text, "Buy milk");
    assert_eq!(blocks[2].text, "Second paragraph. The box added this.");
    assert_eq!(blocks[3].text, "A new block from the box.");
    assert!(changes.iter().any(|c| c["op"] == "insert_block"));

    let by_rule = shift_caret(&first, caret, &changes);
    let by_document = host.note.resolve(&anchor).map(|(_, offset)| offset);
    println!("caret: was {caret}, the editor's rule says {by_rule}, the document's anchor says {by_document:?}");
    assert_eq!(Some(by_rule), by_document, "the editor's caret rule agrees with the document");

    // Another writer changes both ends of the block the caret is in. The text
    // around the caret did not change, so the caret must not move with it.
    let mut host = Host::new()?;
    let first = host.open()[0]["id"].as_str().unwrap().to_string();
    let caret = 5;
    let anchor = host.note.anchor(&host.note_id(&first), caret)?;
    let changes = host.remote(&[
        json!({ "op": "insert_text", "block": first, "offset": 0, "text": "X" }),
        json!({ "op": "insert_text", "block": first, "offset": 17, "text": "Y" }),
    ])?;
    println!("host changes for both ends of one block: {}", Value::Array(changes.clone()));
    assert_eq!(host.note.blocks()[0].text, "XFirst paragraph.Y");
    assert_eq!(changes.len(), 2, "two small inserts, not one replaced block");
    let by_rule = shift_caret(&first, caret, &changes);
    let by_document = host.note.resolve(&anchor).map(|(_, offset)| offset);
    println!("caret: was {caret}, the editor's rule says {by_rule}, the document's anchor says {by_document:?}");
    assert_eq!(by_rule, 6);
    assert_eq!(Some(by_rule), by_document, "the editor's caret rule agrees with the document");

    assert_eq!(text_runs("ab", "XabY"), vec![(0, 0, "X".to_string()), (2, 0, "Y".to_string())]);
    assert_eq!(text_runs("a😀b", "a😁b"), vec![(1, 2, "😁".to_string())]);
    assert_eq!(text_runs("one two three", "one three"), vec![(5, 4, String::new())]);
    assert_eq!(text_runs("", "abc"), vec![(0, 0, "abc".to_string())]);

    // Cost of one keystroke inside Rust: parse the JSON edit and apply it.
    let mut times = Vec::new();
    for i in 0..300 {
        let line = format!(r#"{{"edits":[{{"op":"insert_text","block":"{second}","offset":{i},"text":"x"}}]}}"#);
        let started = Instant::now();
        let message: Value = serde_json::from_str(&line)?;
        let refused = host.apply(message["edits"].as_array().unwrap());
        let _reply = json!({ "ok": true, "refused": refused }).to_string();
        times.push(started.elapsed().as_secs_f64() * 1000.0);
    }
    times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!(
        "300 keystrokes applied in Rust (parse, apply, reply): median {:.3} ms, worst {:.3} ms",
        times[150], times[299]
    );
    println!("self-check passed");
    Ok(())
}

fn stdio() -> AnyResult<()> {
    let mut host = Host::new()?;
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let message: Value = serde_json::from_str(&line)?;
        let reply = if message.get("open").is_some() {
            json!({ "blocks": host.open() })
        } else if let Some(edits) = message.get("edits").and_then(Value::as_array) {
            json!({ "ok": true, "refused": host.apply(edits) })
        } else if let Some(edits) = message.get("remote").and_then(Value::as_array) {
            match host.remote(edits) {
                Ok(changes) => json!({ "changes": changes }),
                Err(e) => json!({ "error": e.to_string() }),
            }
        } else {
            json!({ "error": "unknown message" })
        };
        writeln!(out, "{reply}")?;
        out.flush()?;
    }
    Ok(())
}

fn main() -> AnyResult<()> {
    if std::env::args().any(|a| a == "--stdio") { stdio() } else { self_check() }
}
