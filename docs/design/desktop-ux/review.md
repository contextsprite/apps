# Desktop prototype: UX review

Reviewed: branch `proto/desktop` at 74c4ebe, 2026-12-25. Open `index.html` in this folder for the
before and after images. Nothing in the app changed in this card.

The owner's words: it "doesn't look like sprite much", "it's not about the colors", "it's a lot
less elegant. Everything's a box, and it's big." The measurements agree, and they point to three
causes: the real window is scaled up by the system, every group of content is a filled and outlined
box, and controls and rows are sized for a finger.

## How it was captured, and what was not

- **Screens with content** (`before/<screen>-<theme>-<width>.png`, 38 images): the prototype's own
  `desktop/ui` files, unchanged, drawn in a headless browser (Chromium) at 1280x800 and 900x600,
  light and dark. The Rust side was replaced by a throwaway script that answers every call with
  invented content. This is **not** the app window on a test box, which the card asked for. Reason:
  a device cannot add to-dos, goals, dashboard tiles, memory records or sources to a box (the box
  only lets devices read them), so a test box cannot be filled with content within the hour. The
  layout, sizes and counts below come from these captures.
- **The real window** (`before/real-app-*-empty-1280.png`, 6 images): the app itself, run without a
  screen (its own compositor, socket and state folder) and joined to a throwaway test box
  (`core/examples/testbox.rs`) at 1280x800. The box is empty, so these show empty states, and they
  show the size the owner actually sees (finding 1).
- **Not captured:**
  - The real window at 900x600, in light, or with content: the compositor could not be resized from
    the script, the app takes this workstation's theme (dark), and see above for content.
  - The real window's Settings and Workflows screens were captured and then deleted: Settings shows
    this workstation's hardware and Workflows shows a home folder path. Nothing personal is kept.
  - The Notes list with no note open (with content): the section opens the first note by itself.
    The real-window capture shows it empty.
  - Machine is not a section of its own: it is the "On this machine" part of Workflows, captured as
    `machine-*`. The claim form ("Set up a new box") behind the join screen was not captured.
  - Window decorations and macOS: not looked at.
