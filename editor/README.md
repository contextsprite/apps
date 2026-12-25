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
| `editor-bound.js` | One script. Defines the global `SpriteEditor` with `mountBound`. No WebAssembly. |
| `editor.css` | One stylesheet: font faces, then the editor's styles. |
| `fonts/` | Inter and JetBrains Mono (woff2) with their licence texts. |
| `licences/` | The licence texts of the two libraries inside the script: Lucide (icons, ISC) and Prism (code colours, MIT). |

`vite.bound.config.ts` is the only build config and `src/bound/index.ts` the
only entry. `desktop/ui/editor/demo-bound.html` is written by hand, not by the
build; see BINDING.md.

## Using it

The editor is mounted on a host that owns the note:
`SpriteEditor.mountBound(element, host, { theme })`. BINDING.md describes the
host, the edits and the rules.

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
- `src/bound/` — the `SpriteEditor.mountBound` entry and the binding to a host.
- `src/fonts.css`, `fonts/` — font faces and files.
- `style.css` — the editor's stylesheet.
- `licences/` — licence texts of the bundled libraries, copied from their npm packages.
- `scripts/copy-assets.mjs` — second half of the build.

## Shortcuts taken in this prototype

- Taken out on 2026-12-25: the Automerge entry (`SpriteEditor.mount`,
  `editor.js`, `automerge.wasm`), the Automerge binding and library, and the
  diagram, sketch and embedded-video blocks.
- Still in the folder and not used by the bound entry: the operation log with
  its replay bar and the drawing of other writers' carets (`lib/crdt/`).
- The type check (`npx tsc --noEmit`) covers `lib/` and `src/` only; the tests
  carry type errors from before and are run, not type-checked.
- The dark and light fallbacks were re-derived from six colours, so shades
  differ slightly from the original design.
