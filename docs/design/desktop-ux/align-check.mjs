#!/usr/bin/env node
// Alignment checker for Sprite desktop screens (mock pages and desktop/ui/index.html).
// Uses headless Chromium over CDP with zero external npm dependencies.
//
// Usage:
//   node docs/design/desktop-ux/align-check.mjs [options] <file-or-url>...
//
// Options:
//   --theme <light|dark|both>     Theme(s) to check (default: both)
//   --size <WxH[,WxH...]>         Viewport size(s) (default: 1280x800,900x600)
//   --density <name[,name]|all>   Vertical densities to check on mock pages (default: the page's own)
//   --init-script <path>          JS file injected before page load (e.g. host stand-in)
//   --mock-host                   Inject built-in invented-content Tauri host stand-in
//   --section <name>              Switch to section (for desktop/ui/index.html)
//   --screenshot <path>           Save PNG screenshot (only with 1 target/theme/size)
//   --expect-pairs <n>            Fail unless exactly n text-and-widget pairs are found per page
//   --pairs                       List every text-and-widget pair with its offset (rule 1)
//   --json                        Output machine-readable JSON
//   --chrome <path>               Browser binary (default: chromium / google-chrome)
//   --help                        Show help

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import zlib from "node:zlib";
import path from "node:path";
import { pathToFileURL } from "node:url";

// The keyline derivation shared with the mock pages' overlay (and, later, the app).
const KEYLINES_SRC = fs.readFileSync(new URL("./after/keylines.js", import.meta.url), "utf8");
// The space hierarchy shared with the mock pages' overlay: gaps between rendered boxes, by relationship (rule 3).
const SPACING_SRC = fs.readFileSync(new URL("./after/spacing.js", import.meta.url), "utf8");

function parseArgs(argv) {
  const opts = {
    themes: ["light", "dark"],
    sizes: [
      { w: 1280, h: 800 },
      { w: 900, h: 600 },
    ],
    initScript: null,
    mockHost: false,
    section: null,
    screenshot: null,
    json: false,
    chrome: process.env.CHROME || "chromium",
    targets: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      console.log(`Usage: node docs/design/desktop-ux/align-check.mjs [options] <file-or-url>...

Options:
  --theme <light|dark|both>   Theme(s) to check (default: both)
  --size <WxH[,WxH...]>       Viewport size(s) (default: 1280x800,900x600)
  --density <name[,name]|all> Densities to check on mock pages: compact, regular, roomy (default: the page's own)
  --init-script <path>        JS file injected before page load (e.g. host stand-in)
  --mock-host                 Inject built-in invented-content host stand-in for desktop/ui/index.html
  --section <name>            Switch to a section after load (e.g. dashboard, notes, workflows)
  --screenshot <path>         Save PNG screenshot (single target/theme/size)
  --scale <n>                 Device pixels per px for the screenshot (default 1; check at 1)
  --expect-pairs <n>          Fail unless exactly n text-and-widget pairs are found on each page checked
  --pairs                     List every text-and-widget pair with its offset, not only the failing ones
  --metrics-only              Rule 1 from font metrics alone (default: from rendered glyph pixels)
  --json                      Print JSON report
  --chrome <path>             Chromium binary (default: chromium)
`);
      process.exit(0);
    } else if (a === "--theme") {
      const v = argv[++i];
      opts.themes = v === "both" ? ["light", "dark"] : v.split(",").map((s) => s.trim()).filter(Boolean);
    } else if (a === "--size") {
      opts.sizes = argv[++i].split(",").map((s) => {
        const [w, h] = s.trim().split("x").map(Number);
        if (!w || !h) throw new Error(`Invalid size: ${s}`);
        return { w, h };
      });
    } else if (a === "--density") {
      const v = argv[++i], known = ["compact", "regular", "roomy"];
      opts.densities = v === "all" ? known : v.split(",").map((s) => s.trim()).filter(Boolean);
      for (const d of opts.densities) if (!known.includes(d)) throw new Error(`Unknown density: ${d}`);
    } else if (a === "--init-script") {
      opts.initScript = argv[++i];
    } else if (a === "--mock-host") {
      opts.mockHost = true;
    } else if (a === "--section") {
      opts.section = argv[++i];
    } else if (a === "--screenshot") {
      opts.screenshot = argv[++i];
    } else if (a === "--scale") {
      opts.scale = Number(argv[++i]); // device pixels per px, for a sharper --screenshot only (the rules are measured at 1)
    } else if (a === "--json") {
      opts.json = true;
    } else if (a === "--expect-pairs") {
      opts.expectPairs = Number(argv[++i]);
    } else if (a === "--pairs") {
      opts.pairs = true;
    } else if (a === "--metrics-only") {
      opts.metricsOnly = true;
    } else if (a === "--chrome") {
      opts.chrome = argv[++i];
    } else if (a.startsWith("-")) {
      throw new Error(`Unknown option: ${a}`);
    } else {
      opts.targets.push(a);
    }
  }
  if (!opts.targets.length) {
    throw new Error("Provide at least one HTML file or URL. Use --help for usage.");
  }
  // A density is a word in the page's address (#roomy, #dark-roomy).
  if (opts.densities) opts.targets = opts.targets.flatMap((t) => opts.densities.map((d) => `${t}${t.includes("#") ? "-" : "#"}${d}`));
  return opts;
}

const BUILTIN_MOCK_HOST = `
(() => {
  const now = Math.floor(Date.now() / 1000);
  const responses = {
    start: { paired: true, locked: false, kept: true, person: "Sam", box_name: "Home box", version: "0.9.4" },
    theme_get: { look: "system" },
    dashboard: {
      approvals: [
        { id: "a1", about: "Send the reply to the roofer", asked_by: "Inbox triage", source: "Mail", at: now - 1200 },
        { id: "a2", about: 'Add "Dentist, 14 April 09:30" to the calendar', asked_by: "Dates from mail", source: "Mail", at: now - 7200 },
      ],
      cards: [
        {
          name: "Morning report", headline: "Dry until four, then showers", urgent: false,
          parts: [{ title: "", lines: [
            { lead: "09:30", title: "Stand-up", detail: "Room 2", figure: "15 min" },
            { lead: "13:00", title: "Lunch with Priya", detail: "Mill Lane", figure: "1 h" },
            { lead: "18:15", title: "Choir", detail: "St Anne's hall", figure: "1.5 h" },
          ] }],
        },
        {
          name: "Bill reminders", headline: "2 bills this week", urgent: true, run: "r1",
          choices: ["Paid both", "Remind me Thursday"],
          parts: [{ title: "", lines: [
            { lead: "Fri", title: "Electricity", detail: "Northgrid", figure: "84.20" },
            { lead: "Sun", title: "Gas", detail: "Northgrid", figure: "57.10" },
          ] }],
        },
      ],
      todo: [
        { id: "t1", title: "Water the tomatoes", due_at: now, every: "day" },
        { id: "t2", title: "Ring the roofer back", due_at: now + 86400 },
      ],
      goals: [
        { title: "Run", target: 3, per: "week", value: 2, state: "on_track" },
        { title: "Read", target: 20, per: "day", value: 20, state: "met" },
      ],
      views: [
        { title: "Household money", about: "", updated_at: now - 14400 },
        { title: "Lisbon trip", about: "", updated_at: now - 172800 },
      ],
      notices: [
        { title: "The seed order left the depot.", text: "Parcel tracking", at: now - 3600 },
        { title: "The box updated itself to version 0.9.4.", text: "", at: now - 86400 },
      ],
    },
    notes_list: [
      { id: "n1", title: "Allotment plan for spring", updated_at: now - 7200 },
      { id: "n2", title: "Questions for the roofer", updated_at: now - 18000 },
    ],
    workflows_list: [
      { id: "w1", name: "Morning report", enabled: true, runs: 41, by: "Sprite" },
      { id: "w2", name: "Bill reminders", enabled: true, runs: 12, by: "Sprite" },
    ],
    machine_list: [],
    settings_get: { person: "Sam", box: "127.0.0.1:4100", devices: [{ id: "d1", name: "Linux desktop", self: true }] },
  };
  window.__TAURI__ = {
    core: { invoke: async (cmd) => responses[cmd] ?? {} },
    event: { listen: async () => () => {} },
  };
})();
`;

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve);
      this.ws.addEventListener("error", reject);
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method && this.events.has(msg.method)) {
        for (const fn of this.events.get(msg.method)) fn(msg.params, msg.sessionId);
      }
    });
  }
  send(method, params = {}, sessionId = undefined) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  on(method, fn) {
    if (!this.events.has(method)) this.events.set(method, []);
    this.events.get(method).push(fn);
  }
  close() {
    this.ws.close();
  }
}