- The system accent colour was fixed to the stylesheet's own blue so the captures are repeatable.
- One slip to know about: the real app run did not set `SPRITE_DESKTOP_CONFIG_DIR`, so it read the
  machine workflows folder in this workstation's `~/.config/sprite-desktop`. It wrote nothing there
  (the files still carry this morning's time), and no machine workflow was run.

Measurements are CSS pixels in the content area (right of the sidebar) unless said otherwise. "Box"
means an element with an outline on all four sides or a fill different from the window background,
buttons included, text fields not.

## Findings, most harmful first

| # | Screen | What is wrong | Measurement |
|---|--------|---------------|-------------|
| 1 | All (real window) | The real window is drawn about a third larger than the stylesheet says, because the web view multiplies every size, not only text, by the system text size setting. | Setting on this workstation: 1.36. Sidebar 284 px instead of 208; body text 19 px instead of 14; text fields 50 px high instead of 37; list rows 78 px instead of 57. A 1280-wide window behaves like a 940-wide one. |
| 2 | Dashboard, Workflows, Settings, Sources, Memory | Every group of content is a filled box with an outline (`.list`, `.tile`, `dl.facts`, `.words`, `.log`), so the page reads as a stack of grey slabs. The iPhone app draws the same things as plain rows on the background. | Boxes in view at 1280x800: Dashboard 11, Machine 9, Chat 7, Sources 6, Settings 5, Workflows 5. iPhone: Dashboard is a plain list with dividers; 2 fills in 781 lines of `DashboardView`, 0 in `SettingsView` and `NotesListView`. |
| 3 | Dashboard | Little fits. The page is nearly two windows tall for 18 items. | 1280x800: page 1554 px tall; 8 of 18 items in view. 900x600: 4 whole items in view. Redrawn: all 18 in view at 1280x800. |
| 4 | All lists | Rows are phone-sized. | Two-line rows 57 to 58 px, one-line rows 39 to 40 px, note and thread rows 55 px. Usual on a desktop: 24 to 32 px for one line, about 40 for two. |
| 5 | All | Controls are tall and each is a filled, outlined box. | Buttons 33 px, text fields 37 px, sidebar rows 33 px (45, 50 and 45 in the real window). Usual: 24 to 28 px. Every to-do row carries a 33 px "Done" button. |
| 6 | Memory, Sources, Chat, Notes at 900x600 | Navigation columns have fixed widths and do not give way, so a small window is mostly navigation. | Share of the window width that is navigation, 1280 / 900 wide: Memory 53% / 75% (222 px left for the record), Sources 43% / 61%, Chat and Notes 35% / 50%. |
| 7 | Dashboard, Workflows, Settings, Sources, Memory | Each page spends its top on a large title that repeats the highlighted sidebar item, and there is no title strip for state or the section's action. | 22 px title in a 73 px band (100 px in the real window). Sources and Memory show two such titles side by side. |
| 8 | Workflows, Machine | Boxes inside boxes, and the opened workflow appears under the list, not beside it. | Nesting depth 3 on Machine (list, run, output); each step is its own outlined box with an arrow between. Page 1248 px tall with one workflow open; at 900x600 only the first lines of "In words" are in view after a click. |
| 9 | Dashboard | Buttons inside the tiles wrap to two lines and tiles in one row have unequal content but equal height. | "Paid both" and "Remind me Thursday" are 54 px high in a 285 px tile; the urgent tile is marked only by a blue outline. |
| 10 | Settings | Twenty short facts take nearly two windows, each group in a box as wide as the page. | Page 1313 px tall; fact boxes 880 px wide holding values a few words long; 5 boxes in view. |
| 11 | All | Too many type sizes, and group headings shout. | Seven sizes in view on the Dashboard (11, 11.7, 13, 14, 15, 16, 22). Group headings are capitals with letter spacing. The iPhone app uses the system's styles in sentence case. |
| 12 | Notes | The app's heading style leaks into the note: second-level headings in a note are shown in capitals. | "To sow in March" is drawn as "TO SOW IN MARCH" (`h2` rule in `app.css`). |
| 13 | Sidebar | Wide for seven words, and its first row repeats the window's name. | 208 px (16% at 1280, 23% at 900; 284 px in the real window). Seven items use 245 px of height; the "Sprite" row and the 37 px Ask field take another 80. |
| 14 | Sources, Notes, Chat when empty | An empty pane is a blank half of the window behind a dividing line; nothing says what would be there or how to make one. | Sources empty, real window: 534 of 996 px blank. Dashboard empty: a heading in capitals over each "Nothing…" line. |
| 15 | Chat | A result card inside an answer is another filled, outlined box, and the composer is a 37 px field beside a filled button. | 7 boxes in view for six messages. Lowest priority: the chat reads acceptably. |

Not a problem, keep: the colours, the font (Inter), the soft accent fill for the selected row, the
quiet mark beside a paragraph the box changed, the keyboard shortcuts, the capture window.

## Rules for the desktop

1. **Content sits on the window background.** A filled or outlined box is allowed for three things
   only: a text field, a button, and one thing that waits for the person's answer now (an approval,
   a question from a run). Never a box inside a box.
2. **Groups are separated by a heading and space, rows by a hairline.** No outline around a list.
   The hairline is lighter than a control's border (text at 9% on the background).
3. **Spacing comes from one scale: 4, 8, 12, 16, 24, 32.** Page padding 24 (16 under 1000 wide),
   24 between groups, 8 between a heading and its rows.
4. **Type: 13 px for everything, 12 px for secondary text, 11 px for key hints.** Weight, not size,
   makes a heading: group headings are 12 px semibold, muted, sentence case. The only larger text is
   a tile's headline (14) and the note itself (14 px body, 22 px title, 15 px headings).
5. **Controls are 26 px high**, radius 6. At most one accent-filled button in a view. An action on
   a row is a tick box or a quiet text button, not a filled one.
6. **List rows: 30 px for one line, 42 px for two.** The second piece of information goes on the
   same line in muted 12 px where it fits. The selected row has the soft accent fill and no border.
