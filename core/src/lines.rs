//! Turning "the text view showed these lines, now it shows those" into small
//! edits on the note.
//!
//! A plain text view only reports its whole text. The view may also be a
//! moment behind the document: an agent's edit can merge between two
//! keystrokes, before the view has been redrawn. So edits are worked out
//! against what the view was showing (`base`), then carried over to the
//! document as it is now, and never by overwriting a block with the view's
//! text.

use sprite_notes::{BlockKind, Edit, NewBlock, Note, Place};

use crate::{BlockRow, Result};

fn utf16(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// The single changed region between two texts: `(start, removed, added)`,
/// in UTF-16 units, never splitting a surrogate pair.
fn changed(old: &[u16], new: &[u16]) -> (usize, usize, Vec<u16>) {
    let mut start = 0;
    while start < old.len() && start < new.len() && old[start] == new[start] {
        start += 1;
    }
    let mut end = 0;
    while end < old.len() - start && end < new.len() - start && old[old.len() - 1 - end] == new[new.len() - 1 - end] {
        end += 1;
    }
    let low = |u: u16| (0xDC00..0xE000).contains(&u);
    while start > 0 && start < old.len() && low(old[start]) {
        start -= 1;
    }
    while end > 0 && low(old[old.len() - end]) {
        end -= 1;
    }
    (start, old.len() - start - end, new[start..new.len() - end].to_vec())
}

/// Apply what was typed in one line. `base` is the text the view had for
/// the block before the keystroke, `typed` what it has now.
fn edit_line(note: &Note, block: &str, base: &str, typed: &str, edits: &mut Vec<Edit>) {
    let Ok(now) = note.block(block) else { return }; // deleted by someone else
    let (base16, typed16, now16) = (utf16(base), utf16(typed), utf16(&now.text));
    let (mut at, mut removed, added) = changed(&base16, &typed16);
    if now16 != base16 {
        // Someone else changed this block since the view was drawn. Move the
        // typed change to where that text is now.
        let (their_at, their_removed, their_added) = changed(&base16, &now16);
        if at >= their_at + their_removed {
            at = at + their_added.len() - their_removed;
        } else if at + removed > their_at {
            // Both changed the same characters: keep theirs, add ours after.
            at = their_at + their_added.len();
            removed = 0;
        }
    }
    if removed > 0 {
        edits.push(Edit::DeleteText {
            block: block.to_string(),
            offset: at,
            len: removed,
        });
    }
    if !added.is_empty() {
        edits.push(Edit::InsertText {
            block: block.to_string(),
            offset: at,
            text: String::from_utf16_lossy(&added),
        });
    }
}

/// Apply the difference between `base` (the lines the view showed, with
/// their block ids) and `lines` (what it shows now). Returns the rows the
/// view now shows, with ids for new lines.
pub fn apply_lines(note: &Note, base: &[BlockRow], lines: &[String]) -> Result<Vec<BlockRow>> {
    let mut top = 0;
    while top < base.len() && top < lines.len() && base[top].text == lines[top] {
        top += 1;
    }
    let mut bottom = 0;
    while bottom < base.len() - top && bottom < lines.len() - top && base[base.len() - 1 - bottom].text == lines[lines.len() - 1 - bottom] {
        bottom += 1;
    }
    let old = &base[top..base.len() - bottom];
    let new = &lines[top..lines.len() - bottom];
    let both = old.len().min(new.len());

    let mut edits = Vec::new();
    for i in 0..both {
        edit_line(note, &old[i].id, &old[i].text, &new[i], &mut edits);
    }
    for gone in &old[both..] {
        if note.block(&gone.id).is_ok() {
            edits.push(Edit::DeleteBlock { block: gone.id.clone() });
        }
    }
    if !edits.is_empty() {
        note.apply(&edits)?;
    }

    let mut shown: Vec<BlockRow> = base[..top].to_vec();
    for i in 0..both {
        shown.push(BlockRow {
            text: new[i].clone(),
            ..old[i].clone()
        });
    }
    // New lines go after the line above them, one at a time so each can
    // follow the one before.
    let mut after: Option<String> = shown.last().map(|b| b.id.clone()).filter(|id| note.block(id).is_ok());
    for text in &new[both..] {
        let place = match &after {
            Some(id) => Place::After(id.clone()),
            None if shown.is_empty() => Place::Start,
            None => Place::End,
        };
        // A list goes on in the next line, and so does a quote.
        let (kind, level) = match shown.last().map(|b| (b.kind.as_str(), b.level)) {
            Some(("list_item", level)) => (BlockKind::ListItem, level),
            Some(("task", level)) => (BlockKind::Task, level),
            Some(("quote", _)) => (BlockKind::Quote, 0),
            _ => (BlockKind::Paragraph, 0),
        };
        let block = NewBlock {
            kind,
            level,
            checked: false,
            text: text.clone(),
        };
        let id = note.apply(&[Edit::InsertBlock { place, block }])?.remove(0);
        shown.push(BlockRow {
            id: id.clone(),
            kind: kind.as_str().into(),
            level,
            checked: false,
            text: text.clone(),
        });
        after = Some(id);
    }
    shown.extend_from_slice(&base[base.len() - bottom..]);
    Ok(shown)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(note: &Note) -> Vec<BlockRow> {
        note.blocks()
            .into_iter()
            .map(|b| BlockRow {
                id: b.id,
                kind: b.kind.as_str().into(),
                level: b.level,
                checked: b.checked,
                text: b.text,
            })
            .collect()
    }
    fn lines(text: &str) -> Vec<String> {
        text.split('\n').map(str::to_string).collect()
    }
    fn text(note: &Note) -> String {
        note.blocks().into_iter().map(|b| b.text).collect::<Vec<_>>().join("\n")
    }

    #[test]
    fn typing_splitting_and_joining_lines() {
        let note = Note::from_markdown(1, "device:a", "", "Buy milk\n\nCall the plumber").unwrap();
        let mut shown = rows(&note);
        let ids: Vec<String> = shown.iter().map(|b| b.id.clone()).collect();
        for step in [
            "Buy milk 🥛\nCall the plumber",
            "Buy milk 🥛\nand eggs\nCall the plumber",
            "Buy milk 🥛\nand eggs\nCall the plumber\n",
            "Buy milk 🥛\nCall the plumber\n",
            "Buy milk 🥛 Call the plumber\n",
            "\nBuy milk",
        ] {
            shown = apply_lines(&note, &shown, &lines(step)).unwrap();
            assert_eq!(text(&note), step);
            assert_eq!(shown, rows(&note), "the view's rows match the note after {step:?}");
        }
        // The first line kept its block through all of that.
        assert!(rows(&note).iter().any(|b| b.id == ids[0]));
    }

    #[test]
    fn a_new_line_goes_on_as_the_list_above_it() {
        let note = Note::from_markdown(1, "device:a", "", "# Shopping\n\n- [x] milk").unwrap();
        let mut shown = rows(&note);
        for step in ["Shopping\nmilk\neggs", "Shopping\nfor Sunday\nmilk\neggs"] {
            shown = apply_lines(&note, &shown, &lines(step)).unwrap();
            assert_eq!(shown, rows(&note));
        }
        let kinds: Vec<_> = shown.iter().map(|b| (b.kind.as_str(), b.checked)).collect();
        assert_eq!(kinds, [("heading", false), ("paragraph", false), ("task", true), ("task", false)]);
    }

    #[test]
    fn a_keystroke_on_a_stale_view_keeps_the_other_writers_edit() {
        let phone = Note::from_markdown(1, "device:a", "", "Buy milk\n\nCall the plumber about the boiler").unwrap();
        let shown = rows(&phone);
        // An agent's edit merges before the view is redrawn…
        let agent = Note::open(&phone.snapshot().unwrap(), 2, "agent:claude").unwrap();
        agent
            .apply(&[
                Edit::ReplaceText {
                    block: shown[1].id.clone(),
                    find: "plumber".into(),
                    replace: "plumber (020 555 0100)".into(),
                },
                Edit::InsertBlock {
                    place: Place::Start,
                    block: NewBlock {
                        kind: BlockKind::Heading,
                        level: 1,
                        checked: false,
                        text: "Saturday".into(),
                    },
                },
                Edit::ReplaceText {
                    block: shown[0].id.clone(),
                    find: "Buy".into(),
                    replace: "Buy oat".into(),
                },
            ])
            .unwrap();
        phone.merge(&agent.updates_since(&phone.version_vector()).unwrap()).unwrap();
        // …and the person types on, in both lines, in the view that hasn't caught up.
        let shown = apply_lines(&phone, &shown, &lines("Buy milk and eggs\nCall the plumber about the boiler today")).unwrap();
        assert_eq!(
            text(&phone),
            "Saturday\nBuy oat milk and eggs\nCall the plumber (020 555 0100) about the boiler today"
        );
        // Typing before the agent's change, and deleting a line the agent removed.
        let shown = apply_lines(&phone, &shown, &lines("Do buy milk and eggs\nCall the plumber about the boiler today")).unwrap();
        assert_eq!(
            text(&phone),
            "Saturday\nDo buy oat milk and eggs\nCall the plumber (020 555 0100) about the boiler today"
        );
        agent.merge(&phone.updates_since(&agent.version_vector()).unwrap()).unwrap();
        agent.apply(&[Edit::DeleteBlock { block: shown[1].id.clone() }]).unwrap();
        phone.merge(&agent.updates_since(&phone.version_vector()).unwrap()).unwrap();
        apply_lines(&phone, &shown, &lines("Do buy milk and eggs")).unwrap();
        assert_eq!(text(&phone), "Saturday\nDo buy oat milk and eggs");
    }
}