async function launchChrome(chromeBin) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "align-check-"));
  const proc = spawn(
    chromeBin,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      `--user-data-dir=${userDataDir}`,
      "--remote-debugging-port=0",
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`Chromium startup timed out:\n${stderr}`)), 12000);
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chromium exited early (${code}):\n${stderr}`));
    });
  });

  const cdp = new CDPClient(wsUrl);
  await cdp.ready;

  return {
    cdp,
    async close() {
      try { cdp.close(); } catch {}
      try { proc.kill("SIGTERM"); } catch {}
      await new Promise((r) => setTimeout(r, 150));
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    },
  };
}

// Browser-side measurement function evaluated inside Chromium.
function runBrowserAudit(dotBoxes) {
  const violations = [];
  const R = (n) => Math.round(n * 100) / 100;

  function add(rule, selector, detail, offsetPx = null) {
    violations.push({
      rule,
      selector,
      detail,
      offset: offsetPx == null ? null : R(offsetPx),
    });
  }

  function sel(el) {
    if (!el || el.nodeType !== 1) return "<unknown>";
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 4) {
      let s = cur.tagName.toLowerCase();
      if (cur.id) {
        s += `#${cur.id}`;
        parts.unshift(s);
        break;
      }
      const cls = [...cur.classList].filter((c) => !c.startsWith("js-")).slice(0, 2);
      if (cls.length) s += "." + cls.join(".");
      const parent = cur.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.tagName === cur.tagName);
        if (same.length > 1) s += `:nth-of-type(${same.indexOf(cur) + 1})`;
      }
      parts.unshift(s);
      cur = parent;
    }
    return parts.join(" > ");
  }

  function visible(el) {
    if (!el || el.nodeType !== 1) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  // Accurate alphabetic baseline & optical cap-center via Range + 2D Canvas font metrics.
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const metricCache = new Map();

  function fontMetrics(cs) {
    const key = `${cs.fontStyle}|${cs.fontWeight}|${cs.fontSize}|${cs.fontFamily}`;
    if (metricCache.has(key)) return metricCache.get(key);
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const m = ctx.measureText("Hg");
    const mCap = ctx.measureText("H");
    const fAsc = m.fontBoundingBoxAscent || parseFloat(cs.fontSize) * 0.8;
    const fDesc = m.fontBoundingBoxDescent || parseFloat(cs.fontSize) * 0.2;
    const capH = mCap.actualBoundingBoxAscent || parseFloat(cs.fontSize) * 0.72;
    const res = { fAsc, fDesc, capH, ratio: fAsc / (fAsc + fDesc) };
    metricCache.set(key, res);
    return res;
  }

  function directTextRuns(el) {
    const runs = [];
    const cs = getComputedStyle(el);
    const fm = fontMetrics(cs);
    for (const node of el.childNodes) {
      if (node.nodeType === 3 && node.textContent.trim().length > 0) {
        const range = document.createRange();
        const txt = node.textContent;
        const start = txt.search(/\S/);
        let end = txt.length;
        while (end > start && /\s/.test(txt[end - 1])) end--;
        range.setStart(node, start);
        range.setEnd(node, end);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
        for (const r of rects) {
          const baseline = r.top + r.height * fm.ratio;
          const capTop = baseline - fm.capH;
          const capCenter = (capTop + baseline) / 2;
          runs.push({
            el,
            text: txt.slice(start, end).slice(0, 32),
            rect: r,
            baseline,
            capTop,
            capCenter,
            fontSize: parseFloat(cs.fontSize),
          });
        }
      }
    }
    return runs;
  }

  function allTextRuns(root) {
    const runs = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!node.textContent.trim()) continue;
      const parent = node.parentElement;
      if (!parent || !visible(parent)) continue;
      const cs = getComputedStyle(parent);
      const fm = fontMetrics(cs);
      const txt = node.textContent;
      const start = txt.search(/\S/);
      let end = txt.length;
      while (end > start && /\s/.test(txt[end - 1])) end--;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
      for (const r of rects) {
        const baseline = r.top + r.height * fm.ratio;
        const capTop = baseline - fm.capH;
        const capCenter = (capTop + baseline) / 2;
        runs.push({
          el: parent,
          text: txt.slice(start, end).slice(0, 32),
          rect: r,
          baseline,
          capTop,
          capCenter,
          fontSize: parseFloat(cs.fontSize),
          font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`,
          extra: `font-variant-numeric:${cs.fontVariantNumeric};font-feature-settings:${cs.fontFeatureSettings};letter-spacing:${cs.letterSpacing};text-transform:${cs.textTransform};font-weight:${cs.fontWeight}`,
          full: txt.slice(start, end),
          single: rects.length === 1,
        });
      }
    }
    return runs;
  }

  // ---------------------------------------------------------------------------
  // RULE 1 (first, the owner's priority): TEXT-TO-WIDGET CENTRING
  // Wherever text sits beside or inside a widget, the text's optical centre (the
  // midpoint of its cap height, read from rendered glyph pixels: never the line box)
  // is on the widget's vertical centre within 0.5 px. Text inside a button, badge,
  // pill or key hint is centred both ways within 0.5 px, the horizontal from the
  // ink of the text's own glyphs. Every pair is recorded with its offset (text
  // centre minus widget centre; + means the text is low/right).
  //
  // One target per kind of row, never "whichever is nearer":
  //   - the row's text is on one line: that line;
  //   - several lines, widget BEFORE the text (checkbox, dot, icon): the FIRST line;
  //   - several lines, widget AFTER the text (switch, button, count): the MIDDLE of
  //     the block, first line's cap top to last line's baseline.
  // The row is the widget's nearest ancestor holding text outside the widget; the
  // search stops at a, button, label, li, tr, header, h1-h6, p, summary. A widget
  // is "alone" only when that row holds no text or none of its text is on the
  // widget's line; every widget is listed as paired or alone, with the reason.
  // ---------------------------------------------------------------------------
  const pairs = [];
  const coverage = [];
  window.__alignFields = [];
  const BOX_SEL = 'button, .badge, .pill, .chip, kbd, [role="button"]';
  const FIELD_SEL = 'input[type="text"], input[type="search"], input[type="password"], input[type="email"], input[type="number"], input:not([type]), select';
  const BESIDE_SEL = 'input[type="checkbox"], input[type="radio"], .switch, .toggle, .goal, progress, meter, svg, img, .dot';
  const COUNT_SEL = ".rows > li > .end, .list > li > .end, .group > h2 > span, .num, .count, .state, time";
  const STOP_SEL = "a, button, label, li, tr, header, h1, h2, h3, h4, h5, h6, p, summary";

  function pair(kind, widgetSel, text, note, at) {
    pairs.push({ kind, widget: widgetSel, text: String(text).slice(0, 32), note: note || "", ...at, metric: at.metric == null ? null : R(at.metric), metricDx: at.metricDx == null ? null : R(at.metricDx) });
  }
  // The glyph whose pixels give the cap height: a flat capital of the text itself where it has
  // one, else an H in the same font; a symbol with no letter or digit (such as +) is its own glyph.
  const capOf = (t) => { const m = t.match(/[BDEFHIKLMNPRTXZ]/); return m ? m[0] : /[\p{L}\p{N}]/u.test(t) ? "H" : t; };
  const probe = (r, ink) => ({ font: r.font, extra: r.extra, baseline: r.baseline, left: r.rect.left, right: r.rect.right, text: r.full, cap: capOf(r.full), ink: !!ink && r.single });
  function linesOf(runs) {
    const lines = [];
    for (const r of [...runs].sort((a, b) => a.baseline - b.baseline)) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last[0].baseline - r.baseline) < 3) last.push(r);
      else lines.push([r]);
    }
    return lines;
  }
  function hGap(r, box) {
    if (r.rect.right <= box.left) return box.left - r.rect.right;
    if (r.rect.left >= box.right) return r.rect.left - box.right;
    return 0;
  }
  function besideTarget(startEl, widgetEl, box) {
    for (let a = startEl; a && a !== document.documentElement; a = a.parentElement) {
      const runs = allTextRuns(a).filter((r) => {
        if (widgetEl && widgetEl.contains(r.el)) return false;
        const b = r.el.closest(BOX_SEL);
        return !(b && a.contains(b) && b !== a && !(widgetEl && b.contains(widgetEl)));
      });
      if (!runs.length) {
        if (a.matches(STOP_SEL)) return { alone: `no text in its <${a.tagName.toLowerCase()}>` };
        continue;
      }
      const lines = linesOf(runs);
      if (!lines.some((l) => l.some((r) => r.capTop < box.bottom && r.baseline > box.top))) return { alone: "no text on its line", lost: a.matches(STOP_SEL) && !(widgetEl && widgetEl.matches(BOX_SEL + ", " + FIELD_SEL)) };
      const row = sel(a);
      if (lines.length === 1) {
        const near = lines[0].reduce((m, r) => (hGap(r, box) < hGap(m, box) ? r : m));
        return { y: near.capCenter, text: near.full, note: "", target: "line", row, top: probe(near), bottom: probe(near) };
      }
      const first = lines[0][0];
      const lastLine = lines[lines.length - 1][0];
      const before = (box.left + box.right) / 2 < Math.min(...runs.map((r) => r.rect.left));
      if (before) return { y: first.capCenter, text: first.full, note: `(before the text: first of ${lines.length} lines)`, target: "first line", row, top: probe(first), bottom: probe(first) };
      const block = (Math.min(...lines[0].map((r) => r.capTop)) + lastLine.baseline) / 2;
      return { y: block, text: first.full, note: `(after the text: middle of ${lines.length}-line block)`, target: "block middle", row, top: probe(first), bottom: probe(lastLine) };
    }
    return { alone: "no text around it" };
  }

  // 1a. Text inside a button, badge, pill or key hint: both ways, from the glyphs' own ink.
  for (const el of [...document.querySelectorAll(BOX_SEL)].filter(visible)) {
    const r = el.getBoundingClientRect();
    const runs = allTextRuns(el);
    const icons = [...el.querySelectorAll("svg, img")].filter(visible);
    if (!runs.length) continue; // icon-only: the rail checks cover it
    const boxCx = (r.left + r.right) / 2;
    const boxCy = (r.top + r.bottom) / 2;
    const lines = linesOf(runs);
    const cy = (Math.min(...lines[0].map((x) => x.capTop)) + lines[lines.length - 1][0].baseline) / 2;
    const iconRects = icons.map((i) => i.getBoundingClientRect());
    const rects = runs.map((x) => x.rect).concat(iconRects);
    const cx = (Math.min(...rects.map((x) => x.left)) + Math.max(...rects.map((x) => x.right))) / 2;
    pair("inside", sel(el), runs[0].full, "", {
      widgetY: boxCy, widgetX: boxCx, top: probe(lines[0][0]), bottom: probe(lines[lines.length - 1][0]),
      inks: runs.map((x) => probe(x, true)),
      iconL: iconRects.length ? Math.min(...iconRects.map((x) => x.left)) : null,
      iconR: iconRects.length ? Math.max(...iconRects.map((x) => x.right)) : null,
      metric: cy - boxCy, metricDx: cx - boxCx,
    });
  }
  // 1b. Text inside a field: a copy of the field is drawn with a cap glyph as its value and its pixels read.
  for (const el of [...document.querySelectorAll(FIELD_SEL)].filter(visible)) {
    const text = el.value || el.getAttribute("placeholder") || "";
    if (!text || el.tagName === "SELECT") continue;
    const cs = getComputedStyle(el);
    const fm = fontMetrics(cs);
    const r = el.getBoundingClientRect();
    const top = r.top + parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop);
    const bottom = r.bottom - parseFloat(cs.borderBottomWidth) - parseFloat(cs.paddingBottom);
    const baseline = (top + bottom) / 2 + (fm.fAsc - fm.fDesc) / 2;
    window.__alignFields.push(el);
    pair("field", sel(el), text, "", {
      widgetY: (r.top + r.bottom) / 2,
      field: { field: window.__alignFields.length - 1, cap: capOf(text), font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, extra: "" },
      metric: baseline - fm.capH / 2 - (r.top + r.bottom) / 2,
    });
  }
  // 1c. A widget beside text: checkbox, switch, icon, progress bar, button, badge, field.
  const widgetKind = (el) => el.matches("input") ? (el.type || "text") : el.matches("svg, img") ? "icon" : el.matches("button, [role=button]") ? "button" : el.matches(".badge, .pill, .chip") ? "badge" : (el.classList[0] || el.tagName.toLowerCase());
  for (const el of [...document.querySelectorAll(`${BESIDE_SEL}, ${BOX_SEL}, ${FIELD_SEL}`)].filter(visible)) {
    if (el.closest("#sidebar, [data-pane=rail]") && el.matches(BOX_SEL) && !allTextRuns(el).length) continue;
    const r = el.getBoundingClientRect();
    const t = besideTarget(el.parentElement, el, r);
    if (t.alone) { coverage.push({ widget: sel(el), kind: widgetKind(el), paired: false, why: t.alone, lost: !!t.lost }); continue; }
    coverage.push({ widget: sel(el), kind: widgetKind(el), paired: true, target: t.target, row: t.row });
    pair("beside", sel(el), t.text, t.note, { widgetY: (r.top + r.bottom) / 2, top: t.top, bottom: t.bottom, metric: t.y - (r.top + r.bottom) / 2 });
  }
  // 1d. A status dot drawn as ::before/::after, measured from its real box.
  for (const d of dotBoxes || []) {
    const host = (window.__alignDots || [])[d.i];
    if (!host || !visible(host)) continue;
    const box = { left: d.x, right: d.x + d.w, top: d.y, bottom: d.y + d.h };
    const t = besideTarget(host, null, box);
    if (t.alone) { coverage.push({ widget: sel(host) + d.pseudo, kind: "dot", paired: false, why: t.alone, lost: true }); continue; }
    coverage.push({ widget: sel(host) + d.pseudo, kind: "dot", paired: true, target: t.target, row: t.row });
    pair("dot", sel(host) + d.pseudo, t.text, t.note, { widgetY: (box.top + box.bottom) / 2, top: t.top, bottom: t.bottom, metric: t.y - (box.top + box.bottom) / 2 });
  }
  // 1e. A count, time or state word beside the row's text (text on the same line only).
  for (const el of [...document.querySelectorAll(COUNT_SEL)].filter(visible)) {
    if ([...el.querySelectorAll(COUNT_SEL)].some((c) => visible(c) && c.textContent.trim())) continue;
    const own = allTextRuns(el);
    const row = el.closest(".rows > li, .list > li, h2, .strip, .line") || el.parentElement;
    if (!own.length || !row) continue;
    const me = own[0];
    const others = allTextRuns(row).filter((x) => !el.contains(x.el) && !x.el.closest(BOX_SEL) &&
      Math.min(x.rect.bottom, me.rect.bottom) - Math.max(x.rect.top, me.rect.top) > 0.5 * Math.min(x.rect.height, me.rect.height));
    if (!others.length) continue;
    const near = others.reduce((m, x) => (hGap(x, me.rect) < hGap(m, me.rect) ? x : m));
    // Two sizes of text on one line (13 px secondary beside 15 px body) share a baseline, and so
    // cannot also share the middle of their capitals: those are held by the row-baseline rule.
    if (getComputedStyle(me.el).fontSize !== getComputedStyle(near.el).fontSize) continue;
    pair("count", sel(el), `${me.text} | ${near.text}`, "", { top: probe(me), bottom: probe(me), other: probe(near), metric: me.capCenter - near.capCenter });
  }


  // ---------------------------------------------------------------------------
  // 1. ICON RAIL: axis, hit-area centering, selected mark, SVG size & stroke
  // ---------------------------------------------------------------------------
  const sidebar = document.querySelector("#sidebar");
  if (sidebar && visible(sidebar)) {
    const railItems = [...sidebar.querySelectorAll("nav a, nav button")].filter(visible);
    const iconItems = railItems.filter((item) => item.querySelector("svg"));
    if (iconItems.length >= 2) {
      const sbRect = sidebar.getBoundingClientRect();
      const sbCs = getComputedStyle(sidebar);
      const borderRight = parseFloat(sbCs.borderRightWidth) || 0;
      const borderLeft = parseFloat(sbCs.borderLeftWidth) || 0;
      const railInnerLeft = sbRect.left + borderLeft;
      const railInnerRight = sbRect.right - borderRight;
      const railInnerCenterX = (railInnerLeft + railInnerRight) / 2;

      const iconCenters = [];
      const iconSpecs = [];

      for (const item of iconItems) {
        const ir = item.getBoundingClientRect();
        const hitCenterX = (ir.left + ir.right) / 2;
        const hitCenterY = (ir.top + ir.bottom) / 2;
        const leftGap = ir.left - railInnerLeft;
        const rightGap = railInnerRight - ir.right;
        const railOffset = hitCenterX - railInnerCenterX;

        if (Math.abs(railOffset) > 0.5 || Math.abs(ir.left - Math.round(ir.left)) > 0.05) {
          add(
            "rail-hit-center",
            sel(item),
            `hit area not centered on integer pixels in rail (left=${R(ir.left)}px, left gap ${R(leftGap)}px vs right gap ${R(rightGap)}px, rail inner width ${R(railInnerRight - railInnerLeft)}px)`,
            Math.abs(railOffset) > 0.5 ? railOffset : ir.left - Math.round(ir.left)
          );
        }

        const svg = item.querySelector("svg");
        const sr = svg.getBoundingClientRect();
        const svgCenterX = (sr.left + sr.right) / 2;
        const svgCenterY = (sr.top + sr.bottom) / 2;
        iconCenters.push({ el: svg, item, x: svgCenterX });

        if (Math.abs(svgCenterX - hitCenterX) > 0.5 || Math.abs(svgCenterY - hitCenterY) > 0.5) {
          add(
            "rail-icon-center",
            sel(svg),
            `icon not centered in hit area (dx=${R(svgCenterX - hitCenterX)}px, dy=${R(svgCenterY - hitCenterY)}px)`,
            Math.max(Math.abs(svgCenterX - hitCenterX), Math.abs(svgCenterY - hitCenterY))
          );
        }

        const isSelected = item.classList.contains("on") || item.getAttribute("aria-current") === "page";
        if (isSelected) {
          if (Math.abs(railOffset) > 0.5 || Math.abs(ir.left - Math.round(ir.left)) > 0.05) {
            add(
              "rail-selected-mark",
              sel(item),
              `selected-item mark off center in rail (left=${R(ir.left)}px, offset ${R(railOffset)}px)`,
              Math.abs(railOffset) > 0.5 ? railOffset : ir.left - Math.round(ir.left)
            );
          }
          if (Math.abs(svgCenterX - hitCenterX) > 0.5 || Math.abs(svgCenterY - hitCenterY) > 0.5) {
            add(
              "rail-selected-mark",
              sel(item),
              `icon off center inside selected mark (dx=${R(svgCenterX - hitCenterX)}px, dy=${R(svgCenterY - hitCenterY)}px)`,
              Math.max(Math.abs(svgCenterX - hitCenterX), Math.abs(svgCenterY - hitCenterY))
            );
          }
        }

        // Icon box, stroke weight, and inner geometry optical centering
        const scs = getComputedStyle(svg);
        const vb = (svg.getAttribute("viewBox") || "").trim().split(/\s+/).map(Number);
        iconSpecs.push({
          el: svg,
          w: R(sr.width),
          h: R(sr.height),
          strokeWidth: parseFloat(scs.strokeWidth) || 0,
          vb: vb.join(" "),
        });

        if (vb.length === 4 && typeof svg.getBBox === "function") {
          try {
            const bb = svg.getBBox();
            const vbCx = vb[0] + vb[2] / 2;
            const vbCy = vb[1] + vb[3] / 2;
            const bbCx = bb.x + bb.width / 2;
            const bbCy = bb.y + bb.height / 2;
            const scaleX = sr.width / vb[2];
            const scaleY = sr.height / vb[3];
            const dx = (bbCx - vbCx) * scaleX;
            const dy = (bbCy - vbCy) * scaleY;
            if (Math.abs(dx) > 0.4 || Math.abs(dy) > 0.4) {
              add(
                "rail-icon-geometry",
                sel(item),
                `SVG artwork off-center in viewBox (dx=${R(dx)}px, dy=${R(dy)}px, bbox=${R(bb.x)},${R(bb.y)} ${R(bb.width)}x${R(bb.height)})`,
                Math.max(Math.abs(dx), Math.abs(dy))
              );
            }
          } catch {}
        }
      }

      // Vertical axis check across all rail icons
      const axisX = iconCenters[0].x;
      for (const ic of iconCenters) {
        const diff = ic.x - axisX;
        if (Math.abs(diff) > 0.5) {
          add("rail-axis", sel(ic.el), `icon center X ${R(ic.x)} differs from rail axis ${R(axisX)}`, diff);
        }
      }

      // Icon consistency (size & stroke-width)
      const refSpec = iconSpecs[0];
      for (const sp of iconSpecs) {
        if (Math.abs(sp.w - refSpec.w) > 0.5 || Math.abs(sp.h - refSpec.h) > 0.5) {
          add("icon-consistency", sel(sp.el), `icon size ${sp.w}x${sp.h} differs from ${refSpec.w}x${refSpec.h}`, Math.max(Math.abs(sp.w - refSpec.w), Math.abs(sp.h - refSpec.h)));
        }
        if (Math.abs(sp.strokeWidth - refSpec.strokeWidth) > 0.1) {
          add("icon-consistency", sel(sp.el), `stroke-width ${sp.strokeWidth} differs from ${refSpec.strokeWidth}`, sp.strokeWidth - refSpec.strokeWidth);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 2. TITLE STRIPS: --c-strip height (default 36 px), vertical centering, baseline across panes
  // ---------------------------------------------------------------------------
  const strips = [...document.querySelectorAll(".strip")].filter(visible);
  const stripBaselines = [];
  for (const strip of strips) {
    const sr = strip.getBoundingClientRect();
    const stripCenterY = (sr.top + sr.bottom) / 2;
    const expectedStripH = parseFloat(getComputedStyle(strip).getPropertyValue("--c-strip")) || 36;
    if (Math.abs(sr.height - expectedStripH) > 0.5) {
      add("strip-height", sel(strip), `strip height is ${R(sr.height)}px, expected ${expectedStripH}px`, sr.height - expectedStripH);
    }

    const runs = allTextRuns(strip).filter((r) => !r.el.closest("button"));
    if (runs.length) {
      const refBase = runs[0].baseline;
      stripBaselines.push({ strip, baseline: refBase, top: sr.top });
      for (const r of runs) {
        if (Math.abs(r.baseline - refBase) > 0.5) {
          add(
            "strip-baseline",
            sel(r.el),
            `strip text "${r.text}" baseline ${R(r.baseline)} differs from "${runs[0].text}" baseline ${R(refBase)}`,
            r.baseline - refBase
          );
        }
        if (Math.abs(r.capCenter - stripCenterY) > 1.5) {
          add(
            "strip-center",
            sel(r.el),
            `strip text "${r.text}" optical center ${R(r.capCenter)} off strip center ${R(stripCenterY)}`,
            r.capCenter - stripCenterY
          );
        }
      }
    }

    for (const child of [...strip.children].filter(visible)) {
      if (child.tagName === "BUTTON" || child.tagName === "INPUT") {
        const cr = child.getBoundingClientRect();
        const cy = (cr.top + cr.bottom) / 2;
        if (Math.abs(cy - stripCenterY) > 0.5) {
          add("strip-center", sel(child), `strip control center Y ${R(cy)} off strip center ${R(stripCenterY)}`, cy - stripCenterY);
        }
      }
    }
  }

  // Cross-pane title strip baseline alignment (strips sharing the same top Y)
  if (stripBaselines.length >= 2) {
    const ref = stripBaselines[0];
    for (let i = 1; i < stripBaselines.length; i++) {
      const cur = stripBaselines[i];
      if (Math.abs(cur.top - ref.top) < 2) {
        const diff = cur.baseline - ref.baseline;
        if (Math.abs(diff) > 0.5) {
          add(
            "strip-baseline",
            sel(cur.strip),
            `title-strip baseline ${R(cur.baseline)} differs from ${sel(ref.strip)} baseline ${R(ref.baseline)} across panes`,
            diff
          );
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3. ONE BASELINE PER ROW & INLINE CONTROLS / CHECKBOXES / DOTS
  // ---------------------------------------------------------------------------
  const rowSelectors = [
    ".rows > li:not(.two)",
    ".today .line",
    ".group > h2",
    ".note .task",
    ".list > li:not(.two)",
  ];
  const rows = [...document.querySelectorAll(rowSelectors.join(","))].filter(visible);

  for (const row of rows) {
    const runs = allTextRuns(row);
    // Group runs that are on the same visual line (within 8px vertically)
    if (runs.length >= 2) {
      const primary = runs[0];
      const sameLine = runs.filter((r) => Math.abs(r.rect.top - primary.rect.top) < 10);
      for (let i = 1; i < sameLine.length; i++) {
        const r = sameLine[i];
        const diff = r.baseline - primary.baseline;
        if (Math.abs(diff) > 0.25) {
          add(
            "row-baseline",
            sel(r.el),
            `text "${r.text}" baseline ${R(r.baseline)} differs from "${primary.text}" baseline ${R(primary.baseline)} in ${sel(row)}`,
            diff
          );
        }
      }
    }

    // Check inline checkboxes and progress bars against the primary text's cap center
    if (runs.length >= 1) {
      const primary = runs[0];
      const widgets = [...row.querySelectorAll('input[type="checkbox"], .goal')].filter(visible);
      for (const w of widgets) {
        const wr = w.getBoundingClientRect();
        const wCenterY = (wr.top + wr.bottom) / 2;
        const diff = wCenterY - primary.capCenter;
        if (Math.abs(diff) > 1.25) {
          add(
            "row-control-align",
            sel(w),
            `control center Y ${R(wCenterY)} off text optical center ${R(primary.capCenter)} in ${sel(row)}`,
            diff
          );
        }
      }
    }
  }

  // Two-line rows: right-aligned control should be vertically centered in row
  for (const row of [...document.querySelectorAll(".rows > li.two")].filter(visible)) {
    const rr = row.getBoundingClientRect();
    const rowCy = (rr.top + rr.bottom) / 2;
    const end = row.querySelector(".end");
    if (end && visible(end)) {
      const er = end.getBoundingClientRect();
      const endCy = (er.top + er.bottom) / 2;
      if (Math.abs(endCy - rowCy) > 1.0) {
        add("row-control-align", sel(end), `end control center Y ${R(endCy)} off two-line row center ${R(rowCy)}`, endCy - rowCy);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 4. CONTROLS, BUTTONS, BADGES & PILLS: HEIGHT & OPTICAL CENTERING
  // ---------------------------------------------------------------------------
  const controlGroups = [...document.querySelectorAll(".answers, .actions, .row, .strip, .rows > li, .list > li")].filter(visible);
  for (const grp of controlGroups) {
    const ctrls = [...grp.querySelectorAll(':scope > button, :scope > input[type="text"], :scope > select, :scope > .end > button')].filter(visible);
    if (ctrls.length >= 2) {
      const refH = ctrls[0].getBoundingClientRect().height;
      for (let i = 1; i < ctrls.length; i++) {
        const h = ctrls[i].getBoundingClientRect().height;
        if (Math.abs(h - refH) > 0.5) {
          add("row-control-height", sel(ctrls[i]), `control height ${R(h)}px differs from ${R(refH)}px in ${sel(grp)}`, h - refH);
        }
      }
    }
  }

  const interactiveBadges = [...document.querySelectorAll("button, .badge, .pill, .chip, kbd")].filter(visible);
  for (const el of interactiveBadges) {
    if (el.closest("#sidebar") && el.querySelector("svg")) continue;
    const r = el.getBoundingClientRect();
    // Odd heights, so text with 9-pixel capitals (13 and 12 px) is centred exactly: see rule 1.
    // The page's own --c-control and --c-badge where it declares them (odd), else 27 and 19.
    const want = (n, d) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(n)) || d;
    const ctl = want("--c-control", 27), bdg = want("--c-badge", 19);
    if (el.tagName === "BUTTON" && !el.closest("#sidebar") && Math.abs(r.height - ctl) > 0.5) {
      add("control-height", sel(el), `button height is ${R(r.height)}px, expected ${ctl}px`, r.height - ctl);
    }
    if (el.matches(".badge, .pill") && Math.abs(r.height - bdg) > 0.5) {
      add("control-height", sel(el), `badge height is ${R(r.height)}px, expected ${bdg}px`, r.height - bdg);
    }
    // Text centring inside these boxes is rule 1 (measured from rendered glyphs), not repeated here.
  }

  // ---------------------------------------------------------------------------
  // 5. ONE LEFT EDGE PER PANE, ONE RIGHT EDGE, AND HAIRLINE BOUNDS
  // ---------------------------------------------------------------------------
  function checkPaneEdges(paneEl, stripEl, label) {
    const lefts = [];
    const rights = [];
    const hairlines = [];

    if (stripEl && visible(stripEl)) {
      const h1 = stripEl.querySelector("h1");
      if (h1 && visible(h1)) {
        const runs = directTextRuns(h1);
        const x = runs.length ? runs[0].rect.left : h1.getBoundingClientRect().left;
        lefts.push({ el: h1, x, kind: "strip-h1" });
      }
      // Check strip right padding matches pane right padding when strip spans the pane
      const sr = stripEl.getBoundingClientRect();
      const pr = paneEl.getBoundingClientRect();
      if (Math.abs(sr.right - pr.right) < 2) {
        const children = [...stripEl.children].filter(visible);
        if (children.length > 1) {
          const last = children[children.length - 1];
          const lr = last.getBoundingClientRect();
          if (lr.left > sr.left + sr.width * 0.4) {
            const stripCs = getComputedStyle(stripEl);
            const paneCs = getComputedStyle(paneEl);
            const stripPr = parseFloat(stripCs.paddingRight) || 0;
            const panePr = parseFloat(paneCs.paddingRight) || 0;
            if (panePr > 0 && Math.abs(stripPr - panePr) >= 1) {
              add(
                "right-edge",
                sel(last),
                `[${label}] strip right padding ${R(stripPr)}px differs from pane right padding ${R(panePr)}px`,
                panePr - stripPr
              );
            }
          }
        }
      }
    }

    // Group headings
    for (const h2 of [...paneEl.querySelectorAll(".group > h2, .scroll > h2")].filter(visible)) {
      const runs = directTextRuns(h2);
      const x = runs.length ? runs[0].rect.left : h2.getBoundingClientRect().left;
      lefts.push({ el: h2, x, kind: "h2" });

      const span = h2.querySelector(":scope > span");
      if (span && visible(span)) {
        rights.push({ el: span, x: span.getBoundingClientRect().right, kind: "h2-count" });
      }
      const cs = getComputedStyle(h2);
      if (parseFloat(cs.borderBottomWidth) > 0) {
        const hr = h2.getBoundingClientRect();
        hairlines.push({ el: h2, x1: hr.left, x2: hr.right });
      }
    }

    // Standard rows (outside boxed .asks cards, and also check .asks card box & content)
    for (const ul of [...paneEl.querySelectorAll(".rows")].filter(visible)) {
      const isAsks = ul.classList.contains("asks");
      const isPick = ul.classList.contains("pick");
      if (isAsks) {
        // The card hangs outside its text by --key-hang (grid rule 2 checks its box); the rows inside
        // are held to the pane's left and right edges like any other rows, below.
        const askEnds = [...ul.querySelectorAll(":scope > li > .end")].filter(visible);
        if (askEnds.length >= 2) {
          const refR = askEnds[0].getBoundingClientRect().right;
          for (const e of askEnds.slice(1)) {
            const diff = e.getBoundingClientRect().right - refR;
            if (Math.abs(diff) > 0.5) add("right-edge", sel(e), `card row right edge ${R(e.getBoundingClientRect().right)} differs from ${R(refR)}`, diff);
          }
        }
      }
      for (const li of [...ul.querySelectorAll(":scope > li")].filter(visible)) {
        const textEl = li.querySelector(":scope > .text");
        const firstInput = li.querySelector(':scope > .text > input[type="checkbox"], :scope > input[type="checkbox"]');
        let lx;
        if (firstInput && visible(firstInput)) {
          lx = firstInput.getBoundingClientRect().left;
        } else if (textEl && visible(textEl)) {
          const runs = directTextRuns(textEl);
          lx = runs.length ? runs[0].rect.left : textEl.getBoundingClientRect().left;
        } else {
          lx = li.getBoundingClientRect().left;
        }
        lefts.push({ el: li, x: lx, kind: isPick ? "pick-row" : "row" });

        const end = li.querySelector(":scope > .end");
        if (end && visible(end)) {
          rights.push({ el: end, x: end.getBoundingClientRect().right, kind: "row-end" });
        }
        const cs = getComputedStyle(li);
        if (parseFloat(cs.borderBottomWidth) > 0) {
          const lr = li.getBoundingClientRect();
          hairlines.push({ el: li, x1: lr.left, x2: lr.right });
        }
      }
    }

    // Notes list items
    for (const a of [...paneEl.querySelectorAll(".notes > a")].filter(visible)) {
      const span = a.querySelector("span");
      const x = span ? span.getBoundingClientRect().left : a.getBoundingClientRect().left;
      lefts.push({ el: a, x, kind: "note-item" });
    }

    // Workflow words & today articles (first column of .today)
    for (const div of [...paneEl.querySelectorAll(".words > div:not(.in)")].filter(visible)) {
      lefts.push({ el: div, x: div.getBoundingClientRect().left, kind: "words" });
    }
    const today = paneEl.querySelector(".today");
    if (today && visible(today)) {
      const tr = today.getBoundingClientRect();
      lefts.push({ el: today, x: tr.left, kind: "today" });
      rights.push({ el: today, x: tr.right, kind: "today" });
    }

    // Evaluate left edges
    if (lefts.length >= 2) {
      // Reference is the h2 or first row
      const ref = lefts.find((l) => l.kind === "h2") || lefts[0];
      for (const l of lefts) {
        const diff = l.x - ref.x;
        if (Math.abs(diff) >= 1.0) {
          add(
            "pane-left-edge",
            sel(l.el),
            `[${label}] left edge ${R(l.x)}px (${l.kind}) differs from ${sel(ref.el)} ${R(ref.x)}px`,
            diff
          );
        }
      }
    }

    // Evaluate right edges
    if (rights.length >= 2) {
      const ref = rights.find((r) => r.kind === "h2-count" || r.kind === "row-end") || rights[0];
      for (const r of rights) {
        const diff = r.x - ref.x;
        if (Math.abs(diff) >= 1.0) {
          add(
            "right-edge",
            sel(r.el),
            `[${label}] right edge ${R(r.x)}px (${r.kind}) differs from ${sel(ref.el)} ${R(ref.x)}px`,
            diff
          );
        }
      }
    }

    // Evaluate hairlines
    if (hairlines.length >= 2) {
      const ref = hairlines[0];
      for (const h of hairlines.slice(1)) {
        if (Math.abs(h.x1 - ref.x1) >= 1.0) {
          add("hairline-bounds", sel(h.el), `[${label}] hairline start x=${R(h.x1)} differs from ${R(ref.x1)}`, h.x1 - ref.x1);
        }
        if (Math.abs(h.x2 - ref.x2) >= 1.0) {
          add("hairline-bounds", sel(h.el), `[${label}] hairline end x=${R(h.x2)} differs from ${R(ref.x2)}`, h.x2 - ref.x2);
        }
      }
    }
  }

  // Identify panes on mock pages & real UI
  const dash = document.querySelector(".dash");
  if (dash && visible(dash)) {
    const mainStrip = document.querySelector("#content > .strip");
    const col1 = dash.querySelector(":scope > div");
    const col2 = dash.querySelector(":scope > aside");
    if (col1 && visible(col1)) checkPaneEdges(col1, mainStrip, "dash-main");
    if (col2 && visible(col2)) checkPaneEdges(col2, null, "dash-aside");
  }
  const paneList = document.querySelector(".panes > .list");
  if (paneList && visible(paneList)) {
    checkPaneEdges(paneList, paneList.querySelector(":scope > .strip"), "pane-list");
  }
  const paneOne = document.querySelector(".panes > .one");
  if (paneOne && visible(paneOne)) {
    const flow = paneOne.querySelector(".flow");
    if (flow && visible(flow)) {
      checkPaneEdges(flow, paneOne.querySelector(":scope > .strip"), "pane-flow");
    }
  }
  // Real UI fallback sections
  for (const sec of [...document.querySelectorAll(".section")].filter(visible)) {
    if (!sec.querySelector(".dash, .panes")) {
      checkPaneEdges(sec, sec.querySelector(":scope > .strip, :scope > header"), sec.id || "section");
    }
  }

  // ---------------------------------------------------------------------------
  // 6. VERTICAL RHYTHM & 4 PX SPACING GRID
  // ---------------------------------------------------------------------------
  const groupContainers = new Set();
  for (const g of [...document.querySelectorAll(".group")].filter(visible)) {
    if (g.parentElement) groupContainers.add(g.parentElement);
  }
  for (const parent of groupContainers) {
    const groups = [...parent.querySelectorAll(":scope > .group")].filter(visible);
    const gaps = [];
    for (let i = 1; i < groups.length; i++) {
      const prev = groups[i - 1].getBoundingClientRect();
      const cur = groups[i].getBoundingClientRect();
      gaps.push({ el: groups[i], gap: cur.top - prev.bottom });
    }
    if (gaps.length >= 2) {
      const refGap = gaps[0].gap;
      for (const g of gaps.slice(1)) {
        if (Math.abs(g.gap - refGap) > 0.5) {
          add("vertical-rhythm", sel(g.el), `gap between groups ${R(g.gap)}px differs from ${R(refGap)}px`, g.gap - refGap);
        }
      }
    }
    for (const g of gaps) {
      const rem = Math.abs(Math.round(g.gap) % 4);
      if (rem !== 0) {
        add("spacing-grid", sel(g.el), `gap between groups is ${R(g.gap)}px (not a multiple of 4px)`, rem);
      }
    }
  }

  // Check padding/margin/gap on key structural containers against 4px grid
  const gridTargets = [
    ".page", ".flow", ".note", ".group > h2", ".today", ".today .answers",
    ".actions", ".asks", ".words .in", ".strip", ".panes > .list > .scroll",
    ".notes > a", ".list h2", ".rows.pick > li",
  ];
  for (const el of [...document.querySelectorAll(gridTargets.join(","))].filter(visible)) {
    const cs = getComputedStyle(el);
    const checks = [
      ["paddingTop", parseFloat(cs.paddingTop)],
      ["paddingBottom", parseFloat(cs.paddingBottom)],
      ["paddingLeft", parseFloat(cs.paddingLeft)],
      ["paddingRight", parseFloat(cs.paddingRight)],
      ["marginTop", parseFloat(cs.marginTop)],
      ["rowGap", parseFloat(cs.rowGap) || 0],
      ["columnGap", parseFloat(cs.columnGap) || 0],
    ];
    for (const [prop, val] of checks) {
      if (!val || Number.isNaN(val)) continue;
      // Margin-left/right auto or fractional flex values ignored; check non-zero integer-like px
      const rounded = Math.round(val * 10) / 10;
      if (Math.abs(rounded % 4) > 0.1) {
        add("spacing-grid", sel(el), `${prop} is ${rounded}px (off 4px grid)`, rounded % 4);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 7. NUMBERS IN TABULAR FIGURES
  // ---------------------------------------------------------------------------
  const numericContainers = [
    ".group > h2 > span",
    ".rows > li > .end",
    ".rows > li > .text > small",
    ".today .line > span",
    ".notes > a > .small",
    ".num",
    ".list .end",
  ];
  const digitRe = /\b\d+(?:[:.]\d+)?\b/;
  const seenNum = new Set();
  for (const el of [...document.querySelectorAll(numericContainers.join(","))].filter(visible)) {
    if (seenNum.has(el)) continue;
    seenNum.add(el);
    // Skip elements that only contain checkboxes/controls and no digits
    const text = el.textContent.trim();
    if (!digitRe.test(text)) continue;
    const cs = getComputedStyle(el);
    if (!cs.fontVariantNumeric.includes("tabular-nums")) {
      add("tabular-nums", sel(el), `numeric text "${text.slice(0, 30)}" missing tabular-nums (got "${cs.fontVariantNumeric}")`, null);
    }
  }

  // ---------------------------------------------------------------------------
  // 8. STATUS DOTS (::before) VERTICAL ALIGNMENT CHECK
  // ---------------------------------------------------------------------------
  for (const el of [...document.querySelectorAll(".strip .state.saved, .today article.urgent > small")].filter(visible)) {
    const before = getComputedStyle(el, "::before");
    if (before && before.content && before.content !== "none") {
      const va = before.verticalAlign;
      const disp = getComputedStyle(el).display;
      if (!disp.includes("flex") && va === "baseline") {
        add("row-control-align", sel(el) + "::before", `status dot uses baseline alignment instead of optical middle alignment`, null);
      }
    }
  }

  return { violations, pairs, coverage };
}

// Grid check (alignment rule 2), evaluated inside the page after keylines.js has been loaded:
// every left and right edge of text, widgets, hairlines and fills in a pane lies on one of that
// pane's keylines within 0.5 px. Text and widgets have their own width, so one edge is placed:
// a left edge on a start line, or a right edge on an end line, or the item follows (or leads) a
// neighbour on its line that is on a keyline, by a gap of 0, 4, 8, 12 or 16 px. Hairlines and
// fills are placed at both ends. Excluded, by rule and counted: text inside a button, badge, pill
// or key hint (centred in it by rule 1), centred text, and the rail's icons (centred on the
// rail's axis by the rail rule).
function runGridAudit(dotBoxes) {
  const TOL = 0.5;
  const R = (n) => Math.round(n * 100) / 100;
  const violations = [], excluded = {}, used = {};
  const count = (o, k) => { o[k] = (o[k] || 0) + 1; };
  if (typeof spriteKeylines !== "function") return { violations: [{ rule: "grid-keyline", selector: "(page)", detail: "keylines could not be worked out", offset: null }], excluded, used, items: 0, panes: [] };

  function sel(el) {
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 4) {
      let s = cur.tagName.toLowerCase();
      if (cur.id) { parts.unshift(s + "#" + cur.id); break; }
      const cls = [...cur.classList].slice(0, 2);
      if (cls.length) s += "." + cls.join(".");
      const parent = cur.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.tagName === cur.tagName);
        if (same.length > 1) s += `:nth-of-type(${same.indexOf(cur) + 1})`;
      }
      parts.unshift(s);
      cur = parent;
    }
    return parts.join(" > ");
  }
  const WIDGET = "button, input, select, textarea, .badge, .pill, kbd, svg, img, progress, meter, .goal";
  const clear = (c) => !c || c === "transparent" || /rgba\([^)]*,\s*0\)$/.test(c);

  const panes = spriteKeylines();
  const summary = [];
  for (const pane of panes) {
    for (const p of pane.problems) violations.push({ rule: "grid-keyline", selector: sel(pane.el), detail: `[${pane.kind} pane] ${p}`, offset: null });
    if (pane.kind === "rail") {
      const n = pane.el.querySelectorAll("a, button").length;
      if (n) excluded["rail icon: centred on the rail's axis (rail rule), not on a keyline"] = (excluded["rail icon: centred on the rail's axis (rail rule), not on a keyline"] || 0) + n;
      summary.push({ kind: pane.kind, lines: [{ name: "rail", x: R(pane.width) }] });
      continue;
    }
    summary.push({ kind: pane.kind, lines: pane.lines.filter((l) => !l.side.startsWith("edge")).map((l) => ({ name: l.name, x: R(l.x), side: l.side })) });
    const inPane = (el) => pane.el.contains(el) && !panes.some((q) => q !== pane && pane.el.contains(q.el) && q.el.contains(el));
    // Horizontal clip from scrolling or cut-off ancestors, so an ellipsis is measured where it ends.
    const clip = (el, box) => {
      let { left, right } = box;
      for (let a = el; a && a !== pane.el; a = a.parentElement) {
        if (getComputedStyle(a).overflowX !== "visible") { const r = a.getBoundingClientRect(); left = Math.max(left, r.left); right = Math.min(right, r.right); }
      }
      return { left, right };
    };
    const items = [];
    const push = (kind, el, box, name) => {
      const c = clip(el, box);
      if (c.right - c.left <= 0 || box.bottom - box.top <= 0) return;
      items.push({ kind, name: name || sel(el), left: c.left - pane.left, right: c.right - pane.left, top: box.top, bottom: box.bottom });
    };

    for (const el of pane.el.querySelectorAll("*")) {
      if (!inPane(el) || el.id === "keylines-overlay" || el.closest("#keylines-overlay")) continue;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (cs.display === "none" || cs.visibility === "hidden" || r.width <= 0 || r.height <= 0) continue;
      const inWidget = el.parentElement && el.parentElement.closest(WIDGET);
      if (el.matches(WIDGET)) { if (!inWidget) push("widget", el, r); continue; }
      if (inWidget) continue;
      // Hairlines (a top or bottom border, or an inset shadow line) and fills (a background of its own).
      const lined = parseFloat(cs.borderBottomWidth) > 0 || parseFloat(cs.borderTopWidth) > 0 || cs.boxShadow !== "none";
      if (lined || !clear(cs.backgroundColor)) push(lined ? "hairline" : "fill", el, r);
    }
    // Text: each line of each text node, by the box of its glyphs' advance.
    const walker = document.createTreeWalker(pane.el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const host = node.parentElement;
      if (!host || !inPane(host) || !node.textContent.trim() || host.closest("#keylines-overlay, script, style")) continue;
      const cs = getComputedStyle(host);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const txt = node.textContent, a = txt.search(/\S/), b = txt.trimEnd().length;
      const range = document.createRange();
      range.setStart(node, a); range.setEnd(node, b);
      const lines = [];
      for (const q of range.getClientRects()) {
        if (q.width <= 0) continue;
        const l = lines.find((l) => Math.abs(l.top - q.top) < 2);
        if (l) { l.left = Math.min(l.left, q.left); l.right = Math.max(l.right, q.right); } else lines.push({ left: q.left, right: q.right, top: q.top, bottom: q.bottom });
      }
      if (!lines.length) continue;
      const label = `${sel(host)} "${txt.trim().slice(0, 24)}"`;
      if (host.closest(WIDGET)) { count(excluded, "text inside a button, badge, pill or key hint: centred in its widget (rule 1)"); continue; }
      let centred = false;
      for (let e = host; e && e !== pane.el && !centred; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.textAlign === "center" || (s.display.includes("flex") && s.justifyContent === "center" && s.flexDirection.startsWith("row"))) centred = true;
        if (!s.display.startsWith("inline") && s.textAlign !== "center" && !s.display.includes("flex")) break;
      }
      if (centred) { count(excluded, "centred text (an empty state or a centred label): centred on its container"); continue; }
      for (const l of lines) push("text", host, l, label);
    }
    // Status dots drawn as ::before / ::after.
    for (const d of dotBoxes || []) {
      const host = window.__alignDots && window.__alignDots[d.i];
      if (host && inPane(host) && !host.closest(WIDGET)) push("widget", host, { left: d.x, right: d.x + d.w, top: d.y, bottom: d.y + d.h }, sel(host) + d.pseudo);
    }

    const near = (x, sides) => {
      let best = null;
      for (const l of pane.lines) if (sides.some((s) => l.side === s || (s === "edge" && l.side.startsWith("edge")))) { const off = x - l.x; if (!best || Math.abs(off) < Math.abs(best.off)) best = { name: l.name, off, x: l.x }; }
      return best;
    };
    const onGap = (g) => g > -TOL && g < 16 + TOL && Math.abs(g - Math.round(g / 4) * 4) <= TOL;
    for (const it of items) {
      if (it.kind === "text" || it.kind === "widget") {
        it.L = near(it.left, ["start"]); it.R = near(it.right, ["end"]);
        it.byLeft = !!it.L && Math.abs(it.L.off) <= TOL;
        it.byRight = !!it.R && Math.abs(it.R.off) <= TOL;
      } else {
        it.L = near(it.left, ["start", "hang-start", "edge"]); it.R = near(it.right, ["end", "hang-end", "edge"]);
      }
    }
    // Followers and leaders: placed by a gap from a neighbour on the same line that is itself placed.
    const free = items.filter((i) => i.kind === "text" || i.kind === "widget");
    const sameLine = (a, b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) >= 0.5 * Math.min(a.bottom - a.top, b.bottom - b.top);
    for (let changed = true; changed;) {
      changed = false;
      for (const it of free) {
        if (!it.byLeft) {
          const nb = free.filter((o) => o !== it && sameLine(o, it) && o.right <= it.left + TOL).sort((x, y) => y.right - x.right)[0];
          if (nb && nb.byLeft && onGap(it.left - nb.right)) { it.byLeft = true; it.follows = true; changed = true; }
        }
        if (!it.byRight) {
          const nb = free.filter((o) => o !== it && sameLine(o, it) && o.left >= it.right - TOL).sort((x, y) => x.left - y.left)[0];
          if (nb && nb.byRight && onGap(nb.left - it.right)) { it.byRight = true; it.leads = true; changed = true; }
        }
      }
    }
    const say = (edge, x, n) => (n ? `${edge} edge ${R(x)} is ${n.off >= 0 ? "+" : ""}${R(n.off)} from "${n.name}" (${R(n.x)})` : `${edge} edge ${R(x)}: the pane has no such keyline`);
    for (const it of items) {
      if (it.kind === "text" || it.kind === "widget") {
        if (it.byLeft || it.byRight) {
          if (it.byLeft && !it.follows) count(used, `${pane.kind}: ${it.L.name}`);
          else if (it.byRight && !it.leads) count(used, `${pane.kind}: ${it.R.name}`);
          else count(used, `${pane.kind}: (a gap after or before a neighbour on a keyline)`);
          continue;
        }
        const pick = !it.R || (it.L && Math.abs(it.L.off) <= Math.abs(it.R.off)) ? it.L : it.R;
        violations.push({ rule: "grid-keyline", selector: it.name, detail: `[${pane.kind} pane, ${it.kind}] on no keyline: ${say("left", it.left, it.L)}; ${say("right", it.right, it.R)}; nearest keyline "${pick ? pick.name : "none"}"`, offset: pick ? pick.off : null });
      } else {
        for (const [edge, x, n] of [["left", it.left, it.L], ["right", it.right, it.R]]) {
          if (n && Math.abs(n.off) <= TOL) count(used, `${pane.kind}: ${n.name}`);
          else violations.push({ rule: "grid-keyline", selector: it.name, detail: `[${pane.kind} pane, ${it.kind}] ${say(edge, x, n)}; nearest keyline "${n ? n.name : "none"}"`, offset: n ? n.off : null });
        }
      }
    }
    summary[summary.length - 1].items = items.length;
  }
  for (const v of violations) if (v.offset != null) v.offset = R(v.offset);
  return { violations, excluded, used, panes: summary };
}

// Elements that draw a status dot as ::before/::after (an empty, sized, filled pseudo-element).
function collectDotHosts() {
  const hosts = [];
  for (const el of document.querySelectorAll("body *")) {
    for (const pseudo of ["::before", "::after"]) {
      const cs = getComputedStyle(el, pseudo);
      if (!cs.content || cs.content === "none" || cs.content === "normal" || cs.content !== '""') continue;
      const w = parseFloat(cs.width), h = parseFloat(cs.height);
      if (!(w > 0 && h > 0 && w <= 16 && h <= 16)) continue;
      if (cs.backgroundColor === "rgba(0, 0, 0, 0)") continue;
      if (!hosts.includes(el)) hosts.push(el);
    }
  }
  window.__alignDots = hosts;
  return hosts.length;
}

// Real boxes of those pseudo-elements, read over CDP (the page cannot measure them itself).
async function measureDots(cdp, sessionId) {
  const boxes = [];
  const n = (await cdp.send("Runtime.evaluate", { expression: `(${collectDotHosts.toString()})()`, returnByValue: true }, sessionId)).result.value || 0;
  if (!n) return boxes;
  await cdp.send("DOM.enable", {}, sessionId);
  await cdp.send("DOM.getDocument", { depth: 0 }, sessionId);
  for (let i = 0; i < n; i++) {
    const { result } = await cdp.send("Runtime.evaluate", { expression: `window.__alignDots[${i}]` }, sessionId);
    const { node } = await cdp.send("DOM.describeNode", { objectId: result.objectId, depth: 1 }, sessionId);
    for (const ps of node.pseudoElements || []) {
      if (ps.pseudoType !== "before" && ps.pseudoType !== "after") continue;
      try {
        const { model } = await cdp.send("DOM.getBoxModel", { backendNodeId: ps.backendNodeId }, sessionId);
        const q = model.border;
        const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
        const x = Math.min(...xs), y = Math.min(...ys);
        boxes.push({ i, pseudo: "::" + ps.pseudoType, x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y });
      } catch {}
    }
  }
  return boxes;
}

// Minimal PNG reader (8-bit RGB/RGBA, as Chromium writes): returns luminance per pixel.
function readPng(buf) {
  let o = 8, W = 0, H = 0, ct = 0;
  const idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString("ascii", o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + len);
    if (type === "IHDR") { W = d.readUInt32BE(0); H = d.readUInt32BE(4); ct = d[9]; }
    if (type === "IDAT") idat.push(d);
    o += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3, st = W * bpp, raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(st * H);
  for (let y = 0; y < H; y++) {
    const f = raw[y * (st + 1)];
    for (let x = 0; x < st; x++) {
      const v = raw[y * (st + 1) + 1 + x];
      const a = x >= bpp ? px[y * st + x - bpp] : 0, b = y ? px[(y - 1) * st + x] : 0, c = x >= bpp && y ? px[(y - 1) * st + x - bpp] : 0;
      let p = 0;
      if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * st + x] = (v + p) & 255;
    }
  }
  return { W, H, lum: (x, y) => px[y * st + x * bpp] * 0.299 + px[y * st + x * bpp + 1] * 0.587 + px[y * st + x * bpp + 2] * 0.114 };
}

// Draws each probe in black on a white sheet, rasterised as on the page: the cap glyph with its
// baseline at the same fractional pixel, the text's own glyphs also at the same fractional x, and
// a field as a copy of itself holding the cap glyph. Returns where each was drawn; stops when full.
function drawProbes(probes, W, H) {
  const sheet = document.createElement("div");
  sheet.id = "__alignProbes";
  sheet.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#fff;color:#000;overflow:hidden;margin:0;padding:0";
  document.documentElement.appendChild(sheet);
  const ctx = document.createElement("canvas").getContext("2d");
  const ROW = 64, BASE = 44, out = [];
  let x = 6, row = 0;
  const slot = (w) => { if (x + w + 10 > W) { x = 6; row++; } const at = x; x += Math.ceil(w) + 14; return at; };
  const frac = (v) => v - Math.floor(v);
  const text = (p, str, fx) => {
    const s = document.createElement("span");
    s.textContent = str;
    s.style.cssText = `position:absolute;left:0;top:0;white-space:pre;font:${p.font};${p.extra || ""};color:#000;`;
    s.style.lineHeight = "normal";
    sheet.appendChild(s);
    ctx.font = p.font;
    const m = ctx.measureText("Hg");
    const ratio = m.fontBoundingBoxAscent / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
    const range = document.createRange();
    range.selectNodeContents(s);
    const r0 = range.getBoundingClientRect();
    const at = slot(r0.width);
    s.style.left = `${at + fx - r0.left}px`;
    s.style.top = `${row * ROW + BASE + frac(p.baseline) - (r0.top + r0.height * ratio)}px`; // same estimator as the page's runs, so any bias cancels
    const r1 = range.getBoundingClientRect();
    return { x0: r1.left - 4, x1: r1.right + 4, y0: row * ROW, y1: (row + 1) * ROW, dy: p.baseline - (r1.top + r1.height * ratio), dx: p.left - r1.left };
  };
  for (const p of probes) {
    const o = {};
    if (p.field != null) {
      const el = window.__alignFields[p.field], cs = getComputedStyle(el), r = el.getBoundingClientRect();
      const c = el.cloneNode(false);
      c.removeAttribute("id"); c.removeAttribute("placeholder");
      c.value = p.cap;
      const at = slot(60);
      c.style.cssText = `position:absolute;margin:0;left:${at}px;top:${row * ROW + 12 + frac(r.top)}px;box-sizing:border-box;width:60px;height:${r.height}px;` +
        `font:${p.font};line-height:${cs.lineHeight};padding:${cs.paddingTop} 4px ${cs.paddingBottom} 4px;border-style:solid;border-color:transparent;` +
        `border-width:${cs.borderTopWidth} 0 ${cs.borderBottomWidth} 0;background:#fff;color:#000;-webkit-text-fill-color:#000;box-shadow:none;outline:none;`;
      sheet.appendChild(c);
      const r1 = c.getBoundingClientRect();
      o.cap = { x0: r1.left, x1: r1.right, y0: row * ROW, y1: (row + 1) * ROW, dy: r.top - r1.top, dx: 0 };
    } else {
      o.cap = text(p, p.cap, 0);
      if (p.ink) o.ink = text(p, p.text, frac(p.left));
    }
    if ((row + 1) * ROW > H) break;
    out.push(o);
  }
  return out;
}

// Ink box of one drawn probe, from the screenshot's pixels, with anti-aliased edges read as coverage.
function inkBox(img, c) {
  const x0 = Math.max(0, Math.floor(c.x0)), x1 = Math.min(img.W - 1, Math.ceil(c.x1)), y0 = Math.max(0, c.y0), y1 = Math.min(img.H, c.y1) - 1;
  const rows = new Array(y1 - y0 + 1).fill(0), cols = new Array(x1 - x0 + 1).fill(0);
  let max = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const d = 255 - img.lum(x, y);
    if (d > rows[y - y0]) rows[y - y0] = d;
    if (d > cols[x - x0]) cols[x - x0] = d;
    if (d > max) max = d;
  }
  if (max < 60) return null;
  const edge = (a) => {
    const n = a.map((v) => v / max), first = n.findIndex((v) => v > 0.1), last = n.length - 1 - [...n].reverse().findIndex((v) => v > 0.1);
    return [first + (1 - n[first]), last + n[last]];
  };
  const [top, bottom] = edge(rows), [left, right] = edge(cols);
  return { top: y0 + top + c.dy, bottom: y0 + bottom + c.dy, left: x0 + left + c.dx, right: x0 + right + c.dx };
}

// Rendered boxes (page coordinates) for each probe: { cap, ink }.
async function renderedProbes(cdp, sessionId, probes, size) {
  const res = [];
  while (res.length < probes.length) {
    const batch = probes.slice(res.length, res.length + 60);
    const placed = (await cdp.send("Runtime.evaluate", { expression: `(${drawProbes.toString()})(${JSON.stringify(batch)}, ${size.w}, ${size.h})`, returnByValue: true }, sessionId)).result.value || [];
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, sessionId);
    await cdp.send("Runtime.evaluate", { expression: `document.getElementById("__alignProbes")?.remove()` }, sessionId);
    if (!placed.length) { res.push({}); continue; }
    const img = readPng(Buffer.from(data, "base64"));
    for (const pl of placed) res.push({ cap: pl.cap && inkBox(img, pl.cap), ink: pl.ink && inkBox(img, pl.ink) });
  }
  return res;
}

