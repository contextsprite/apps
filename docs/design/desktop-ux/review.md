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
2. **Space groups; lines do not.** Things belong together because they are closer to each other than
   to anything else (rule 11). Draw a line only where space alone would let two things be misread,
   and list it here with its reason. Two are kept: **the line between a second list and the open
   pane** (two columns of text side by side would read across as one) and **the mark beside a
   paragraph the box changed** (nothing else says who wrote it). No line between rows, under a
   heading, under a title strip, beside the rail, or round the approvals card (its fill marks it).
   Drawn lines in view at 1280x800: Dashboard 22 before (5d12b3d), 0 after; Notes 4 before, 2 after.
   Outlines of controls (buttons, fields, tick boxes) are not counted.
3. **Vertical space comes from the five levels of rule 11**; horizontal space from the keylines
   ("The grid guide") and gaps of 4, 8, 12 or 16 px within a line.
4. **Type is a short scale of variables, right at interface scale 1.0:** body 15 px (`--t-body`),
   secondary 13 (`--t-small`), group heading 15 semibold, muted, sentence case (`--t-heading`, never
   smaller than the rows it heads), tile headline 16 (`--t-title`), note text 16 (`--t-note`), note
   heading 18, note title 24. Nothing is smaller than 13 except a key hint (12). Each has its own
   line height variable.
5. **Controls are 29 px high** (`--c-control`), radius 6. At most one accent-filled button in a view.
   An action on a row is a tick box or a quiet text button, not a filled one.
6. **List rows have room.** Rows are a sibling space apart, text to text (16 px by default). In a
   list to pick from the row carries that space itself, 8 px above and below, so the chosen row's
   fill has room and the whole row can be clicked. A second piece of information goes on the same
   line in muted 13 px where it fits. The selected row has the soft accent fill and no border.
7. **Navigation takes at most a third of the window.** Primary navigation is **variant A: a 44 px
   icon rail** on the window background, with seven 32×32 icon buttons (Settings anchored at the
   bottom), hover tooltips with section name and shortcut, no printed labels or key hints, and Ask
   moved to a `Ctrl K` overlay. Notes and Workflows keep their second list, sized so rail + second
   list stays under 33.3% at both 1280 and 900 wide (Notes: 232 px at 1280, 200 px under 1000;
   Workflows: 300 px at 1280, 200 px under 1000). Side-by-side groups stack under 1000 wide. Never
   three navigation columns under 1000 px.
8. **A title strip (`--c-strip`, 44 px) tops each pane**, and holds only: what is open (15 px semibold), its state
   ("Saved", "On · by Sprite"), and the pane's one action ("+", "Run now"). No large page title; the
   sidebar already says where you are. The app's name is not repeated inside the window.
9. **Reading text is at most about 66 characters wide** (620 px in a note); pages of rows are at
   most three 320 px columns wide (1024 px) and start at the left, beside the sidebar, not centred.
10. **An empty state is one muted line where the content would be**, saying what is missing and the
    key or button that makes one. No box, no heading over an empty group, no blank pane behind a
    divider.
11. **Vertical space is a hierarchy of five levels, named by relationship, never a raw pixel value:**
    `--s-inside` (within one item), `--s-sibling` (between items of a list), `--s-heading` (a heading
    to its content), `--s-group` (between groups), `--s-section` (a pane's bottom edge, stacked
    columns). Checked by `align-check.mjs` (its rule 3) on the gaps between rendered boxes:
    - each level is at least 1.5 times the one below, and never within 4 px of it;
    - the space above a heading is at least twice the space below it;
    - related things are closer to each other than to anything unrelated;
    - one relationship takes one level, on every screen.

    Line heights (`--t-line*`) and control heights (`--c-*`) are separate variables. See "Vertical
    rhythm" below.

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

   To get there: line heights are whole pixels; 15 px text draws 11-pixel capitals and 13 px text
   9-pixel ones, so every widget beside or around them has an **odd height** (button and field 29,
   badge and pill 21, checkbox and switch 15, dot 7, bar 5). 16 px note text draws 12-pixel capitals,
   so its checkbox is 16. In the even strip an odd control takes 1 px of top margin (`--c-nudge`). A field draws its
   text 1 px lower than a button and `+` is drawn 1 px below the capitals' middle; both are lifted
   in the stylesheet.
