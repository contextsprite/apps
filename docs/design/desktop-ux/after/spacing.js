// The space hierarchy (review.md, "Vertical rhythm"): measures every vertical gap between rendered
// boxes on the page, names the relationship it stands for and the level that relationship takes,
// and judges the rules. One source for the mock pages' overlay (#levels) and the alignment check
// (align-check.mjs loads this file into the page it measures; rule 3).
//
//   spriteSpacing()        -> { levels, declared, gaps: [{ rel, level, px, a, b, top, bottom, left, right }], violations }
//   spriteSpacing.show(on) -> draws or removes the overlay (fixed, no layout change)
//
// A box is an element's content box (padding and border taken off, so a row that carries its
// space as padding is measured text to text); a card (a fill that waits for an answer) is its own box.
(function () {
  const LEVELS = ["inside", "sibling", "heading", "group", "section"];
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const all = (s, root) => [...(root || document).querySelectorAll(s)].filter(shown);
  const name = (el) => {
    const t = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 28);
    return `${el.tagName.toLowerCase()}${el.classList.length ? "." + [...el.classList].join(".") : ""}${t ? ` "${t}"` : ""}`;
  };
  function box(el) {
    const r = el.getBoundingClientRect();
    if (el.matches(".asks, .strip")) return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    const cs = getComputedStyle(el), n = (k) => parseFloat(cs[k]) || 0;
    return { top: r.top + n("paddingTop") + n("borderTopWidth"), bottom: r.bottom - n("paddingBottom") - n("borderBottomWidth"), left: r.left + n("paddingLeft"), right: r.right - n("paddingRight") };
  }
  // The first line of an element that holds a line of text and then a block (a row's title).
  function firstLine(el) { const b = box(el); return { ...b, bottom: b.top + parseFloat(getComputedStyle(el).lineHeight) }; }
  // The first and last thing with a box of its own inside a container of items.
  const INTO = ".rows:not(.asks), .notes, .today, .dash, .dash > div, .dash > aside, .group, .words";
  function first(el) { while (el && el.matches(INTO) && el.firstElementChild) el = el.firstElementChild; return el; }
  function last(el) {
    while (el && el.matches(INTO) && el.lastElementChild) {
      if (el.matches(".dash, .today")) el = [...el.children].filter(shown).reduce((m, c) => (c.getBoundingClientRect().bottom > m.getBoundingClientRect().bottom ? c : m));
      else el = el.lastElementChild;
    }
    return el;
  }

  function measure() {
    const gaps = [];
    const add = (rel, level, a, b, A, B) => {
      A = A || box(a); B = B || box(b);
      gaps.push({ rel, level, px: Math.round((B.top - A.bottom) * 100) / 100, a: name(a), b: name(b), ea: a, eb: b, top: A.bottom, bottom: B.top, left: Math.max(Math.min(A.left, B.left), 0), right: Math.max(A.right, B.right) });
    };
    const next = (el) => { let n = el.nextElementSibling; while (n && !shown(n)) n = n.nextElementSibling; return n; };
    const prev = (el) => { let n = el.previousElementSibling; while (n && !shown(n)) n = n.previousElementSibling; return n; };

    // inside: within one item
    for (const t of all(".rows > li.two > .text")) { const s = t.querySelector("small"); if (s) add("a title to its second line", "inside", t, s, firstLine(t)); }
    for (const s of all(".notes a > span + span")) add("a title to its second line", "inside", prev(s), s);
    for (const h of all(".today article > small, .today article > strong")) { const n = next(h); if (n && !n.matches(".answers")) add("a tile's label or headline to what follows it", "inside", h, n); }
    // sibling: items of one list
    for (const li of all(".rows > li + li")) add("a row to the next row", "sibling", prev(li), li);
    for (const a of all(".notes a + a")) add("a row to the next row", "sibling", prev(a), a);
    for (const p of all(".note > :not(h1, h2) + :not(h1, h2)")) add("a paragraph or task to the next", "sibling", prev(p), p);
    for (const b of all(".today .answers, .actions")) { const p = prev(b); if (p) add("text to its buttons", "sibling", last(p), b); }
    // heading: a heading to what it heads; blocks of one group
    for (const h of all(".group > h2, .list h2, .note > h1, .note > h2")) { const n = next(h); if (n) add("a heading to its content", "heading", h, first(n)); }
    const tiles = all(".today > article");
    for (const t of tiles) {
      const r = t.getBoundingClientRect();
      const under = tiles.filter((o) => Math.abs(o.getBoundingClientRect().left - r.left) < 1 && o.getBoundingClientRect().top > r.top + 1).sort((x, y) => x.getBoundingClientRect().top - y.getBoundingClientRect().top)[0];
      if (under) add("a tile to the tile under it", "heading", t, under);
    }
    // group: between groups, above a heading, under the pane's strip
    for (const g of all(".group + .group")) add("a group to the next group", "group", last(prev(g)), first(g));
    for (const h of all(".list * + h2, .note > * + h2")) add("a group to the next group", "group", last(prev(h)), h);
    const scrollers = all(".page, .note, .flow, .list > .scroll");
    for (const sc of scrollers) {
      const strip = prev(sc), f = sc.firstElementChild && first(sc.firstElementChild);
      if (strip && strip.matches(".strip") && f) add("the pane's strip to its first content", "group", strip, f);
    }
    // section: the pane's bottom edge, and whole columns that stack
    for (const sc of scrollers) {
      const l = sc.lastElementChild && last(sc.lastElementChild);
      if (!l) continue;
      const r = sc.getBoundingClientRect(), end = r.top - sc.scrollTop + sc.scrollHeight, L = box(l);
      // Only where the content reaches the fold: a short pane just ends in empty space.
      if (sc.scrollHeight > sc.clientHeight + 1) add("the last content to the pane's bottom edge", "section", l, sc, L, { top: end, left: L.left, right: L.right });
    }
    for (const as of all(".dash > aside")) { const m = prev(as); if (m && as.getBoundingClientRect().top >= m.getBoundingClientRect().bottom - 1) add("a column to the column stacked under it", "section", last(m), first(as)); }
    return gaps;
  }

  function levelsDeclared() {
    const cs = getComputedStyle(document.documentElement), out = {};
    for (const l of LEVELS) { const v = parseFloat(cs.getPropertyValue(`--s-${l}`)); if (Number.isFinite(v)) out[l] = v; }
    return out;
  }

  function spacing() {
    const gaps = measure(), declared = levelsDeclared(), violations = [];
    const bad = (rule, selector, detail, offset) => violations.push({ rule: "space-hierarchy", selector, detail: `[${rule}] ${detail}`, offset: offset == null ? null : offset });
    const has = LEVELS.every((l) => l in declared);
    // Without declared levels (a page that predates them) the scale is read off the page: the
    // commonest gap of each relationship level.
    const levels = {};
    for (const l of LEVELS) {
      if (has) { levels[l] = declared[l]; continue; }
      const count = {};
      for (const g of gaps) if (g.level === l) count[g.px] = (count[g.px] || 0) + 1;
      const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
      if (top) levels[l] = Number(top[0]);
    }
    if (!has) bad("scale", ":root", `the page declares no space levels (--s-${LEVELS.filter((l) => !(l in declared)).join(", --s-")}): the scale below is the commonest measured gap of each relationship`);
    // The scale: on the 4 px unit; each level at least 1.5 x the one below and at least 4 px from it.
    const known = LEVELS.filter((l) => l in levels);
    for (const l of known) if (levels[l] % 4) bad("scale", `--s-${l}`, `${l} is ${levels[l]}px: not on the 4 px unit`);
    for (let i = 1; i < known.length; i++) {
      const lo = levels[known[i - 1]], hi = levels[known[i]];
      if (hi < 1.5 * lo) bad("scale", `--s-${known[i]}`, `${known[i]} (${hi}px) is less than 1.5 x ${known[i - 1]} (${lo}px)`, hi - 1.5 * lo);
      if (hi - lo < 4) bad("scale", `--s-${known[i]}`, `${known[i]} (${hi}px) is within 4 px of ${known[i - 1]} (${lo}px)`, hi - lo);
    }
    // The same relationship takes the same level everywhere: every measured gap is its level.
    for (const g of gaps) {
      const want = levels[g.level];
      if (want != null && Math.abs(g.px - want) > 0.5) bad("same-level", g.b, `${g.rel}: ${g.px}px between ${g.a} and ${g.b}; the ${g.level} level is ${want}px`, g.px - want);
    }
    // A heading sits closer to its own content than to anything above it: above at least 2 x below.
    for (const below of gaps.filter((g) => g.rel === "a heading to its content" || (g.rel === "a tile's label or headline to what follows it" && g.ea.tagName === "SMALL"))) {
      const above = gaps.find((g) => g.eb === below.ea && g !== below) || gaps.find((g) => g.eb.contains(below.ea) && g.eb !== below.ea && Math.abs(g.bottom - below.ea.getBoundingClientRect().top) < 1);
      if (above && above.px < 2 * below.px) bad("heading", below.a, `${above.px}px above the heading (${above.rel}), ${below.px}px below it (${below.rel}): above must be at least 2 x below`, above.px - 2 * below.px);
    }
    // Related things are closer to each other than to anything unrelated.
    for (const c of all(".rows, .notes, .today article, .rows > li.two, .notes a, .group, .note")) {
      const inside = gaps.filter((g) => c.contains(g.ea) && c.contains(g.eb) && g.eb !== c);
      const out = gaps.filter((g) => c.contains(g.ea) !== c.contains(g.eb) || g.ea === c || g.eb === c).filter((g) => g.eb.tagName && !g.eb.matches(".page, .note, .flow, .scroll") || g.ea === c);
      if (!inside.length || !out.length || c.matches(".note")) continue;
      const far = inside.reduce((m, g) => (g.px > m.px ? g : m)), near = out.reduce((m, g) => (g.px < m.px ? g : m));
      if (near.px <= far.px) bad("related", name(c), `${far.px}px inside it (${far.rel}), but only ${near.px}px to something outside it (${near.rel}: ${near.a} / ${near.b})`, near.px - far.px);
    }
    return { levels, declared: has, gaps: gaps.map(({ ea, eb, ...g }) => g), violations, inView: inView() };
  }

  // What fits in the window without scrolling, and how many drawn lines are in it.
  function inView() {
    const whole = (el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 0.5; };
    const n = (sel) => all(sel).filter(whole).length;
    let noteLines = 0;
    for (const el of all(".note > *")) {
      const r = el.getBoundingClientRect(), lh = parseFloat(getComputedStyle(el).lineHeight) || 1;
      noteLines += Math.max(0, Math.min(Math.round(r.height / lh), Math.floor((innerHeight - r.top) / lh)));
    }
    // A drawn line: a border or an inset shadow on something that is not a control,
    // and the mark beside what the box changed.
    let lines = 0;
    for (const el of all("#app *")) {
      if (el.closest("button, input, kbd, svg, .badge, .pill, .goal")) continue;
      const r = el.getBoundingClientRect();
      if (r.top >= innerHeight || r.bottom <= 0) continue;
      const cs = getComputedStyle(el);
      const border = ["Top", "Right", "Bottom", "Left"].filter((k) => parseFloat(cs[`border${k}Width`]) > 0 && cs[`border${k}Style`] !== "none").length;
      const shadow = cs.boxShadow !== "none" ? cs.boxShadow.split(/,(?![^(]*\))/).filter((x) => /inset/.test(x)).length : 0;
      // a bottom border below the fold is not in view
      if (border && r.bottom > innerHeight && !parseFloat(cs.borderTopWidth)) continue;
      lines += border + shadow + (el.matches(".by-box") ? 1 : 0);
    }
    return { rows: n(".rows:not(.pick) > li"), tiles: n(".today > article"), list: n(".notes a, .rows.pick > li"), noteLines, lines };
  }

  const COLOUR = { inside: "#0a8fd0", sibling: "#1a9c5b", heading: "#d97a00", group: "#d6247f", section: "#7a3fd0" };
  spacing.show = function (on) {
    document.getElementById("spacing-overlay")?.remove();
    if (!on) return;
    const { gaps, levels } = spacing();
    const layer = document.createElement("div");
    layer.id = "spacing-overlay";
    layer.setAttribute("aria-hidden", "true");
    layer.style.cssText = "position:fixed;inset:0;z-index:2147483646;pointer-events:none;overflow:hidden";
    const seen = new Set();
    for (const g of gaps) {
      if (g.bottom - g.top < 0.5 || g.top > innerHeight) continue;
      const c = COLOUR[g.level], w = Math.min(g.right, innerWidth) - g.left;
      const band = document.createElement("div");
      band.style.cssText = `position:absolute;left:${g.left}px;top:${g.top}px;width:${w}px;height:${g.bottom - g.top}px;background:${c};opacity:.42`;
      layer.appendChild(band);
      // One name per run of the same relationship in a column, so the names stay readable.
      const key = `${g.rel}|${Math.round(g.left)}|${g.rel === "a row to the next row" || g.rel === "a title to its second line" || g.rel === "a paragraph or task to the next" || g.level === "inside" ? "" : Math.round(g.top)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const label = document.createElement("div");
      label.textContent = `${g.level} ${g.px}`;
      label.style.cssText = `position:absolute;left:${g.level === "inside" ? g.left + w - 58 : g.left + Math.min(w * 0.45, 150)}px;top:${(g.top + g.bottom) / 2 - 8}px;padding:0 5px;font:700 12px/16px system-ui,sans-serif;white-space:nowrap;color:#fff;background:${c};border-radius:3px`;
      layer.appendChild(label);
    }
    const key = document.createElement("div");
    key.style.cssText = "position:absolute;right:8px;bottom:8px;display:flex;gap:4px;font:700 12px/18px system-ui,sans-serif";
    for (const l of LEVELS) if (l in levels) { const k = document.createElement("span"); k.textContent = `${l} ${levels[l]}`; k.style.cssText = `padding:0 6px;color:#fff;background:${COLOUR[l]};border-radius:3px`; key.appendChild(k); }
    layer.appendChild(key);
    document.documentElement.appendChild(layer);
  };

  globalThis.spriteSpacing = spacing;

  // On a mock page: "levels" in the address (#levels, #roomy-levels, #dark-compact-levels) shows the overlay.
  if (typeof location !== "undefined" && typeof addEventListener === "function") {
    const draw = () => spacing.show(location.hash.slice(1).split("-").includes("levels"));
    addEventListener("load", () => (document.fonts ? document.fonts.ready.then(draw) : draw()));
    addEventListener("resize", draw);
    addEventListener("hashchange", draw);
  }
})();
