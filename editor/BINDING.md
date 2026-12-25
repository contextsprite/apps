# The bound editor: the editor on a host that owns the note

Prototype. The editor shows a note, sends small edits, and is told small
changes. The note document (Loro, in `sprite-notes`, held by Sprite's Rust
core) stays with the host. The editor holds no merge state and loads no
Automerge and no WebAssembly.

```html
<link rel="stylesheet" href="editor/editor.css">
<script src="editor/editor-bound.js"></script>
<script>
  const note = SpriteEditor.mountBound(element, host, { theme: "system" });
  await note.ready;      // the note is on screen
  note.focus();  note.caret();  note.setCaret(blockId, offset);  note.destroy();
</script>
```

The types are in `src/bound/types.ts`. This is the only entry: the Automerge
entry (`src/index.ts`, `editor.js`, `SpriteEditor.mount`) was taken out.

## The host

```ts
interface NoteHost {
  open(): NoteBlock[] | Promise<NoteBlock[]>;           // once, first
  apply(edits: Edit[]): void | Promise<void>;           // the person's edits, in order
  subscribe(listener: (changes: Edit[]) => void): () => void;  // other writers' changes, merged
}
interface NoteBlock { id; kind; level; checked; text; marks: Mark[] }
interface Mark { name; value; start; end }              // over [start, end)
```

`kind` is one of the note document's kinds: `paragraph`, `heading`,
`list_item`, `task`, `quote`, `code`. All offsets and lengths are UTF-16
units, as in JavaScript strings and in `sprite_notes::Edit`.

## Edits: one vocabulary, both ways

| Edit | Fields |
|---|---|
| `insert_text` | `block`, `offset`, `text` |
| `delete_text` | `block`, `offset`, `len` |
| `set_mark` | `block`, `start`, `end`, `name`, `value` |
| `clear_mark` | `block`, `start`, `end`, `name` |
| `insert_block` | `at`, `id`, `kind`, `level`, `checked`, `text`, `marks?` |
| `delete_block` | `block` |
| `move_block` | `block`, `at` |
| `set_kind` | `block`, `kind`, `level` |
| `set_checked` | `block`, `checked` |

`at` is `"start"`, `"end"`, `{ "after": id }` or `{ "before": id }`.

The JSON is the JSON of `sprite_notes::Edit`, so a host in Rust hands most
edits straight to the note. Three things are added here and are not in the
note document yet: `id` on `insert_block` (the side that makes a block names
it), `marks` on `insert_block`, and the two mark edits.

Rules:

- **Editor to host.** The editor draws a keystroke at once and then calls
  `apply`. It does not wait for the answer. One key is one `insert_text`.
  Formatting sends only the range that changed. Typing inside a bold word
  sends the letter and no mark edit: a mark grows when text lands inside it
  or right after it, on both sides.
- **Host to editor.** The host merges, then sends the changes that take the
  editor from what it shows to the merged note, in order. The editor's own
  edits are never sent back to it.
- **The caret** stays on its character. Text inserted before it moves it
  along; text inserted exactly at it goes after it; a delete that spans it
  pulls it to the start of the hole; a deleted block lets go of it. This is
  the same answer the note document's own anchor gives
  (`Note::anchor` / `Note::resolve`); the Rust example checks that. Blocks the
  caret is not in are redrawn without touching the selection.
- **A refused edit.** If `apply` throws or its promise rejects, the editor
  shows text the host does not have, and every later offset would be wrong.
  The binding stops sending, sets host changes aside, tells
  `note.onFailure` listeners, and once no edit is still on its way reads the
  note again with `open()` and shows that. Then it applies the host changes
  that arrived after it asked, resumes, and tells the listeners `null`.
  What was typed after the refused edit is lost; the listener is where the
  app says so. If reading fails too, it stays stopped until `note.resync()`.
  A host must reject for an edit it did not apply (the Rust example reports
  them in `refused`; the adapter must turn a non-empty list into a rejection).
- **Undo.** Changes from the host do not enter the person's undo history.

## The parts

| File | What it is |
|---|---|
| `src/bound/types.ts` | The interface. |
| `src/bound/binding.ts` | The binding: editor events to edits, host changes to redraws. |
| `src/bound/marks.ts` | Mark and text arithmetic, no editor types. |
| `src/bound/moves.ts` | Moving an edit past one made without seeing it; used for changes held during a composition. |
| `src/bound/index.ts` | `mountBound`. |
| `vite.bound.config.ts` | Builds `desktop/ui/editor/editor-bound.js`: `npm run build`. |
| `test/bound-binding.test.ts` | Unit tests. |
| `test/bound-together.test.ts` | Two writers: selection, block moves and composition, on the stand-in host. |
| `test/notes-page.test.ts` | Two writers from the page's side: the real `desktop/ui/sections/notes.js` with the binding and the editor. `test/notes-moves.json` holds the cases the Rust host's tests read too. |
| `../desktop/ui/editor/memory-host.js` | Stand-in host, plain JavaScript: one note in memory, `remote(edits)` plays a second writer. It does not merge. |
| `../desktop/ui/editor/demo-bound.html` | Demo page on the stand-in. Serve the folder: `python3 -m http.server -d desktop/ui/editor`. |
| `scripts/demo-bound-check.mjs` | Opens the demo in headless Chromium, types real keys while the second writer types, measures. |
| `../core/src/note_host.rs` | The real host, on a note the core holds: applies the editor's edits, merges what a sync brings, produces host changes (one small edit per changed run), with the counter and the refusal. `../desktop/src/notes.rs` is its Tauri side. |

## What is not real yet

- `open()` carries no position in the host's stream of changes. With a host
  that answers `open()` later (a Tauri command), a change sent while the
  answer is on its way could be in the answer and also arrive on its own. The
  real host needs a counter on both.
- Marks are refused by the Rust host: the note document has none.
- The Rust host keeps a map from the editor's block ids to the note's, in
  memory, because the note document names its own blocks.
- The editor's list order (numbered or not), code language, task dates,
  nesting, and its table, image and rule blocks have no place in the
  interface. Unknown editor blocks are sent as paragraphs.
- The binding finds what changed by comparing a block's text with what it
  last sent (one replaced run, never cutting an emoji's two halves apart). In repeated letters the offset it reports can
  differ from where the key landed; the text is the same.
- A selection keeps both ends on their characters through another writer's
  change, by the caret's rule; if the block one end is in is removed, a caret
  is left at the other end. Changes that arrive while text is being composed
  (an input method, a dead key) are held until the composition ends and then
  drawn, moved past what was composed (`src/bound/moves.ts`). This is tested
  with composition events in jsdom only; no real input method was tried.
- Two writers changing the order of blocks at the same moment can end with
  the blocks in a different order on the page and in the note, and a join
  by one writer loses what the other typed in the joined block. The cases
  are in `test/notes-page.test.ts`, marked as expected to fail.
- `mountBound` reads the focused block and caret offset from two private
  fields of the Editor class.