7. **Navigation takes at most a third of the window.** The primary navigation is an open choice
   between three quieter variants (see "Navigation: three variants" below): **A** a 44 px icon rail,
   **B** no sidebar (sections in the 36 px top strip), or **C** a cut-down text sidebar (140 px,
   116 px under 1000 wide, no fill). Notes and Workflows keep their second list, sized so primary +
   second list stays under 33.3% at both 1280 and 900 wide (A and B: 232 / 300 px at 1280, 200 px
   under 1000; C: 232 / 280 px at 1280, 180 px under 1000). Side-by-side groups stack under 1000
   wide. Never three navigation columns under 1000 px.
8. **A 36 px title strip tops each pane**, and holds only: what is open (13 px semibold), its state
   ("Saved", "On · by Sprite"), and the pane's one action ("+", "Run now"). No large page title; the
   sidebar already says where you are. The app's name is not repeated inside the window.
9. **Reading text is at most about 66 characters wide** (620 px in a note); pages of rows are at
   most 1040 px wide and start at the left, beside the sidebar, not centred.
10. **An empty state is one muted line where the content would be**, saying what is missing and the
    key or button that makes one. No box, no heading over an empty group, no blank pane behind a
    divider.

One change to a colour was needed: a second, lighter line colour (`--hair`) for dividers, and a
fainter sidebar fill (3.5% instead of 6%), so that hairlines do not read as box edges. The palette
and font are otherwise as they are.

## The three redrawn screens

`after/dashboard.html`, `after/notes.html`, `after/workflows.html` (one stylesheet,
`after/after.css`). Add `#dark` or `#light` to the address to choose the theme. Same invented
content as the before images.

| | Before | After |
|---|---|---|
| Dashboard, boxes in view at 1280x800 | 11 | 3 (one approvals card, two buttons) |
| Dashboard, items in view at 1280x800 | 8 of 18, page 1554 px | 18 of 18, no scrolling |
| Sidebar | 208 px, rows 33 px | 184 px, rows 28 px (148 px under 1000 wide) |
| Notes, navigation share at 1280 / 900 | 35% / 50% | 33% / 39% |
| Note rows | 55 px | 45 px |
| Workflows, opened one | under the list, page 1248 px | beside the list, no scrolling; machine workflows in the same list |
| Buttons and fields | 33 and 37 px | 26 px |

What the redrawn screens leave out: they are pictures, not the app; nothing can be clicked.
"Done" on a to-do became a tick box and goals gained a 4 px bar; both show what is already there
in another shape, and either can be dropped without touching the rules.

## Navigation: three variants (open choice)

After reviewing the first redraw, the owner noted the 184 px sidebar was still "too big and busy"
(and on Workflows, 184 + 300 = 484 px was 38% at 1280, and 148 + 200 = 348 px was 39% at 900).
Three quieter navigation variants are drawn in `after/a/`, `after/b/`, and `after/c/` across all
three screens (Dashboard, Notes, Workflows; light and dark) with the rest of each screen unchanged:

- **Variant A — Icon rail (`after/a/`):** 44 px rail on the window background with a 1 px hairline,
  seven 32 px icon buttons (Settings anchored at the bottom), no visible labels (section name and
  shortcut on hover), no key hints, no Ask field.
- **Variant B — Top strip (`after/b/`):** no sidebar at all. The seven sections sit as a quiet row
  of words in the 36 px top strip, with the pane's state and action at the right end. Ask/search is
  reached by `Ctrl K` only.
- **Variant C — Cut-down text sidebar (`after/c/`):** 140 px text sidebar (116 px under 1000 wide),
  no background fill (sits on the window background behind a 1 px hairline), 28 px rows, no key
  hints, no Ask field, no footer name.

**Where the removed things went (all three variants):**
- **Ask field:** opened as a command/ask overlay with `Ctrl K` instead of occupying permanent chrome.
- **Person's name ("Sam"):** lives in Settings, not repeated on every screen.
- **Key hints (`1`–`7`, `Ctrl K`):** shortcuts still work; shown in hover tooltips and Settings
  rather than printed beside every item.

**Measurements (all combinations stay under a third of the window):**