2. **Every edge sits on a keyline (the horizontal grid).** Each pane has a small set of named
   vertical keylines, all on the 4 px unit, defined as `--key-*` variables. Hairlines and fills
   lie on one at both ends, within 0.5 px. Text and widgets have their own width, so the check
   places one edge: a left edge on a start line, a right edge on an end line, or the item
   follows (or leads) a neighbour on its line by a gap of 0, 4, 8, 12 or 16 px, where that
   neighbour is itself on a keyline or placed by the same gap rule, so a chain of gaps reaches
   back to a keyline. Off the grid by rule, and counted by the script: text inside a button,
   badge, pill or key hint (centred in it, rule 1), centred text such as an empty state, and
   the rail's icons (centred on the rail's axis). See "The grid guide" below for the names.
3. **One left edge per pane.** A pane's title-strip heading, group headings, row text (or leading
   checkbox), and hairlines start at the same x coordinate (within < 1 px).
4. **One baseline per row.** All text on a single-line row (primary text, secondary `<small>`, and
   right-aligned time/count) shares one alphabetic baseline (`align-items: baseline`, spread ≤ 0.25
   px). Non-text inline marks (checkboxes, 7 px status dots, 5 px goal bars) centre optically on the
   text's cap height.
5. **Title strips (`--c-strip`, even height) aligned across panes.** Every `.strip` has a full
   `var(--c-strip)` interior (36 / 40 / 44 px by density) and no line under it. Text baselines match
   across side-by-side strips (≤ 0.5 px) and odd-height controls sit vertically centred with 1 px
   top margin.
6. **4 px spacing grid.** Gaps, paddings, margins and the five space levels are multiples of 4 px.
   Control heights (odd for rule 1) do not change with density.
7. **Icon rail box and stroke.** The 44 px rail has a full 44 px interior and no line beside it. Each hit area is 32×32 px centred on integer
   pixels (`left: 6px`, centre `22 px`), the selected mark fills that exact 32×32 box, and every
   icon is a 16×16 px SVG (`viewBox="0 0 16 16"`, `stroke-width: 1.5`, round caps/joins) whose
   artwork bounding box centres at `(8, 8)`.
8. **Badge, pill, and button metrics.** Buttons and fields are 29 px high; badges and pills are 21 px high with 13 px medium text,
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
`#dark-grid` or `#light-grid`. Start lines are pink, end lines blue, the one and two text steps
dotted pink, hang lines dotted orange, with the names at the top. Every name is clamped inside
the window and staggered to a free row rather than overlap a neighbour, and no name covers the
page's own text, controls or icons (`grid-labels-check.mjs` measures this). It is a fixed layer that takes no clicks and moves nothing. Captures are in
`index.html` under "Grid guide".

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

## Vertical rhythm: a hierarchy of space, in three densities (2026-12-26)

The owner: "I think the spaces are not being handled properly. Visual hierarchy is important when
spacing"; "Lists are too tight, not enough padding, making it daunting to read"; "the fonts are
_way_ too tiny"; "I'd like to have less lines and use whitespace grouping". The first attempt
(5d12b3d) scaled some twenty variables named after elements, so neighbouring gaps came out nearly
equal. Now a gap is chosen by asking one question: what is the relationship between these two things?

| Level | Between | Compact | Regular | Roomy (default) |
|---|---|---:|---:|---:|
| `--s-inside` | a title and its second line; a tile's label, headline and text | 4 | 4 | 4 |
| `--s-sibling` | rows, paragraphs, tasks; text and its buttons; inside the approvals card | 8 | 12 | 16 |
| `--s-heading` | a heading and its content; dashboard tiles stacked in one group | 12 | 20 | 24 |
| `--s-group` | groups; above a heading; under a title strip | 24 | 40 | 48 |
| `--s-section` | the last content and the pane's bottom edge; stacked columns | 36 | 60 | 72 |