// Rule 1 verdicts: offsets from the rendered glyphs (text optical centre minus widget centre).
async function judgePairs(cdp, sessionId, pairs, violations, size, useMetrics) {
  const TOL = 0.5, R = (n) => Math.round(n * 100) / 100, probes = [];
  const reg = (pr) => { if (pr) { pr.i = probes.length; probes.push(pr); } };
  if (!useMetrics) for (const p of pairs) { reg(p.top); reg(p.bottom); reg(p.other); reg(p.field); (p.inks || []).forEach((k) => k.ink && reg(k)); }
  const got = probes.length ? await renderedProbes(cdp, sessionId, probes, size) : [];
  const cap = (pr) => (pr && pr.i != null && got[pr.i] && got[pr.i].cap) || null;
  const out = [];
  for (const p of pairs) {
    let dy = p.metric, dx = p.metricDx, how = "metrics", note = p.note, lost = false;
    if (!useMetrics) {
      how = "rendered";
      const t = cap(p.field || p.top), b = cap(p.field || p.bottom), o = p.other ? cap(p.other) : null;
      if (!t || !b || (p.other && !o)) lost = true;
      else dy = R((t.top + b.bottom) / 2 - (p.other ? (o.top + o.bottom) / 2 : p.widgetY));
      if (p.inks) {
        let L = p.iconL ?? Infinity, Rt = p.iconR ?? -Infinity, layout = false;
        for (const k of p.inks) {
          const ink = k.i != null && got[k.i] && got[k.i].ink;
          if (ink) { L = Math.min(L, ink.left); Rt = Math.max(Rt, ink.right); }
          else { layout = true; L = Math.min(L, k.left); Rt = Math.max(Rt, k.right); }
        }
        dx = R((L + Rt) / 2 - p.widgetX);
        if (layout) note += " (dx from layout boxes: wrapped text)";
      }
    }
    const q = { kind: p.kind, widget: p.widget, text: p.text, dy, dx, metric: p.metric, how, note };
    q.ok = !lost && (dy == null || Math.abs(dy) <= TOL) && (dx == null || Math.abs(dx) <= TOL);
    out.push(q);
    if (lost) violations.unshift({ rule: "text-widget-coverage", selector: p.widget, detail: `[${p.kind}] text "${p.text}" could not be measured from its rendered glyphs`, offset: null });
    else if (!q.ok) {
      const parts = [];
      if (dy != null && Math.abs(dy) > TOL) parts.push(`dy=${dy}px`);
      if (dx != null && Math.abs(dx) > TOL) parts.push(`dx=${dx}px`);
      violations.unshift({ rule: "text-widget-center", selector: p.widget, detail: `[${p.kind}] text "${p.text}" optical centre off widget centre (${parts.join(", ")}; limit ${TOL}px) ${note}`, offset: dy != null && Math.abs(dy) > TOL ? dy : dx });
    }
  }
  return out;
}


