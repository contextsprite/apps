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
//   --init-script <path>          JS file injected before page load (e.g. host stand-in)
//   --mock-host                   Inject built-in invented-content Tauri host stand-in
//   --section <name>              Switch to section (for desktop/ui/index.html)
//   --screenshot <path>           Save PNG screenshot (only with 1 target/theme/size)
//   --json                        Output machine-readable JSON
//   --chrome <path>               Browser binary (default: chromium / google-chrome)
//   --help                        Show help

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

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
  --init-script <path>        JS file injected before page load (e.g. host stand-in)
  --mock-host                 Inject built-in invented-content host stand-in for desktop/ui/index.html
  --section <name>            Switch to a section after load (e.g. dashboard, notes, workflows)
  --screenshot <path>         Save PNG screenshot (single target/theme/size)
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
    } else if (a === "--init-script") {
      opts.initScript = argv[++i];
    } else if (a === "--mock-host") {
      opts.mockHost = true;
    } else if (a === "--section") {
      opts.section = argv[++i];
    } else if (a === "--screenshot") {
      opts.screenshot = argv[++i];
    } else if (a === "--json") {
      opts.json = true;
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
function runBrowserAudit() {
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
        });
      }
    }
    return runs;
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
  // 2. TITLE STRIPS: 36 px height, vertical centering, baseline across panes
  // ---------------------------------------------------------------------------
  const strips = [...document.querySelectorAll(".strip")].filter(visible);
  const stripBaselines = [];
  for (const strip of strips) {
    const sr = strip.getBoundingClientRect();
    const stripCenterY = (sr.top + sr.bottom) / 2;
    if (Math.abs(sr.height - 36) > 0.5) {
      add("strip-height", sel(strip), `strip height is ${R(sr.height)}px, expected 36px`, sr.height - 36);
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
    if (el.tagName === "BUTTON" && !el.closest("#sidebar") && Math.abs(r.height - 26) > 0.5) {
      add("control-height", sel(el), `button height is ${R(r.height)}px, expected 26px`, r.height - 26);
    }
    const runs = allTextRuns(el);
    if (runs.length === 1) {
      const tr = runs[0];
      const boxCx = (r.left + r.right) / 2;
      const boxCy = (r.top + r.bottom) / 2;
      const textCx = (tr.rect.left + tr.rect.right) / 2;
      const dy = tr.capCenter - boxCy;
      const dx = textCx - boxCx;
      if (Math.abs(dy) > 1.25) {
        add("badge-center", sel(el), `text "${tr.text}" optical center Y ${R(tr.capCenter)} off box center ${R(boxCy)}`, dy);
      }
      if (Math.abs(dx) > 1.0) {
        add("badge-center", sel(el), `text "${tr.text}" center X ${R(textCx)} off box center ${R(boxCx)}`, dx);
      }
    }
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
        const ur = ul.getBoundingClientRect();
        lefts.push({ el: ul, x: ur.left, kind: "card-box" });
        rights.push({ el: ul, x: ur.right, kind: "card-box" });
        // Check internal alignment of rows inside .asks
        const askEnds = [...ul.querySelectorAll(":scope > li > .end")].filter(visible);
        if (askEnds.length >= 2) {
          const refR = askEnds[0].getBoundingClientRect().right;
          for (const e of askEnds.slice(1)) {
            const diff = e.getBoundingClientRect().right - refR;
            if (Math.abs(diff) > 0.5) add("right-edge", sel(e), `card row right edge ${R(e.getBoundingClientRect().right)} differs from ${R(refR)}`, diff);
          }
        }
        continue;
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

  return violations;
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
      deviceScaleFactor: 1,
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
      url = pathToFileURL(path.resolve(target)).href;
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
    await cdp.send("Runtime.evaluate", {
      expression: `(async () => {
        if (document.documentElement.dataset.theme !== undefined || !window.__TAURI__) {
          document.documentElement.dataset.theme = ${JSON.stringify(theme)};
        }
        if (${JSON.stringify(opts.section)} && window.sprite && typeof window.sprite.go === 'function') {
          window.sprite.go(${JSON.stringify(opts.section)});
          await new Promise(r => setTimeout(r, 150));
        }
        await document.fonts.ready;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`,
      awaitPromise: true,
    }, sessionId);

    if (opts.screenshot) {
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, sessionId);
      fs.mkdirSync(path.dirname(path.resolve(opts.screenshot)), { recursive: true });
      fs.writeFileSync(opts.screenshot, Buffer.from(data, "base64"));
    }

    const evalRes = await cdp.send("Runtime.evaluate", {
      expression: `(${runBrowserAudit.toString()})()`,
      returnByValue: true,
    }, sessionId);

    if (evalRes.exceptionDetails) {
      throw new Error(`Audit error: ${evalRes.exceptionDetails.text || JSON.stringify(evalRes.exceptionDetails)}`);
    }
    return evalRes.result.value || [];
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
          const violations = await checkTarget(browser.cdp, target, theme, size, opts);
          totalViolations += violations.length;
          results.push({ target, theme, size: `${size.w}x${size.h}`, violations });
        }
      }
    }
  } finally {
    await browser.close();
  }

  if (opts.json) {
    console.log(JSON.stringify({ totalViolations, results }, null, 2));
  } else {
    for (const r of results) {
      const status = r.violations.length === 0 ? "PASS" : `FAIL (${r.violations.length})`;
      console.log(`${status}  ${r.target}  [${r.theme}, ${r.size}]`);
      for (const v of r.violations) {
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