One number makes a density, the sibling space: heading is 1.5 times it (rounded up to 4 px), group
twice heading, section 1.5 times group. Inside stays 4 px, so one item stays one item.

Type sizes are the same at every density; line heights and the strip follow it. Size / line height:

| Variable | Use | Compact | Regular | Roomy |
|---|---|---:|---:|---:|
| `--t-body`, `--t-heading` | rows, body; group headings (semibold) | 15 / 21 | 15 / 23 | 15 / 23 |
| `--t-small` | secondary text | 13 / 17 | 13 / 19 | 13 / 19 |
| `--t-title` | a tile's headline | 16 / 22 | 16 / 24 | 16 / 26 |
| `--t-note` | note text, workflow prose | 16 / 24 | 16 / 26 | 16 / 28 |
| `--t-note-heading` | a heading in a note | 18 / 24 | 18 / 26 | 18 / 28 |
| `--t-note-title` | a note's title | 24 / 30 | 24 / 32 | 24 / 36 |
| `--c-strip` | title strip | 36 | 40 | 44 |
| `--c-row-pad` | the part of the sibling space a pickable row carries, each side | 4 | 4 | 8 |

Fixed: `--c-control` 29, `--c-badge` 21, `--c-check` 15 (16 in a note), `--c-dot` 7, `--c-bar` 5,
`--c-icon` 16, `--c-rail-item` 32, `--c-rail-gap` 4, `--c-nudge` 1 (optical corrections).

**One setting:** `data-density` on the root element; without it, roomy. On a mock page put
`#compact`, `#regular` or `#roomy` in the address, with a theme or an overlay by hyphens
(`#dark-roomy`, `#light-regular-grid`). `#levels` draws every gap with its level's name.

**Figures** (1280x800 / 900x600):

| | Compact | Regular | Roomy |
|---|---:|---:|---:|
| Dashboard items in view, of 18 | 18 / 8 | 18 / 6 | 18 / 4 |
| Room for notes in the list | 14 / 10 | 12 / 9 | 11 / 8 |
| Room for lines of a note | 30 / 22 | 27 / 20 | 25 / 18 |
| Workflows in view, of 9 | 9 / 9 | 9 / 7 | 9 / 6 |

"In view" is measured in the page. "Room for" is worked out from the row and line heights, because
the mock has only 9 notes and a 12-line note.

**Recommendation: roomy.** It answers the owner's complaint about tight lists, and at 1280x800 the
whole Dashboard and all 9 workflows still fit. The cost is a small window: at 900x600 the Dashboard
shows 4 of 18 items before scrolling, where regular shows 6.

**Check:** `align-check.mjs --density all` on the three pages: 36 runs, 0 violations. The same rule on
5d12b3d (Dashboard and Notes, compact and regular, light, both sizes): 125 violations in 8 runs,
none passing. For example the heading "From your workflows" had 32 px above it and 29 px below, and
the note list started 4 px under its strip while its rows were 8 px apart.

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

# The same in all three densities
node docs/design/desktop-ux/align-check.mjs --density all docs/design/desktop-ux/after/{dashboard,notes,workflows}.html

# Check the real UI with the built-in host stand-in (or --init-script <path>)
node docs/design/desktop-ux/align-check.mjs --mock-host --section dashboard desktop/ui/index.html
```

The script's rule 3 is the space hierarchy (rule 11 above; the gaps are measured by
`after/spacing.js`, which also draws `#levels`). The real app does not declare the levels yet, so
there its findings are printed but do not fail the run; they do once `--s-*` is in `ui/app.css`.
Use `--scale 2` only for sharper captures: the glyph check is defined at 1.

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
| Note rows | 55 px | 62 px (roomy, 15 px text) |
| Workflows, opened one | under the list, page 1248 px | beside the list, no scrolling; machine workflows in the same list |
| Buttons and fields | 33 and 37 px | 29 px |
| Alignment check (`align-check.mjs`) | 24 violations on real Dashboard | 0 violations across all 3 screens, both themes, both sizes, centring and grid |

