# @sprite/editor

The block note editor, kept as its own folder. It is built into one script and
one stylesheet that the desktop app loads from `desktop/ui/editor/`. The desktop
app has no node build step, so the built files are committed.

## Build and test

```
npm install        # node_modules is not committed
npm test           # unit tests (vitest, jsdom)
npm run build      # writes ../desktop/ui/editor/
```

To keep writes off the disk, point npm's cache at memory:
`npm install --cache /dev/shm/sprite-editor/cache`. Vite's cache already goes
to `/dev/shm/sprite-editor/vite-cache`.

The build writes:

| File | What it is |
|---|---|
| `editor.js` | One script. Defines the global `SpriteEditor`. |
| `editor.css` | One stylesheet: font faces, then the editor's styles. |
| `automerge.wasm` | Automerge's WebAssembly, fetched from next to `editor.js`. No network. |
| `fonts/` | Inter and JetBrains Mono (woff2) with their licence texts. |

`desktop/ui/editor/demo.html` is written by hand, not by the build. It mounts two
editors wired to each other in memory. It needs to be served (the WebAssembly is
fetched), for example `python3 -m http.server -d desktop/ui/editor`; opening it
as a `file://` page does not work in Chromium.

## Using it

```html
<link rel="stylesheet" href="editor/editor.css">
<script src="editor/editor.js"></script>
<script>
  const note = SpriteEditor.mount(element, {
    onSyncMessage(bytes) { /* send these bytes to the other device */ },
    theme: "system",            // or "light" / "dark"
    document: savedBytes,       // optional: what save() returned earlier
  });
  note.receiveSyncMessage(bytes);  // bytes that arrived from the other device
  note.focus();
  note.save();                     // the whole note as bytes (null until ready)
  note.destroy();
</script>
```

`mount` returns at once; the editor appears when the WebAssembly has loaded
(`note.ready` resolves then). Messages received before that are kept and applied
in order. Sync is Automerge's sync protocol between two peers: bytes out through
`onSyncMessage`, bytes in through `receiveSyncMessage`. One mounted editor talks
to one peer.

A new note always starts from the same first change (fixed author, fixed time,
one empty paragraph), so two devices that both start empty share a root.

## Colours

The host page sets six variables; everything else is derived from them with
`color-mix`:

`--sprite-background`, `--sprite-surface`, `--sprite-text`, `--sprite-muted`,
`--sprite-accent`, `--sprite-border`

Without them the editor falls back to its own light or dark values. What stays
fixed in `style.css`, because none of the six fits: the code block palette
(always dark, with syntax colours), danger, success, the "today" agenda colour,
search and text highlight colours, shadows and modal backdrops.

## Fonts

Inter (text) and JetBrains Mono (code), both under the SIL Open Font License 1.1.
The files in `fonts/` are the Latin and Latin Extended variable woff2 files from
the `@fontsource-variable` packages; the licence texts are `fonts/Inter-OFL.txt`
and `fonts/JetBrainsMono-OFL.txt`. Other scripts (Cyrillic, Greek, CJK…) fall
back to system fonts.

## Layout

- `lib/` — the editor source. Class names and variables keep the `blx-` prefix
  inside; nothing a person reads carries it.
- `test/` — its unit tests.
- `src/index.ts` — the `SpriteEditor.mount` entry.
- `src/fonts.css`, `fonts/` — font faces and files.
- `style.css` — the editor's stylesheet.
- `scripts/copy-assets.mjs` — second half of the build.

## Known defects (not fixed here)

- **Undo across peers.** Undo is local history. It can undo or overwrite what
  the other device typed in the same block, and an undo is sent as a new edit.
- **Mark rewriting.** When formatting changes in a block, all of that block's
  marks (bold, links, highlights…) are removed and written again. Two devices
  formatting the same block at once can lose one side's formatting.
- **Block move.** Moving a block is a remove and an insert in the block order.
  Two devices moving the same block at once can duplicate it or lose the move.

## Shortcuts taken in this prototype

- Diagram (mermaid) and drawing (excalidraw) blocks are not bundled: their
  libraries are large. The block types are still offered; a diagram block
  shows a message that its library is missing. The drawing block was not
  tried in this build.
- `mount` covers one peer per editor. No presence or remote cursors are wired.
- The type check (`npx tsc --noEmit`) covers `lib/` and `src/` only; the tests
  carry type errors from before and are run, not type-checked.
- The dark and light fallbacks were re-derived from six colours, so shades
  differ slightly from the original design.
