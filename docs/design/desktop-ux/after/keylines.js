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

  keylines.show = function (on) {
    document.getElementById("keylines-overlay")?.remove();
    if (!on) return;
    const layer = document.createElement("div");
    layer.id = "keylines-overlay";
    layer.setAttribute("aria-hidden", "true");
    layer.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:hidden;font:10px/12px system-ui,sans-serif";
    for (const pane of keylines()) {
      // The rail has one keyline: its edge.
      const drawn = pane.kind === "rail"
        ? [{ name: "rail", x: pane.width, side: "end" }]
        : pane.lines.filter((l) => COLOUR[l.side] && !/2 text$/.test(l.name));
      drawn.sort((a, b) => a.x - b.x);
      let quietRow = 0;
      for (const l of drawn) {
        const quiet = l.step || l.side.startsWith("hang");
        const right = l.side.endsWith("end");
        const x = pane.left + l.x - (right ? 1 : 0); // the line's pixel is inside the edge it marks
        const line = document.createElement("div");
        line.style.cssText = `position:absolute;top:${pane.top}px;height:${pane.height}px;left:${x}px;width:0;border-left:1px ${quiet ? "dotted" : "solid"} ${COLOUR[l.side]};opacity:${quiet ? 0.7 : 0.85}`;
        layer.appendChild(line);
        // Names at the top, on the empty side of the line (left of a start, right of an end) so they
        // do not cover what sits on it. Named lines in the top row; "text" and "hang" under the strip.
        const label = document.createElement("div");
        label.textContent = l.name.replace(/^.* \+ text$/, "text").replace(/^.* [+-] hang$/, "hang");
        const stripH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--c-strip")) || 40;
        const top = pane.top + (quiet ? stripH + 1 + (quietRow++ % 2) * 11 : right ? 11 : 0); // starts in the first row, ends in the second
        label.style.cssText = `position:absolute;top:${top}px;${right ? `left:${x + 1}px` : `right:${innerWidth - x}px`};padding:0 2px;font:9px/11px system-ui,sans-serif;white-space:nowrap;color:#fff;background:${COLOUR[l.side]};opacity:${quiet ? 0.8 : 1}`;
        layer.appendChild(label);
      }
    }
    document.documentElement.appendChild(layer);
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