| Variant | Primary nav | Dashboard nav share (1280 / 900) | Notes total nav (1280 / 900) | Workflows total nav (1280 / 900) | Items in view (Dashboard / Notes / Workflows) |
|---|---|---|---|---|---|
| **A. Icon rail** | 44 px (both) | 44 px (3.4% / 4.9%) | 276 px (21.6%) / 244 px (27.1%) | 344 px (26.9%) / 244 px (27.1%) | 18/18 (1280), 10/18 (900) · 9/9 · 9/9 |
| **B. Top strip** | 0 px side (36 px top) | 0 px (0% / 0%) | 232 px (18.1%) / 200 px (22.2%) | 300 px (23.4%) / 200 px (22.2%) | 18/18 (1280), 10/18 (900) · 9/9 · 9/9 |
| **C. Cut-down sidebar** | 140 px (116 px <1000) | 140 px (10.9%) / 116 px (12.9%) | 372 px (29.1%) / 296 px (32.9%) | 420 px (32.8%) / 296 px (32.9%) | 18/18 (1280), 9/18 (900) · 9/9 · 9/9 |

## Build cards, in order

Each is an hour or less. Paths are under `desktop/`.

1. **The window is the size the stylesheet says.** Decide with the owner on their screen, then set
   the web view's zoom so the system text size setting does not also enlarge spacing and controls
   (finding 1). `src/main.rs`, `ui/app.css`. Do this first: it changes how every later card looks.
2. **Base sizes.** 13 px text, the spacing scale, `--hair`, radius 6, buttons and fields 26 px,
   group headings in sentence case and scoped so they do not reach the note editor (finding 12).
   `ui/app.css`, `ui/capture.css`.
3. **Lists and facts without boxes.** `.list`, `dl.facts`, `.words`, `.log` lose fill and outline;
   rows 30 and 42 px with hairlines. `ui/app.css`, `ui/app.js` (`item`), `ui/sections/sources.css`,
   `ui/sections/workflows.css`, `ui/sections/memory.css`.
4. **Navigation (pick variant A, B or C with the owner).** Replace the 208 px sidebar with the
   chosen variant (A: 44 px icon rail; B: 36 px top strip, no sidebar; C: 140 px un-filled text
   sidebar, 116 px under 1000 wide), move Ask to a `Ctrl K` overlay, remove the "Sprite" row,
   footer name and printed key hints. `ui/index.html`, `ui/app.css`, `ui/app.js`.
5. **Title strip instead of page titles.** One 36 px strip per pane (or shared with the top nav
   strip if variant B is chosen); remove the 22 px titles. `ui/index.html`, `ui/app.css`,
   `ui/app.js`, `ui/sections/dashboard.js`, `workflows.js`, `sources.js`, `memory.js`.
6. **Dashboard.** Approvals as the one card, workflow tiles as unboxed text, to-do, goals and pages
   in a side column that stacks under 1000 wide. `ui/sections/dashboard.js`, `dashboard.css`.
7. **Notes and Chat side lists.** Second list width from the chosen navigation variant (rule 7:
   232 px at 1280; 200 px under 1000 for A/B, 180 px for C), tighter rows, state in the strip,
   620 px note column. `ui/sections/notes.css`, `notes.js`, `chat.css`.
8. **Workflows as two panes.** List on the left with box and machine workflows (width from rule 7
   for the chosen variant), the open one on the right. `ui/index.html`,
   `ui/sections/workflows.js`, `workflows.css`, `machine.js`, `machine.css`.
9. **Machine steps and runs as lines.** No box per step, run output as plain indented text.
   `ui/sections/machine.js`, `machine.css`.
10. **Settings as plain rows.** Facts in two columns of rows under group headings; devices as rows.
    `ui/sections/settings.js`, `settings.css`, `ui/index.html`.
11. **Memory and Sources in a small window.** The types column folds into the list under 1000
    wide; widths from rule 7. `ui/sections/memory.css`, `memory.js`, `sources.css`.
12. **Empty states and the join screen.** One muted line each, per rule 10; join and claim forms on
    the new control sizes. `ui/app.js`, `ui/index.html`, `ui/sections/*.js` where a list can be empty.
13. **Capture again and compare.** The same captures as this review, in the real window, after the
    cards above. `docs/design/desktop-ux/` only.
