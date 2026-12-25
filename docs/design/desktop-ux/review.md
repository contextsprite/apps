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
5. **Controls are 27 px high**, radius 6. At most one accent-filled button in a view. An action on
   a row is a tick box or a quiet text button, not a filled one.
6. **List rows: 30 px for one line, 42 px for two.** The second piece of information goes on the
   same line in muted 12 px where it fits. The selected row has the soft accent fill and no border.
7. **Navigation takes at most a third of the window.** Primary navigation is **variant A: a 44 px
   icon rail** on the window background, with seven 32×32 icon buttons (Settings anchored at the
   bottom), hover tooltips with section name and shortcut, no printed labels or key hints, and Ask
   moved to a `Ctrl K` overlay. Notes and Workflows keep their second list, sized so rail + second
   list stays under 33.3% at both 1280 and 900 wide (Notes: 232 px at 1280, 200 px under 1000;
   Workflows: 300 px at 1280, 200 px under 1000). Side-by-side groups stack under 1000 wide. Never
   three navigation columns under 1000 px.
8. **A 36 px title strip tops each pane**, and holds only: what is open (13 px semibold), its state
   ("Saved", "On · by Sprite"), and the pane's one action ("+", "Run now"). No large page title; the
   sidebar already says where you are. The app's name is not repeated inside the window.
9. **Reading text is at most about 66 characters wide** (620 px in a note); pages of rows are at
   most three 320 px columns wide (1024 px) and start at the left, beside the sidebar, not centred.
10. **An empty state is one muted line where the content would be**, saying what is missing and the
    key or button that makes one. No box, no heading over an empty group, no blank pane behind a
    divider.
11. **Vertical rhythm comes from one set of variables (`--v-*`), never raw vertical pixel values.**
    Line heights (`--v-line`, `--v-line-small`, `--v-line-tile`, `--v-note-line`, `--v-note-h1-line`,
    `--v-row-two-line`), row heights (`--v-row`, `--v-row-two`), vertical paddings and gaps
    (`--v-row-pad`, `--v-pick-pad`, `--v-group`, `--v-head-gap`, `--v-tight`, `--v-pane-top`,
    `--v-pane-bottom`, `--v-dash-gap`, `--v-dash-top`, `--v-note-p`, `--v-note-task-pad`,
    `--v-note-check-top`), and the title strip height (`--v-strip`) are defined once on `:root` (and
    swapped as a single set via `data-density`). Control heights (27 px, 19 px, 15 px, 7 px, 5 px),
    font sizes and horizontal keylines do not change with density. See "Vertical rhythm: three
    densities" below.

One change to a colour was needed: a second, lighter line colour (`--hair`) for dividers, and a
fainter sidebar fill (3.5% instead of 6%), so that hairlines do not read as box edges. The palette
and font are otherwise as they are.

## Alignment rules

Hold every mock and build card to these rules (enforced by `docs/design/desktop-ux/align-check.mjs`).
Rules 1 and 2 come first in the script too, each reported on its own:

1. **Text is centred on its widget (the owner's first priority).** Wherever text sits beside or
   inside a widget (switch, checkbox, button, badge or pill, icon, status dot, progress bar, count,
   field, key hint), the text's optical centre (the middle of its capitals as drawn, never of the
   line box) is on the widget's vertical centre within 0.5 px. Text inside a button, badge, pill or
   key hint is centred both ways within 0.5 px, the horizontal taken from the ink of its own glyphs.
   A symbol with no letter or digit (the `+` of a one-glyph button) is centred by its own ink.
   **One target per kind of row, never the nearer of two:**
   - the row's text is on one line: the widget is centred on that line;
   - several lines and the widget comes **before** the text (checkbox, dot, icon): on the **first
     line**, so it stays put when the text wraps;
   - several lines and the widget comes **after** the text (switch, button): on the **middle of the
     block**, first line's capital top to last line's baseline.

   To get there: line heights are whole pixels; 13 and 12 px text draws 9-pixel capitals, so every
   widget beside or around it has an **odd height** (button and field 27, badge and pill 19,
   checkbox and switch 15, dot 7, bar 5) and lands at 0.00. In the 36 px strip an odd control takes
   1 px of top margin (5 above, 4 below), the same split as the title's capitals. A field draws its
   text 1 px lower than a button and `+` is drawn 1 px below the capitals' middle; both are lifted
   in the stylesheet.