What the redrawn screens leave out: they are pictures, not the app; nothing can be clicked.
"Done" on a to-do became a tick box and goals gained a 4 px bar; both show what is already there
in another shape, and either can be dropped without touching the rules.

## Navigation decision (2026-12-25)

The owner chose **variant A (44 px icon rail)** and asked that all buttons, badges and text be well
aligned. Variants B (top strip) and C (140 px text sidebar), along with the first 184 px sidebar
redraw, are dropped and archived under `after/old/` (links kept working in `index.html`).

- **Icon rail (`after/`):** 44 px rail on the window background (full 44 px interior, no line
  beside it), seven 32×32 px icon buttons (Settings anchored at the bottom), hover tooltips with
  section name and shortcut, no printed labels or key hints.
- **Ask field:** opened as a command/ask overlay with `Ctrl K` instead of occupying permanent chrome.
- **Person's name ("Sam"):** lives in Settings, not repeated on every screen.
- **Key hints (`1`–`7`, `Ctrl K`):** shortcuts still work; shown in hover tooltips and Settings
  rather than printed beside every item.

## As built (2026-12-26)

Every screen captured and measured again, in `as-built/`; `index.html` opens with the comparison.

- **With content:** `sh docs/design/desktop-ux/as-built/capture.sh <report folder>` draws the real `desktop/ui`
  files in Chromium with the invented content of `as-built/host.js` (21 states, light and dark, at 1280x800,
  900x600 and 1024x640; the capture window at 520x230) and runs `align-check.mjs` on each: 122 renders.
  1024x640 is what a 1280x800 window shows at the app's default scale of 1.25. `as-built/measure.mjs` counts
  containers, Dashboard items in view and the navigation share. The Notes list with no note open is only
  captured empty: the section opens a note by itself as soon as there is one.
- **The real window:** the app on a throwaway test box (`core/examples/testbox.rs`), with its own compositor,
  session bus, home, state and config folders, text size setting 1.36. It joined, wrote three notes through its
  own commands, and stepped through the sections by a throwaway script that is not in the repository.
  Settings was not opened: it shows this workstation's hardware.

Measured in the real window (CSS px, WebKitGTK, zoom 1.25): window 1024x640 for 1280x800, rail 43.99, rail button
31.99, strip 35.99, "+" and Send 26.99, chosen note row 42.95, list text 13, second line 12, note text 12.675,
task box 14.99. All match the stylesheet, so finding 1 is fixed.

**Fixed here** (CSS only): a waiting question in the Workflows list broke its text into two-letter lines at 200 px
and its fill did not hang; the "No note is open" line stood at the foot of the pane; task boxes in a note sat 1 px
high, 4 px right of the column and their text 11 px off its line; note lines were a fraction of a pixel; the note
column was 608 px, not 620, in a 1280 window at the default scale; key hints in the capture window were 1 px low; an
open page's buttons were 26 px high and its title 1 px off them; the pager's page number was off the grid; the last
field of a record's form read 0.87 px off; the Chat field showed a sideways scrollbar in WebKitGTK.

**Left, with reasons** (every one is in `as-built/remaining.txt`: rule, selector, offset, renders):

| Screens | Reports | Why it is left |
|---|---:|---|
| Dashboard (and behind Ask), open page, Workflows, Machine, Settings: rule 3 | 336 | `app.css` declares no `--s-*` levels, so gaps are uneven (Dashboard: 17 and 21 px under two headings; Settings: 24 above a heading, 17 below). Needs the levels, the `--t-*` type and the removal of row lines on every screen: a card of its own. |
| Notes: editor parts | 84 | Drag handles, caret, contents marks and the 6 px fill of the current line belong to the editor bundle. At 900 wide a task's text is one step past the last named keyline ("inset + 2 text"). |
| Ask overlay: rule 1 | 8 | The check pairs the field and key hint with the page behind the veil. Not a real offset; the overlay itself was only looked at. |