async function checkTarget(cdp, target, theme, size, opts) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });

  try {
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: size.w,
      height: size.h,
      deviceScaleFactor: opts.scale || 1,
      mobile: false,
    }, sessionId);
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: theme }],
    }, sessionId);

    if (opts.mockHost) {
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: BUILTIN_MOCK_HOST }, sessionId);
    }
    if (opts.initScript) {
      const src = fs.readFileSync(opts.initScript, "utf8");
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: src }, sessionId);
    }

    let url = target;
    if (!/^https?:|^file:/.test(url)) {
      const hashIdx = url.indexOf("#");
      const filePart = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
      const hashPart = hashIdx >= 0 ? url.slice(hashIdx) : "";
      url = pathToFileURL(path.resolve(filePart)).href + hashPart;
    }
    // Append theme hash for mock pages if no hash present
    if (!opts.mockHost && !opts.initScript && !url.includes("#")) {
      url += `#${theme}`;
    }

    const loaded = new Promise((resolve) => {
      cdp.on("Page.loadEventFired", (_, sid) => {
        if (sid === sessionId) resolve();
      });
    });

    await cdp.send("Page.navigate", { url }, sessionId);
    await loaded;

    // Set data-theme explicitly if page uses it, wait for fonts, and optionally switch section
    const settled = await cdp.send("Runtime.evaluate", {
      expression: `(async () => {
        if (document.documentElement.dataset.theme !== undefined || !window.__TAURI__) {
          document.documentElement.dataset.theme = ${JSON.stringify(theme)};
        }
        if (${JSON.stringify(opts.section)} && window.sprite && typeof window.sprite.go === 'function') {
          window.sprite.go(${JSON.stringify(opts.section)});
          await new Promise(r => setTimeout(r, 150));
        }
        if (window.__settled) await window.__settled; // a stand-in host brings its state into view itself
        await document.fonts.ready;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`,
      awaitPromise: true,
    }, sessionId);
    if (settled.exceptionDetails) throw new Error(`Page not ready: ${settled.exceptionDetails.exception?.description || settled.exceptionDetails.text}`);

    if (opts.screenshot) {
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, sessionId);
      fs.mkdirSync(path.dirname(path.resolve(opts.screenshot)), { recursive: true });
      fs.writeFileSync(opts.screenshot, Buffer.from(data, "base64"));
    }

    const dotBoxes = await measureDots(cdp, sessionId);
    const evalRes = await cdp.send("Runtime.evaluate", {
      expression: `(${runBrowserAudit.toString()})(${JSON.stringify(dotBoxes)})`,
      returnByValue: true,
    }, sessionId);

    if (evalRes.exceptionDetails) {
      throw new Error(`Audit error: ${evalRes.exceptionDetails.text || JSON.stringify(evalRes.exceptionDetails)}`);
    }
    const found = evalRes.result.value || { violations: [], pairs: [] };
    for (const c of found.coverage || []) if (c.lost) found.violations.unshift({ rule: "text-widget-coverage", selector: c.widget, detail: `[${c.kind}] shares a row with text but is on none of its lines (${c.why}): not paired`, offset: null });
    if (opts.expectPairs != null && found.pairs.length !== opts.expectPairs) found.violations.unshift({ rule: "text-widget-coverage", selector: "(page)", detail: `${found.pairs.length} text-and-widget pairs found, ${opts.expectPairs} expected`, offset: found.pairs.length - opts.expectPairs });
    found.pairs = await judgePairs(cdp, sessionId, found.pairs, found.violations, size, opts.metricsOnly);

    // Rule 2, the horizontal grid: keylines come from the page's own --key-* variables.
    await cdp.send("Runtime.evaluate", { expression: `if (typeof spriteKeylines !== "function") { ${KEYLINES_SRC} }` }, sessionId);
    const gridRes = await cdp.send("Runtime.evaluate", {
      expression: `(${runGridAudit.toString()})(${JSON.stringify(dotBoxes)})`,
      returnByValue: true,
    }, sessionId);
    if (gridRes.exceptionDetails) {
      throw new Error(`Grid audit error: ${gridRes.exceptionDetails.exception?.description || gridRes.exceptionDetails.text}`);
    }
    found.grid = gridRes.result.value;
    found.violations.push(...found.grid.violations);

    // Rule 3, the space hierarchy: real gaps between rendered boxes, each named by its relationship.
    const spaceRes = await cdp.send("Runtime.evaluate", {
      expression: `(() => { if (typeof spriteSpacing !== "function") { ${SPACING_SRC} } return spriteSpacing(); })()`,
      returnByValue: true,
    }, sessionId);
    if (spaceRes.exceptionDetails) {
      throw new Error(`Space audit error: ${spaceRes.exceptionDetails.exception?.description || spaceRes.exceptionDetails.text}`);
    }
    found.space = spaceRes.result.value;
    // Pages that have none of the measured relationships (and declare no levels) are not judged.
    if (!found.space.gaps.length && !found.space.declared) found.space.violations = [];
    // The real app is held to rule 3 from the day its stylesheet declares the levels (--s-*); until
    // then its findings are printed but do not fail the run.
    found.space.pending = !!opts.mockHost && !found.space.declared && found.space.violations.length > 0;
    if (!found.space.pending) found.violations.push(...found.space.violations);
    return found;
  } finally {
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const browser = await launchChrome(opts.chrome);
  const results = [];
  let totalViolations = 0;

  try {
    for (const target of opts.targets) {
      for (const theme of opts.themes) {
        for (const size of opts.sizes) {
          const { violations, pairs, coverage = [], grid, space } = await checkTarget(browser.cdp, target, theme, size, opts);
          totalViolations += violations.length;
          results.push({ target, theme, size: `${size.w}x${size.h}`, violations, pairs, coverage, grid, space });
        }
      }
    }
  } finally {
    await browser.close();
  }

  const RULE1 = "text-widget-center";
  const fmt = (n) => (n == null ? "    -" : `${n >= 0 ? "+" : ""}${n.toFixed(2)}`.padStart(5));
  let pairCount = 0, pairBad = 0, worst = 0;
  for (const r of results) {
    for (const p of r.pairs) {
      pairCount++;
      if (!p.ok) pairBad++;
      worst = Math.max(worst, Math.abs(p.dy || 0), Math.abs(p.dx || 0));
    }
  }

  if (opts.json) {
    console.log(JSON.stringify({ totalViolations, textWidget: { pairs: pairCount, off: pairBad, worst }, results }, null, 2));
  } else {
    // Rule 1 is reported first and on its own.
    console.log("RULE 1: text-to-widget centring (text optical centre minus widget centre, px; limit 0.5; dy from rendered glyphs)");
    for (const r of results) {
      const bad = r.pairs.filter((p) => !p.ok);
      const max = r.pairs.reduce((m, p) => Math.max(m, Math.abs(p.dy || 0), Math.abs(p.dx || 0)), 0);
      console.log(`${bad.length ? `FAIL (${bad.length})` : "PASS"}  ${r.target}  [${r.theme}, ${r.size}]  ${r.pairs.length} pairs, worst ${max.toFixed(2)}px`);
      const kinds = {};
      for (const p of r.pairs) kinds[p.kind] = (kinds[p.kind] || 0) + 1;
      const alone = {};
      for (const c of r.coverage.filter((c) => !c.paired)) { const k = `${c.kind}: ${c.why}`; alone[k] = (alone[k] || 0) + 1; }
      const paired = {};
      for (const c of r.coverage.filter((c) => c.paired)) { const k = `${c.kind} -> ${c.target}`; paired[k] = (paired[k] || 0) + 1; }
      const list = (o) => Object.entries(o).map(([k, n]) => `${n} ${k}`).join(", ") || "none";
      console.log(`  pairs: ${list(kinds)}`);
      console.log(`  widgets: ${r.coverage.length} found; paired with text: ${list(paired)}; alone: ${list(alone)}`);
      for (const p of opts.pairs ? r.pairs : bad) {
        console.log(`  ${p.ok ? "ok " : "OFF"} dy ${fmt(p.dy)} dx ${fmt(p.dx)} (metrics ${fmt(p.metric)})  ${p.kind.padEnd(6)} ${p.widget}  "${p.text}" ${p.note}`);
      }
    }
    console.log(`Rule 1 total: ${pairBad} of ${pairCount} pairs off, worst ${worst.toFixed(2)}px.\n`);
    // Rule 2 next, also on its own.
    const GRID = "grid-keyline";
    let gridBad = 0;
    console.log("RULE 2: horizontal grid (every left and right edge of text, widgets, hairlines and fills on a keyline of its pane; limit 0.5px; keylines from the page's --key-* variables)");
    for (const r of results) {
      const bad = r.violations.filter((v) => v.rule === GRID);
      gridBad += bad.length;
      const g = r.grid || { panes: [], excluded: {}, used: {} };
      const n = g.panes.reduce((s, p) => s + (p.items || 0), 0);
      console.log(`${bad.length ? `FAIL (${bad.length})` : "PASS"}  ${r.target}  [${r.theme}, ${r.size}]  ${n} items measured`);
      for (const p of g.panes) console.log(`  ${p.kind} pane keylines: ${p.lines.filter((l) => !/text$/.test(l.name) || /^(inset|list-inset) \+ text$/.test(l.name)).map((l) => `${l.name} ${l.x}`).join(", ")}`);
      const ex = Object.entries(g.excluded);
      console.log(`  excluded: ${ex.length ? ex.map(([k, c]) => `${c} ${k}`).join("; ") : "none"}`);
      if (opts.pairs) console.log(`  on: ${Object.entries(g.used).map(([k, c]) => `${c} ${k}`).join(", ")}`);
      for (const v of bad) console.log(`  OFF ${v.offset == null ? "" : `${v.offset >= 0 ? "+" : ""}${v.offset}px `}${v.selector}: ${v.detail}`);
    }
    console.log(`Rule 2 total: ${gridBad} edge${gridBad === 1 ? "" : "s"} off a keyline.\n`);
    // Rule 3, on its own too.
    const SPACE = "space-hierarchy";
    let spaceBad = 0;
    console.log("RULE 3: space hierarchy (gaps between rendered boxes, named by relationship; each level >= 1.5 x the one below and >= 4px from it; above a heading >= 2 x below it; related closer than unrelated; one relationship, one level; limit 0.5px)");
    for (const r of results) {
      const bad = r.violations.filter((v) => v.rule === SPACE);
      spaceBad += bad.length;
      const sp = r.space || { levels: {}, gaps: [] };
      console.log(`${bad.length ? `FAIL (${bad.length})` : sp.pending ? `NOT YET HELD (${sp.violations.length} against the hierarchy; the app declares no --s-* levels)` : "PASS"}  ${r.target}  [${r.theme}, ${r.size}]  ${sp.gaps.length} gaps measured; levels${sp.declared ? "" : " (not declared: read off the page)"}: ${Object.entries(sp.levels).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`);
      if (sp.inView) console.log(`  in view: ${sp.inView.rows} rows, ${sp.inView.tiles} tiles, ${sp.inView.list} list rows, ${sp.inView.noteLines} lines of the note; ${sp.inView.lines} drawn lines`);
      const rels = {};
      for (const g of sp.gaps) { const k = `${g.level}: ${g.rel}`; (rels[k] = rels[k] || {})[g.px] = ((rels[k] || {})[g.px] || 0) + 1; }
      for (const [k, v] of Object.entries(rels)) console.log(`  ${k}: ${Object.entries(v).map(([px, n]) => `${n} x ${px}px`).join(", ")}`);
      for (const v of bad) console.log(`  OFF ${v.offset == null ? "" : `${v.offset >= 0 ? "+" : ""}${Math.round(v.offset * 100) / 100}px `}${v.selector}: ${v.detail}`);
    }
    console.log(`Rule 3 total: ${spaceBad} space${spaceBad === 1 ? "" : "s"} against the hierarchy.\n`);
    console.log("OTHER RULES");
    for (const r of results) {
      const rest = r.violations.filter((v) => v.rule !== RULE1 && v.rule !== GRID && v.rule !== SPACE);
      const status = rest.length === 0 ? "PASS" : `FAIL (${rest.length})`;
      console.log(`${status}  ${r.target}  [${r.theme}, ${r.size}]`);
      for (const v of rest) {
        const off = v.offset == null ? "" : ` (${v.offset >= 0 ? "+" : ""}${v.offset}px)`;
        console.log(`  - [${v.rule}] ${v.selector}: ${v.detail}${off}`);
      }
    }
    console.log(`\nTotal: ${totalViolations} violation${totalViolations === 1 ? "" : "s"} across ${results.length} check${results.length === 1 ? "" : "s"}.`);
  }

  process.exit(totalViolations > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(2);
});