2. **Every edge sits on a keyline (the horizontal grid).** Each pane has a small set of named
   vertical keylines, all on the 4 px unit, defined as `--key-*` variables. Every left and right
   edge of text, widgets, hairlines and fills lies on one within 0.5 px. Text and widgets have
   their own width, so one edge is placed: a left edge on a start line, a right edge on an end
   line, or the item follows (or leads) a neighbour on its line that is on a keyline, by a gap of
   0, 4, 8, 12 or 16 px. Hairlines and fills are placed at both ends. Off the grid by rule, and
   counted by the script: text inside a button, badge, pill or key hint (centred in it, rule 1),
   centred text such as an empty state, and the rail's icons (centred on the rail's axis). See
   "The grid guide" below for the names.
3. **One left edge per pane.** A pane's title-strip heading, group headings, row text (or leading
   checkbox), and hairlines start at the same x coordinate (within < 1 px).
4. **One baseline per row.** All text on a single-line row (primary text, secondary `<small>`, and
   right-aligned time/count) shares one alphabetic baseline (`align-items: baseline`, spread ≤ 0.25
   px). Non-text inline marks (checkboxes, 7 px status dots, 5 px goal bars) centre optically on the
   text's cap height.
5. **Title strips (`--v-strip`, even height) aligned across panes.** Every `.strip` has a full
   `var(--v-strip)` interior (36 / 40 / 44 px by density; use an inset `box-shadow` hairline instead
   of `border-bottom` so bordered and borderless strips have the same centre). Text baselines match
   across side-by-side strips (≤ 0.5 px) and odd-height controls sit vertically centred with 1 px
   top margin.
6. **4 px spacing grid.** Gaps, paddings, margins, and vertical rhythm between groups (`--v-group`:
   24 / 32 / 40 px) are multiples of 4 px. Control heights (27 px, odd for rule 1) remain fixed; row
   minimums (`--v-row`, `--v-row-two`) and all other vertical rhythm measures come from the `--v-*`
   variables.
7. **Icon rail box and stroke.** The 44 px rail has a full 44 px interior (the 1 px dividing
   hairline sits on `#content`, not inside `#sidebar`). Each hit area is 32×32 px centred on integer
   pixels (`left: 6px`, centre `22 px`), the selected mark fills that exact 32×32 box, and every
   icon is a 16×16 px SVG (`viewBox="0 0 16 16"`, `stroke-width: 1.5`, round caps/joins) whose
   artwork bounding box centres at `(8, 8)`.
8. **Badge, pill, and button metrics.** Buttons and fields are 27 px high; badges and pills are 19 px high with 12 px medium text,
   8 px horizontal padding and `line-height: 1`. All use flex centring so text is optically centred
   vertically and horizontally, and controls in one row share the same height.
9. **Numbers in tabular figures.** Every count, time, duration, ratio, amount, and run count uses
   `font-variant-numeric: tabular-nums`.
10. **One right edge and matching hairlines.** Right-aligned elements in a column (group counts,
   row times/counts, workflow toggles) share one right edge (< 1 px), strip right padding matches
   pane right padding, and hairlines in a column start and end at the same x coordinates.

## The grid guide (2026-12-25)

The owner asked: "Can we use a grid guide for horizontal layout?" Text-to-widget centring stays
rule 1; this is the horizontal side. It is not a 12-column web grid: ten names, measured from the
pane's own left or right edge, defined in `after/after.css` with the names meant for
`desktop/ui/app.css`.

| Variable | 1280 wide | under 1000 | What it is for, and what sits on it |
|---|---|---|---|
| `--key-rail` | 44 | 44 | The rail's edge: the rail is exactly this wide and the first pane starts here. |
| `--key-inset` | 24 | 16 | A pane's left inset: strip title, group headings, row text, a leading checkbox, buttons, hairline starts. |
| `--key-text` | 24 | 24 | The step from a start line to text after a checkbox, icon or dot (a 15 px box in a 16 px slot, then 8). Also one indent ("In words"); two steps is the time column in a tile. |
| `--key-end` | 24 | 16 | A pane's right inset: the strip's action and state; times, counts, switches and hairline ends where no column ends sooner. |
| `--key-hang` | 8 | 8 | How far a fill hangs outside its text, so the text stays on its keyline: the selected row in a list, the card that waits for an answer. |
| `--key-list` | 232 Notes, 300 Workflows | 200 | The second list's width. Its right edge is the open pane's left edge. |
| `--key-list-inset` | 16 | 16 | The second list's inset on both sides: its title, headings and row text start here; its switches and "+" end here. |
| `--key-col` | 320 | 320 | A column of a page of groups (Dashboard): a tile and the side column are one column; rows span two. As many as fit whole. |
| `--key-gutter` | 32 | 32 | Between two columns. |
| `--key-read` | 620 | not set | The reading column: centred in a note (lines "read" and "read end"), from the inset in an opened workflow ("inset + read"). Under 1000 wide there is no room for a narrower column, so text runs from the inset to the right inset. |