Off the rules, but not reported by the check: body text is 13 px and note text 12.675 (rule 4 says 15 and 16);
strips are 36 px (rule 8: 44); hairlines remain between rows, under headings and under strips (rule 2); Workflows
has a window strip and a pane strip, so its list starts under an empty 36 px band; Workflows, Memory and Sources
give 33.7% to navigation in a 1280 window at the default scale (rule 7: a third); at that scale the Dashboard's side
column goes under the rest, because it needs 1117 CSS px beside it.

## Build cards, in order

Each is an hour or less. Paths are under `desktop/`. Every visual card must pass
`node docs/design/desktop-ux/align-check.mjs` (both themes, 1280×800 and 900×600), use the space levels
(`--s-*`), type (`--t-*`) and control (`--c-*`) variables for every vertical measure (never a raw
vertical `px` value), group by space and add no line that rule 2 does not list, and each card's last line says which
keylines its screens use.

1. **The window is the size the stylesheet says.** Decide with the owner on their screen, then set
   the web view's zoom so the system text size setting does not also enlarge spacing and controls
   (finding 1). `src/main.rs`, `ui/app.css`. Do this first: it changes how every later card looks.
2. **Base sizes and alignment tokens.** 15 px text, 13 px secondary, 4 px spacing grid, `--hair`, radius 6, 29 px
   buttons and fields with optically centred text, 21 px badge/pill metrics (13 px text), `tabular-nums` for
   numbers, group headings in sentence case and scoped so they do not reach the note editor
   (finding 12). `ui/app.css`, `ui/capture.css`.
   Keylines and vertical rhythm: defines all ten `--key-*` variables and the `--s-*`, `--t-*` and `--c-*`
   variables of `after/after.css` (roomy, or the owner's choice) in `ui/app.css`; later cards read them
   and never write raw vertical `px` values. From then on the check holds the app to rule 3.
3. **Lists and facts without boxes.** `.list`, `dl.facts`, `.words`, `.log` lose fill and outline;
   rows are `--s-sibling` apart with no lines, single-line baseline alignment, and shared
   left/right edges. `ui/app.css`, `ui/app.js` (`item`), `ui/sections/sources.css`,
   `ui/sections/workflows.css`, `ui/sections/memory.css`.
   Keylines: inset, text, end; list-inset and hang in second lists.
4. **Navigation: 44 px icon rail (variant A).** Replace the 208 px sidebar with the 44 px icon rail
   (full 44 px interior, no line beside it, seven 32×32 px icon buttons with 16×16 px 1.5 px
   stroke SVGs centred at `(8, 8)`, Settings anchored at the bottom, tooltips with shortcut), move
   Ask to a `Ctrl K` overlay, remove the "Sprite" row, footer name and printed key hints.
   `ui/index.html`, `ui/app.css`, `ui/app.js`.
   Keylines: rail.
5. **Title strip instead of page titles.** One `var(--c-strip)` strip per pane (no line under
   it, baselines match across panes, right padding matching pane padding); remove the
   22 px titles. `ui/index.html`, `ui/app.css`, `ui/app.js`, `ui/sections/dashboard.js`,
   `workflows.js`, `sources.js`, `memory.js`.
   Keylines: inset and end (list-inset in a second list's strip).
6. **Dashboard.** Approvals as the one card, workflow tiles as unboxed text, to-do (optically
   centred checkboxes), goals and pages in a side column that stacks under 1000 wide.
   `ui/sections/dashboard.js`, `dashboard.css`.
   Keylines: inset, text, end, hang (the approvals card), col, gutter.
7. **Notes and Chat side lists.** Second list 232 px at 1280 and 200 px under 1000 (21.6% / 27.1%
   total nav with the 44 px rail), rows padded by `--c-row-pad`, state in the strip on the same baseline as the list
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
