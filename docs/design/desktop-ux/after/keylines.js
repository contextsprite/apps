// The horizontal grid guide: works out each pane's keylines from the page's CSS variables
// (--key-*), and draws them as an overlay. One source for the mock pages, the alignment check
// (align-check.mjs loads this file into the page it measures) and, later, the app.
//
//   spriteKeylines()        -> [{ kind, el, left, width, lines: [{ name, x, side }], problems }]
//   spriteKeylines.show(on) -> draws or removes the overlay (fixed, no layout change)
//
// A line's x is measured from its pane's left edge. Sides: "start" (left edges sit on it),
// "end" (right edges), "hang-start" / "hang-end" (edges of a fill that hangs outside the text),
// "edge-start" / "edge-end" (the pane's own edges, for full-width hairlines).
(function () {
  const PANES = [
    ["rail", "#sidebar, [data-pane=rail]"],
    ["list", ".panes > .list, [data-pane=list]"],
    ["main", ".panes > .one, [data-pane=main]"],
  ];

  function shown(el) {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  }

  // A variable's value in px as the pane sees it (calc() and var() resolved), or null if not set.
  function px(pane, name) {
    if (!getComputedStyle(pane).getPropertyValue(name).trim()) return null;
    const probe = document.createElement("i");
    probe.style.cssText = `position:fixed;visibility:hidden;height:0;padding:0;border:0;box-sizing:content-box;width:var(${name})`;
    pane.appendChild(probe);
    const w = parseFloat(getComputedStyle(probe).width);
    probe.remove();
    return Number.isFinite(w) ? w : null;
  }

  function panes() {
    const found = [];
    for (const [kind, selector] of PANES) for (const el of document.querySelectorAll(selector)) if (shown(el)) found.push({ kind, el });
    // A section without a second list is one pane: the whole content area.
    const content = document.querySelector("#content");
    if (content && shown(content) && !found.some((p) => p.kind !== "rail" && content.contains(p.el))) found.push({ kind: "main", el: content });
    return found;
  }

  function keylines() {
    return panes().map(({ kind, el }) => {
      const r = el.getBoundingClientRect();
      const W = r.width;
      const v = (n) => px(el, `--key-${n}`);
      const lines = [{ name: "pane edge", x: 0, side: "edge-start" }, { name: "pane edge", x: W, side: "edge-end" }];
      const problems = [];
      const add = (name, x, side, step) => lines.push({ name, x, side, step: !!step });
      const text = v("text"), hang = v("hang");
      const start = (name, x) => {
        add(name, x, "start");
        if (text != null) { add(`${name} + text`, x + text, "start", true); add(`${name} + 2 text`, x + 2 * text, "start", true); }
      };
      const width = (n) => { const w = v(n); if (w == null) problems.push(`--key-${n} is not defined`); else if (Math.abs(W - w) > 0.5) problems.push(`pane is ${W}px wide, --key-${n} is ${w}px`); };

      if (kind === "rail") { width("rail"); return { kind, el, left: r.left, top: r.top, width: W, height: r.height, lines, problems }; }

      if (kind === "list") {
        width("list");
        const inset = v("list-inset");
        if (inset == null) problems.push("--key-list-inset is not defined");
        else {
          start("list-inset", inset);
          add("list-end", W - inset, "end");
          if (hang != null) { add("list-inset - hang", inset - hang, "hang-start"); add("list-end + hang", W - inset + hang, "hang-end"); }
        }
        return { kind, el, left: r.left, top: r.top, width: W, height: r.height, lines, problems };
      }

      const inset = v("inset"), end = v("end"), col = v("col"), gutter = v("gutter"), read = v("read");
      if (inset == null) problems.push("--key-inset is not defined");
      if (end == null) problems.push("--key-end is not defined");
      if (inset == null || end == null) return { kind, el, left: r.left, top: r.top, width: W, height: r.height, lines, problems };
      const ends = [];
      const endLine = (name, x) => { add(name, x, "end"); ends.push([name, x]); };
      start("inset", inset);
      endLine("end", W - end);
      // Columns of one width with one gutter, counted from the inset, as many as fit whole.
      if (col != null && gutter != null) {
        for (let n = 0; inset + n * (col + gutter) + col <= W - end + 0.5; n++) {
          const x = inset + n * (col + gutter);
          if (n > 0) start(`col ${n + 1}`, x);
          endLine(`col ${n + 1} end`, x + col);
        }
      }
      // The reading column: from the inset, and centred in the pane where there is room.
      if (read != null) {
        if (inset + read < W - end - 0.5) endLine("inset + read", inset + read);
        const c = (W - read) / 2;
        if (c > inset + 0.5) { start("read", c); endLine("read end", c + read); }
      }
      if (hang != null) {
        add("inset - hang", inset - hang, "hang-start");
        for (const [name, x] of ends) add(`${name} + hang`, x + hang, "hang-end");
      }
      return { kind, el, left: r.left, top: r.top, width: W, height: r.height, lines, problems };
    });
  }

  const COLOUR = { start: "#d6247f", end: "#0a8fd0", "hang-start": "#d97a00", "hang-end": "#d97a00" };
  const LABEL_H = 13; // one row of overlay names (11px/13px font)
  const LABEL_FONT = "11px/13px system-ui,sans-serif";
  // Boxes a name must not cover besides text: widgets (a border is content too), rail links and icons.
  const WIDGETS = "button, input, select, textarea, [role=button], [role=checkbox], [role=tab], [role=switch], #sidebar a, svg, img";

  keylines.show = function (on) {
    document.getElementById("keylines-overlay")?.remove();
    if (!on) return;
    // The page's own text, so a name is never placed over it: the overlay must not hide content.
    const textRects = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const host = node.parentElement;
      if (!host || host.closest("script, style") || !node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const q of range.getClientRects()) if (q.width > 0 && q.height > 0) textRects.push(q);
    }
    // Widget and icon boxes too, so a name never covers a control's border or a rail icon.
    for (const el of document.querySelectorAll(WIDGETS)) {
      if (!shown(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) textRects.push(r);
    }
    const layer = document.createElement("div");
    layer.id = "keylines-overlay";
    layer.setAttribute("aria-hidden", "true");
    layer.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:hidden;font:10px/12px system-ui,sans-serif";
    document.documentElement.appendChild(layer);
    // Lines and names go in two layers, names above lines: a keyline must never strike through a name.
    const lineLayer = document.createElement("div");
    const labelLayer = document.createElement("div");
    layer.appendChild(lineLayer);
    layer.appendChild(labelLayer);
    const stripH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--c-strip")) || 40;
    const placed = []; // boxes of names already placed
    const hits = (box, list) => list.some((r) => Math.min(box.right, r.right) - Math.max(box.left, r.left) > 0.5 && Math.min(box.bottom, r.bottom) - Math.max(box.top, r.top) > 0.5);
    for (const pane of keylines()) {
      // The rail has one keyline: its edge.
      const drawn = pane.kind === "rail"
        ? [{ name: "rail", x: pane.width, side: "end" }]
        : pane.lines.filter((l) => COLOUR[l.side]);
      drawn.sort((a, b) => a.x - b.x);
      for (const l of drawn) {
        const quiet = l.step || l.side.startsWith("hang");
        const right = l.side.endsWith("end");
        const x = pane.left + l.x - (right ? 1 : 0); // the line's pixel is inside the edge it marks
        const line = document.createElement("div");
        line.className = "kl-line";
        line.style.cssText = `position:absolute;top:${pane.top}px;height:${pane.height}px;left:${x}px;width:0;border-left:1px ${quiet ? "dotted" : "solid"} ${COLOUR[l.side]};opacity:${quiet ? 0.7 : 0.85}`;
        lineLayer.appendChild(line);
        // The name sits on the empty side of its line (left of a start, right of an end), in the top
        // rows over the strip; "text", "2 text" and "hang" names under it. Each name is clamped inside
        // the window, staggered to a free row when a neighbour would overlap it, kept off the page's
        // own text, widget and icon boxes, and painted in the layer above every line; the overlay is fixed,
        // so no placement shifts the page's layout.
        const label = document.createElement("div");
        label.className = "kl-label";
        label.textContent = l.name.replace(/^.* \+ 2 text$/, "2 text").replace(/^.* \+ text$/, "text").replace(/^.* [+-] hang$/, "hang");
        label.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;padding:0 2px;font:${LABEL_FONT};white-space:nowrap;color:#fff;background:${COLOUR[l.side]};opacity:1`;
        labelLayer.appendChild(label);
        const m = label.getBoundingClientRect();
        const w = m.width, h = m.height || LABEL_H;
        // Candidate rows, nearest first: the name's own row, the other top row, then further down.
        const rows = quiet ? [0, 1, 2, 3, 4, 5] : right ? [1, 0, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5];
        const rowTop = (r) => pane.top + (quiet ? stripH + 1 + r * LABEL_H : r * LABEL_H);
        // If no candidate is clean (a dense seam), fall back to the one covering the least other
        // content, never silently to the first.
        let box = null, worst = Infinity;
        outer: for (const flip of [false, true]) {
          for (const r of rows) {
            const extendsRight = right !== flip;
            const left = Math.max(0, Math.min(extendsRight ? x + 1 : x - w, innerWidth - w));
            const cand = { left, top: rowTop(r), right: left + w, bottom: rowTop(r) + h };
            if (cand.right <= innerWidth + 0.5 && !hits(cand, placed) && !hits(cand, textRects)) { box = cand; break outer; }
            const overlap = [...placed, ...textRects].reduce((s, o) => s + Math.max(0, Math.min(cand.right, o.right) - Math.max(cand.left, o.left)) * Math.max(0, Math.min(cand.bottom, o.bottom) - Math.max(cand.top, o.top)), 0);
            if (overlap < worst) { worst = overlap; box = cand; }
          }
        }
        placed.push(box);
        label.style.left = `${box.left}px`;
        label.style.top = `${box.top}px`;
        label.style.visibility = "visible";
      }
    }
  };

  globalThis.spriteKeylines = keylines;

  // On a mock page: "grid" in the address (#grid, #dark-grid, #light-grid, #dark-roomy-grid) shows the overlay.
  if (typeof location !== "undefined") {
    const draw = () => keylines.show(location.hash.slice(1).split("-").includes("grid"));
    addEventListener("load", () => (document.fonts ? document.fonts.ready.then(draw) : draw()));
    addEventListener("resize", draw);
    addEventListener("hashchange", draw);
  }
})();