A pane uses the names it defines: a pane beside a second list has no columns, the Dashboard has no
reading column. `after/keylines.js` turns the variables into lines per pane (rail: `#sidebar`;
list: `.panes > .list`; open pane: `.panes > .one`, or `#content` when there is no second list;
or `data-pane="rail|list|main"`), and both the overlay and the check use that one file.

**What moved** (CSS pixels; 1280 wide unless said):

| What | Moved |
|---|---|
| Everything right of the rail (the rail's hairline is now drawn inside the pane, so the pane starts at 44, not 45) | 1 left |
| Everything in the open pane beside a second list (the list's hairline is now inside the list's width) | 1 more left (2 in all) |
| The card that waits for an answer | its box now hangs 8 outside its text on each side; its text 13 left onto the inset; its times end on the column's end with every other row's |
| Dashboard columns: was fluid, 700 + 40 + 300 | now 672 (two columns of 320) + 32 + 320. Rows' hairlines and times end 28 further left; the side column starts 36 further left and is 20 wider |
| Dashboard tiles: was two fluid columns of 334 with 32 between | 320 with 32: the second tile starts 14 further left, tile amounts and durations end 14 (first) and 28 (second) further left |
| Dashboard at 900: rows were as wide as the window (824), over three fluid tile columns of 253.33 | 672, over two tile columns of 320: hairlines, times and counts end 152 further left |
| "Bill reminders" (the tile with a dot) | label 13 left onto the column's start; the dot now follows the label by 8 |
| To-do text after its checkbox, and task text in a note | 1 right (23 to 24 after the box) |
| The second step of "In words" | indent 16 to 24: 8 right |
| "Saved" dot | 2 left (gap 6 to 8) |
| Notes "+" | 7 left in its list: it now ends on the list's end line, above the switches' column in Workflows |
| Switches in the Workflows list | 1 right (the list's hairline no longer takes a pixel of its width) |
| Note text at 900 wide: was a 620 column centred about 2 px inside the insets | about 2 out on each side, onto the inset and the right inset |
| Opened workflow at 900 wide: groups ended at inset + 620 | 4 right, onto the right inset |

Not edges, so not measured: the mark beside a paragraph the box changed (a shadow drawn 10 to 12 px
left of the reading column).

**The overlay.** On the mock pages add `#grid` to the address; it combines with the theme as
`#dark-grid` or `#light-grid`. Start lines are pink, end lines blue, the text step dotted pink,
hang lines dotted orange, with the names at the top. It is a fixed layer that takes no clicks and
moves nothing. Captures are in `index.html` under "Grid guide".

**Proposed for the app (not built here):** `Ctrl Shift G` toggles the same overlay.
`desktop/ui` loads a copy of `keylines.js` and the shortcut calls `spriteKeylines.show(on)`; it
redraws when the window is resized or the section changes, and is not remembered between starts.

**The check** runs after centring, as "RULE 2". It reads the variables from the page, so it runs
on the real UI as soon as `app.css` defines them; a page that defines none fails. A violation
names the selector, the nearest keyline and the offset. It prints what it excluded and why:
on these pages 7 rail icons, and the text inside 1 or 2 buttons and badges per page.
`--pairs` also lists how many edges sit on each keyline.

Before the moves (variables defined, nothing moved), 460 edges off across the 12 renders:

```text
FAIL (120)  after/dashboard.html  [light, 1280x800]  101 items measured
FAIL (80)  after/dashboard.html  [light, 900x600]  102 items measured
FAIL (120)  after/dashboard.html  [dark, 1280x800]  101 items measured
FAIL (80)  after/dashboard.html  [dark, 900x600]  102 items measured
FAIL (3)  after/notes.html  [light, 1280x800]  39 items measured
FAIL (3)  after/notes.html  [light, 900x600]  39 items measured
FAIL (3)  after/notes.html  [dark, 1280x800]  39 items measured
FAIL (3)  after/notes.html  [dark, 900x600]  39 items measured
FAIL (12)  after/workflows.html  [light, 1280x800]  57 items measured
FAIL (12)  after/workflows.html  [light, 900x600]  57 items measured
FAIL (12)  after/workflows.html  [dark, 1280x800]  57 items measured
FAIL (12)  after/workflows.html  [dark, 900x600]  57 items measured
  OFF +1px div#content > header.strip > h1 "Today": [main pane, text] on no keyline: left edge 25 is +1 from "inset" (24); ...
  OFF +16px ... ul.rows.asks > li:nth-of-type(1) > span.end "20 minutes ago": ... right edge 712 is +16 from "col 2 end" (696)
  OFF -11px div.dash > aside > section.group:nth-of-type(1) > h2 "To do": ... left edge 765 is -11 from "col 3 + 2 text" (776)
```

Most of the Dashboard's count is the 1 px from the rail's hairline and the fluid columns. After
the moves: 0 off, and rule 1 still 0 of 200 pairs off (worst 0.22 px).

Proof that it bites: a copy of the Dashboard with the "Latest" heading moved 2 px right exits 1 with
`OFF +2px ... h2 "Latest": [main pane, text] on no keyline: left edge 26 is +2 from "inset" (24)`.

Two things the check does not do. It accepts any keyline of the pane, so an edge on the wrong
line of the right kind passes. And in a pane beside a second list at 1280 wide, both the centred
and the from-the-inset reading lines exist, though a note uses one pair and a workflow the other.

## Vertical rhythm: three densities (2026-12-25)

The owner, looking at the final icon-rail design: "The desktop is seeming too tight vertically.
Should we design for more white space?" The answer to the earlier "Everything's a box, and it's
big" was fewer boxes and narrower navigation, not squeezed rows. Widths, the 44 px rail, the
absence of boxes, font sizes and control sizes (27 px buttons/fields, 19 px badges, 15 px
checkboxes) stay fixed; only vertical rhythm scales, through one set of `--v-*` variables in
`after/after.css` (same names meant for `desktop/ui/app.css`).

**Three sets by ratio on the 4 px unit:** **compact** is 1× (the current baseline); **regular**
scales ~1.2× (+4 / +8 px steps on the 4 px unit); **roomy** scales ~1.4× (+8 / +16 px steps).
Add `#compact`, `#regular` or `#roomy` to any mock page (combined with theme and grid by hyphens,
e.g. `#dark-roomy`, `#light-regular-grid`).

| Variable | What it sets | Compact (1×) | Regular (~1.2×) | Roomy (~1.4×) |
|---|---|---:|---:|---:|
| `--v-line` | body text line height (13 px text) | 19 px | 20 px | 22 px |
| `--v-line-small` | secondary text line height (12 px text) | 16 px | 18 px | 20 px |
| `--v-line-tile` | dashboard tile headline & schedule line height | 20 px | 22 px | 24 px |
| `--v-row` | single-line row min-height | 30 px | 36 px | 40 px |
| `--v-row-two` | two-line row min-height | 42 px | 48 px | 56 px |
| `--v-row-two-line` | primary line height inside a two-line row | 18 px | 20 px | 22 px |
| `--v-row-pad` | vertical padding of a single-line row and card | 4 px | 8 px | 8 px |
| `--v-pick-pad` | vertical padding of a selectable list row | 4 px | 4 px | 4 px |
| `--v-group` | space between groups (and note top padding) | 24 px | 32 px | 40 px |
| `--v-head-gap` | space under a group heading (and minor vertical gaps) | 8 px | 12 px | 16 px |
| `--v-tight` | tight vertical gap (heading sub-gap, tile sub-gap) | 4 px | 4 px | 8 px |
| `--v-pane-top` | pane top padding (`.page`, `.flow`) | 16 px | 20 px | 24 px |
| `--v-pane-bottom` | pane bottom padding (`.page`, `.flow`, `.note`) | 32 px | 40 px | 48 px |
| `--v-strip` | title strip height | 36 px | 40 px | 44 px |
| `--v-dash-gap` | space between dashboard tiles / sections | 16 px | 24 px | 32 px |
| `--v-dash-top` | space above dashboard tiles, list headings and actions | 12 px | 16 px | 20 px |
| `--v-note-line` | note body and workflow prose line height (14 px text) | 22 px | 24 px | 26 px |
| `--v-note-h1-line` | note title line height (22 px text) | 28 px | 32 px | 36 px |
| `--v-note-p` | paragraph spacing in a note | 8 px | 12 px | 16 px |
| `--v-note-task-pad` | vertical padding on a note task row | 2 px | 4 px | 6 px |
| `--v-note-check-top` | checkbox top offset in a note task | 3 px | 4 px | 5 px |

**Keeping rule 1 at 0.00 px across all three sets:** strip heights stay even (`36 / 40 / 44 px`),
so odd-height controls (`27 / 19 px`) still centre on 9-pixel capitals with `margin-top: 1px`;
single-line rows compute `line-height: calc(var(--v-row) - 2 * var(--v-row-pad) - 1px)` (`21 / 19 /
23 px`, always odd) so 15 px checkboxes stay on exact half-pixels; urgent status dots compute
`margin-top: calc((var(--v-line-small) - 8px) / 2)` (`4 / 5 / 6 px`); and note checkboxes step
`3 / 4 / 5 px` as `--v-note-line` steps `22 / 24 / 26 px`.

**Figures per set** (measured in headless Chromium; list capacities are whole rows that fit in the
list pane, and note lines are whole body lines that fit below the strip and top padding):

| Metric | Compact (1×) | Regular (~1.2×) | Roomy (~1.4×) |
|---|---:|---:|---:|
| Dashboard items in view (1280×800) | 18 of 18 (487 px) | 18 of 18 (586 px) | 18 of 18 (684 px) |
| Dashboard items in view (900×600) | 8 of 18 | 6 of 18 | 6 of 18 |
| Notes in view in list (1280×800 / 900×600) | 17 / 12 | 15 / 11 | 13 / 9 |
| Lines of a note in view (1280×800 / 900×600) | 33 / 24 | 30 / 22 | 27 / 19 |
| Workflows in view in list (1280×800 / 900×600) | 16 / 11 | 13 / 9 | 11 / 8 |

**Recommendation: Regular.** It gives rows, group headings and note paragraphs clear breathing room
while still fitting all 18 Dashboard items at 1280×800 and all 9 Workflows at 900×600 without
scrolling. Roomy pushes the 900×600 Workflows list into scrolling (8 of 9 in view) and trims a note
viewport to 19 lines, while compact keeps the vertical tightness the owner flagged.

**Check:** `align-check.mjs` passes all 36 checks (3 screens × 3 densities × 2 themes × 2 sizes)
with **0 violations** (rule 1: 0 of 600 pairs off, worst 0.22 px; rule 2: 0 edges off a keyline).
Captures of all three densities are in the first section of `index.html`.

## Alignment audit and automated check (`align-check.mjs`)

`docs/design/desktop-ux/align-check.mjs` launches headless Chromium over CDP (Node.js built-ins
only, no new dependencies) and measures element boxes, SVG `getBBox()`, and text baselines (`Range`
+ canvas font metrics). It exits non-zero on any violation.

**How to run:**
```sh
# Check the final redrawn screens (both themes, 1280x800 and 900x600 by default)
node docs/design/desktop-ux/align-check.mjs \
  docs/design/desktop-ux/after/dashboard.html \
  docs/design/desktop-ux/after/notes.html \
  docs/design/desktop-ux/after/workflows.html

# Check the real UI with the built-in host stand-in (or --init-script <path>)
node docs/design/desktop-ux/align-check.mjs --mock-host --section dashboard desktop/ui/index.html
```

**Before-fixes audit of `after/a/` (Dashboard, Notes, Workflows; light & dark; 1280×800 & 900×600):**
494 violations across 12 checks (`exit 1`):

| Rule | Count (12 checks) | What was found (measured) |
|---|---|---|
| `rail-hit-center` / `rail-selected-mark` | 84 + 12 | `#sidebar` was 44 px with `border-right: 1px` (`43 px` interior), placing every 32 px button and the selected mark at `left: 5.5 px` (half-pixel offset, SVG at `13.5 px`). |
| `rail-icon-geometry` | 24 | Notes SVG (`bbox` centre `7.75, 8.5`, `+0.5 px` low) and Memory SVG (`bbox` centre `8.0, 8.5`, `+0.5 px` low) sat off-centre in their `16×16` viewBox. |
| `strip-baseline` | 4 | On Notes, `.one > .strip` (`border-bottom: 1px`, 12 px `.state`) had baseline `21.80 px` vs `.list > .strip.side` (`border-bottom: 0`, 13 px `h1`) at `22.58 px` (`-0.78 px`). |
| `row-baseline` | 68 | Single-line `.rows > li` used `align-items: center`, shifting 12 px `.end` times/counts `-0.28 px` above the 13 px primary text baseline. |
| `row-control-align` | 28 | To-do checkboxes sat `-2.0 px` above the text's optical cap centre (inline `baseline` + `&nbsp;`); `.saved::before` and `.urgent > small::before` status dots used `baseline` instead of optical middle alignment. |
| `right-edge` | 2 | On Workflows at 1280×800, `.one > .strip` had `padding-right: 16 px` while `.flow` had `padding-right: 24 px` (`+8 px`). |
| `spacing-grid` | 132 | Off-4 px values: `.group > h2` `padding-bottom: 6px`, `.asks` `padding: 2px 12px`, `.today` `padding-top: 10px`, `.today .answers` `gap: 6px`, `.notes a` `padding: 5px 8px`, `.words .in` `padding-left: 18px`, Weekly review `margin-top: 3px`. |
| `tabular-nums` | 140 | Group counts (`2`, `5`, `12`), relative times (`20 minutes ago`, `2 hours ago`, `1 day ago`), run counts (`41 runs`), and goal targets lacked `tabular-nums`. |

Raw summary before fixes:
```text
FAIL (56)  docs/design/desktop-ux/after/a/dashboard.html  [light, 1280x800]
FAIL (56)  docs/design/desktop-ux/after/a/dashboard.html  [light, 900x600]
FAIL (56)  docs/design/desktop-ux/after/a/dashboard.html  [dark, 1280x800]
FAIL (56)  docs/design/desktop-ux/after/a/dashboard.html  [dark, 900x600]
FAIL (39)  docs/design/desktop-ux/after/a/notes.html  [light, 1280x800]
FAIL (39)  docs/design/desktop-ux/after/a/notes.html  [light, 900x600]
FAIL (39)  docs/design/desktop-ux/after/a/notes.html  [dark, 1280x800]
FAIL (39)  docs/design/desktop-ux/after/a/notes.html  [dark, 900x600]
FAIL (29)  docs/design/desktop-ux/after/a/workflows.html  [light, 1280x800]
FAIL (28)  docs/design/desktop-ux/after/a/workflows.html  [light, 900x600]
FAIL (29)  docs/design/desktop-ux/after/a/workflows.html  [dark, 1280x800]
FAIL (28)  docs/design/desktop-ux/after/a/workflows.html  [dark, 900x600]
Total: 494 violations across 12 checks.
```

After fixes (`after/dashboard.html`, `after/notes.html`, `after/workflows.html` with `after/after.css`):
**0 violations across all 12 checks (`exit 0`).**

### Rule 1 check: how it measures, and what it found

For each text-and-widget pair the script draws the glyphs again in black on white, at the same
fractional pixel position as on the page, takes a screenshot and reads the ink: the cap height from a
flat capital of the text itself (an `H` in the same font when the text has none), the horizontal
extent from the whole text's own glyphs, a symbol such as `+` from its own ink both ways, and a
field from a copy of the field holding the glyph. Resolution is about 0.1 px. `--metrics-only` uses
font metrics instead; `--pairs` lists every pair; `--expect-pairs N` pins the number of pairs on a
page.

Coverage is asserted, not assumed. Under each page the script prints the pairs by kind and every
widget found, as *paired* (with its target: line, first line or block middle) or *alone* with the
reason (`no text in its <a>` for a rail icon, `no text on its line` for buttons on a line of
their own). A checkbox, switch, dot or icon that shares a row (`li`, `label`, `header`, `p`,
heading) with text but is on none of its lines fails as `text-widget-coverage`, as does any pair
whose glyphs could not be read. There is no height limit and no skipped ancestor.

| | Pairs (12 renders) | Off | Worst |
|---|---|---|---|
| Pages at 78b2320, this check | 192 | 4: the Notes `+`, 1.50 px low in its button, in all four renders | 1.50 px |
| Same pages, earlier check (an `H` for every text, layout boxes for x) | 192 | 0 (24 button pairs at +0.50) | 0.50 px |
| After the fixes | 200 (a badge, "On · by Sprite", added to the Workflows strip) | 0 | 0.22 px (ink of "Run now" and "Remind me Thursday" right of centre: side bearings); every dy within 0.17 |

Fixes: buttons 26 to 27 px and strip controls on whole pixels (the +0.50 pairs are now 0.00, checked
against the capture's pixels: 9 rows above the capitals, 9 below); `+` lifted 1 px; field text lifted
1 px (it measured +0.92); the note's checkboxes moved from the row's middle to the first line.

Proof that it bites, on scratch copies of Workflows at 900x600 (exit code 1 each):

| Change | Result |
|---|---|
| badge moved 1 px down (`top: 1px`) | `OFF dy -1.00` beside "Bill reminders" |
| badge's text moved 1 px down inside it (`padding-top: 2px`) | `OFF dy +1.00` inside "On · by Sprite" |
| Morning report's switch moved from the block's middle to the first line (`top: -8px`) | `OFF dy +7.96` (after the text: middle of 2-line block) |

## The three redrawn screens (final: variant A, 44 px icon rail)

`after/dashboard.html`, `after/notes.html`, `after/workflows.html` (one stylesheet,
`after/after.css`). Add `#dark` or `#light` to the address to choose the theme. Same invented
content as the before images.

| | Before | After (final, variant A) |
|---|---|---|
| Dashboard, boxes in view at 1280x800 | 11 | 3 (one approvals card, two buttons) |
| Dashboard, items in view at 1280x800 | 8 of 18, page 1554 px | 18 of 18, no scrolling |
| Primary navigation | 208 px sidebar, rows 33 px | 44 px icon rail, 32 px icon buttons (3.4% / 4.9%) |
| Notes, navigation share at 1280 / 900 | 35% / 50% | 21.6% (276 px) / 27.1% (244 px) |
| Workflows, navigation share at 1280 / 900 | 16% / 23% (detail stacked below) | 26.9% (344 px) / 27.1% (244 px), detail beside list |
| Note rows | 55 px | 42 px |
| Workflows, opened one | under the list, page 1248 px | beside the list, no scrolling; machine workflows in the same list |
| Buttons and fields | 33 and 37 px | 27 px |
| Alignment check (`align-check.mjs`) | 24 violations on real Dashboard | 0 violations across all 3 screens, both themes, both sizes, centring and grid |

What the redrawn screens leave out: they are pictures, not the app; nothing can be clicked.
"Done" on a to-do became a tick box and goals gained a 4 px bar; both show what is already there
in another shape, and either can be dropped without touching the rules.

## Navigation decision (2026-12-25)

The owner chose **variant A (44 px icon rail)** and asked that all buttons, badges and text be well
aligned. Variants B (top strip) and C (140 px text sidebar), along with the first 184 px sidebar
redraw, are dropped and archived under `after/old/` (links kept working in `index.html`).

- **Icon rail (`after/`):** 44 px rail on the window background (full 44 px interior, 1 px hairline
  on `#content`), seven 32×32 px icon buttons (Settings anchored at the bottom), hover tooltips with
  section name and shortcut, no printed labels or key hints.
- **Ask field:** opened as a command/ask overlay with `Ctrl K` instead of occupying permanent chrome.
- **Person's name ("Sam"):** lives in Settings, not repeated on every screen.
- **Key hints (`1`–`7`, `Ctrl K`):** shortcuts still work; shown in hover tooltips and Settings
  rather than printed beside every item.

## Build cards, in order

Each is an hour or less. Paths are under `desktop/`. Every visual card must pass
`node docs/design/desktop-ux/align-check.mjs` (both themes, 1280×800 and 900×600), use the `--v-*`
vertical rhythm variables for every vertical measure (never a raw vertical `px` value outside
invariant control/widget sizes and 1–2 px optical nudges), and each card's last line says which
keylines its screens use.

1. **The window is the size the stylesheet says.** Decide with the owner on their screen, then set
   the web view's zoom so the system text size setting does not also enlarge spacing and controls
   (finding 1). `src/main.rs`, `ui/app.css`. Do this first: it changes how every later card looks.
2. **Base sizes and alignment tokens.** 13 px text, 4 px spacing grid, `--hair`, radius 6, 27 px
   buttons and fields with optically centred text, 19 px badge/pill metrics (12 px text), `tabular-nums` for
   numbers, group headings in sentence case and scoped so they do not reach the note editor
   (finding 12). `ui/app.css`, `ui/capture.css`.
   Keylines and vertical rhythm: defines all ten `--key-*` variables and all `--v-*` vertical rhythm
   variables (set to the owner's chosen density) in `ui/app.css`; later cards read `--v-*` and never
   write raw vertical `px` values.
3. **Lists and facts without boxes.** `.list`, `dl.facts`, `.words`, `.log` lose fill and outline;
   rows use `--v-row` and `--v-row-two` with hairlines, single-line baseline alignment, and shared
   left/right edges. `ui/app.css`, `ui/app.js` (`item`), `ui/sections/sources.css`,
   `ui/sections/workflows.css`, `ui/sections/memory.css`.
   Keylines: inset, text, end; list-inset and hang in second lists.
4. **Navigation: 44 px icon rail (variant A).** Replace the 208 px sidebar with the 44 px icon rail
   (full 44 px interior, hairline on `#content`, seven 32×32 px icon buttons with 16×16 px 1.5 px
   stroke SVGs centred at `(8, 8)`, Settings anchored at the bottom, tooltips with shortcut), move
   Ask to a `Ctrl K` overlay, remove the "Sprite" row, footer name and printed key hints.
   `ui/index.html`, `ui/app.css`, `ui/app.js`.
   Keylines: rail.
5. **Title strip instead of page titles.** One `var(--v-strip)` strip per pane (full interior via
   inset hairline so baselines match across panes, right padding matching pane padding); remove the
   22 px titles. `ui/index.html`, `ui/app.css`, `ui/app.js`, `ui/sections/dashboard.js`,
   `workflows.js`, `sources.js`, `memory.js`.
   Keylines: inset and end (list-inset in a second list's strip).
6. **Dashboard.** Approvals as the one card, workflow tiles as unboxed text, to-do (optically
   centred checkboxes), goals and pages in a side column that stacks under 1000 wide.
   `ui/sections/dashboard.js`, `dashboard.css`.
   Keylines: inset, text, end, hang (the approvals card), col, gutter.
7. **Notes and Chat side lists.** Second list 232 px at 1280 and 200 px under 1000 (21.6% / 27.1%
   total nav with the 44 px rail), tighter rows, state in the strip on the same baseline as the list
   strip, 620 px note column. `ui/sections/notes.css`, `notes.js`, `chat.css`.
   Keylines: list, list-inset, hang, inset, text, end, read (centred).
8. **Workflows as two panes.** List on the left with box and machine workflows (300 px at 1280,
   200 px under 1000 — 26.9% / 27.1% total nav with the 44 px rail), the open one on the right.
   `ui/index.html`, `ui/sections/workflows.js`, `workflows.css`, `machine.js`, `machine.css`.
   Keylines: list, list-inset, hang, inset, text, end, read (from the inset).
9. **Machine steps and runs as lines.** No box per step, run output as plain indented text on the
   4 px grid. `ui/sections/machine.js`, `machine.css`.
   Keylines: inset, text (one step per indent), end, read.
10. **Settings as plain rows.** Facts in two columns of rows under group headings; devices as rows.
    `ui/sections/settings.js`, `settings.css`, `ui/index.html`.
    Keylines: inset, end, col, gutter.
11. **Memory and Sources in a small window.** The types column folds into the list under 1000
    wide; side list widths match rule 7 with the 44 px rail. `ui/sections/memory.css`, `memory.js`,
    `sources.css`.
    Keylines: list, list-inset, hang, inset, end.
12. **Empty states and the join screen.** One muted line each, per rule 10; join and claim forms on
    the new control sizes. `ui/app.js`, `ui/index.html`, `ui/sections/*.js` where a list can be empty.
    Keylines: inset for an empty line where rows would start; a centred empty state is off the grid by rule.
13. **Capture again and compare.** The same captures as this review, in the real window, after the
    cards above, verified with `align-check.mjs`. `docs/design/desktop-ux/` only.
    For this card ("Desktop look 6"): the real UI must define the `--key-*` variables and pass
    rule 2 of `align-check.mjs` as well as rule 1, both themes, both sizes; capture each screen
    once with the overlay on.
