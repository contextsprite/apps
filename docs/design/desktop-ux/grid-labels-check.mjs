#!/usr/bin/env node
// Grid overlay label check for the Sprite desktop mock pages.
// Measures every overlay name in headless Chromium (zero npm dependencies, the same CDP
// approach as align-check.mjs): each name inside the window, off every other name, off the
// page's own text, widget and icon boxes, and painted above every line on an opaque background
// (so no keyline can strike through a name). Refreshes the grid captures in after/shots/
// (the full capture plus two label-strip crops at 2x, split where no name is cut) and then checks index.html's
// "Grid guide" section at 850x390 and 1280x800: every visible capture shows its names at
// at least LEGIBLE_MIN px on screen and every link in the section resolves to a file.
//
// Usage: node docs/design/desktop-ux/grid-labels-check.mjs [--chrome <path>]

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const KEYLINES_SRC = fs.readFileSync(path.join(HERE, "after/keylines.js"), "utf8");
// Read the placement inputs from keylines.js itself so this check cannot drift from it.
const WIDGETS = (KEYLINES_SRC.match(/const WIDGETS = "([^"]+)"/) || [])[1] || "button, input, select, textarea";
// Rail links and icons are required here whatever keylines.js lists, so dropping them there fails this check.
const ICONS = "#sidebar a, svg, img";
const LABEL_PX = Number((KEYLINES_SRC.match(/const LABEL_FONT = "(\d+)px/) || [])[1] || 11);
const LEGIBLE_MIN = 9; // smallest on-screen size of an overlay name that counts as legible
const PAGES = ["dashboard", "notes", "workflows"];
const SIZES = [
  { w: 1280, h: 800 },
  { w: 900, h: 600 },
];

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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "grid-labels-check-"));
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

// Runs inside the page. Measures the drawn overlay and the page content it must stay off.
function measureOverlay(widgetsSel, iconsSel) {
  const ov = document.getElementById("keylines-overlay");
  if (!ov) return { error: "overlay not drawn" };
  const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  const labels = [...ov.querySelectorAll(".kl-label")].map((el) => {
    const cs = getComputedStyle(el);
    return { name: el.textContent, ...box(el.getBoundingClientRect()), opacity: cs.opacity, bg: cs.backgroundColor };
  });
  const lines = [...ov.querySelectorAll(".kl-line")].map((el) => box(el.getBoundingClientRect()));
  const order = [...ov.querySelectorAll(".kl-line, .kl-label")].map((el) => el.className);
  const obstacles = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const host = node.parentElement;
    if (!host || host.closest("script, style, #keylines-overlay") || !node.textContent.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const q of range.getClientRects()) {
      if (q.width > 0 && q.height > 0) obstacles.push({ kind: "text", text: node.textContent.trim().slice(0, 24), ...box(q) });
    }
  }
  for (const el of document.querySelectorAll(widgetsSel)) {
    if (el.closest("#keylines-overlay") || el.matches(iconsSel)) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden") {
      obstacles.push({ kind: "widget", text: (el.textContent || el.tagName).trim().slice(0, 24), ...box(r) });
    }
  }
  for (const el of document.querySelectorAll(iconsSel)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden") {
      obstacles.push({ kind: "icon", text: el.closest("[aria-label]")?.getAttribute("aria-label") || el.tagName, ...box(r) });
    }
  }
  return { labels, lines, order, obstacles, innerWidth: window.innerWidth, innerHeight: window.innerHeight };
}

// Runs inside index.html. Reads the Grid guide section as rendered at this viewport.
function measureIndex() {
  const h2 = [...document.querySelectorAll("h2")].find((h) => h.textContent.trim() === "Grid guide");
  if (!h2) return { error: "no Grid guide section" };
  const section = h2.closest("section");
  const imgs = [...section.querySelectorAll("img")].map((img) => {
    const r = img.getBoundingClientRect();
    return {
      src: img.getAttribute("src"),
      natural: img.naturalWidth,
      shown: r.width,
      visible: getComputedStyle(img).display !== "none" && r.width > 0 && r.height > 0,
    };
  });
  const links = [...section.querySelectorAll("a[href]")].map((a) => a.getAttribute("href"));
  return { imgs, links };
}

const overlaps = (a, b) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

// Where to cut a capture's name strip in two: the whole pixel nearest the middle that touches no
// name (2 px clear of each). With no such gap in the middle third, the halves overlap instead, so
// each name crossing the middle is whole in both. Returns [[name, x, width], ...].
function splitStrip(labels, w) {
  const mid = w / 2;
  const clear = (x) => labels.every((l) => x <= l.left - 2 || x >= l.right + 2);
  for (let d = 0; d <= w / 6; d++) {
    for (const x of [mid - d, mid + d]) if (clear(x)) return [["left", 0, x], ["right", x, w - x]];
  }
  const crossing = labels.filter((l) => l.left - 2 < mid && l.right + 2 > mid);
  const from = Math.floor(Math.min(...crossing.map((l) => l.left)) - 2);
  const to = Math.ceil(Math.max(...crossing.map((l) => l.right)) + 2);
  return [["left", 0, to], ["right", from, w - from]];
}

async function openTarget(cdp, url, size, theme) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: size.w, height: size.h, deviceScaleFactor: 1, mobile: false }, sessionId);
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] }, sessionId);
  const loaded = new Promise((resolve) => cdp.on("Page.loadEventFired", (_, sid) => { if (sid === sessionId) resolve(); }));
  await cdp.send("Page.navigate", { url }, sessionId);
  await loaded;
  return { targetId, sessionId };
}

async function main() {
  const args = process.argv.slice(2);
  const chromeBin = args.includes("--chrome") ? args[args.indexOf("--chrome") + 1] : process.env.CHROME || "chromium";
  const browser = await launchChrome(chromeBin);
  const cdp = browser.cdp;
  const failures = [];
  const shotsDir = path.join(HERE, "after", "shots");
  const note = (s) => console.log(s);

  try {
    // Part 1: measure the overlay on each mock page and refresh the captures.
    for (const page of PAGES) {
      for (const size of SIZES) {
        const tag = `${page}-light-${size.w}`;
        const url = pathToFileURL(path.join(HERE, "after", `${page}.html`)).href + "#light-grid";
        const { targetId, sessionId } = await openTarget(cdp, url, size, "light");
        try {
          const ready = await cdp.send("Runtime.evaluate", {
            expression: `(async () => { await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); await new Promise((r) => setTimeout(r, 60)); return !!document.getElementById("keylines-overlay"); })()`,
            awaitPromise: true,
            returnByValue: true,
          }, sessionId);
          if (!ready.result.value) { failures.push(`${tag}: overlay not drawn`); continue; }
          const res = await cdp.send("Runtime.evaluate", {
            expression: `(${measureOverlay.toString()})(${JSON.stringify(WIDGETS)}, ${JSON.stringify(ICONS)})`,
            returnByValue: true,
          }, sessionId);
          const d = res.result.value;
          if (d.error) { failures.push(`${tag}: ${d.error}`); continue; }

          let clipped = 0, nameOverlaps = 0, covered = 0, lineCross = 0;
          for (const l of d.labels) {
            if (l.left < -0.5 || l.right > d.innerWidth + 0.5 || l.top < -0.5 || l.bottom > d.innerHeight + 0.5) {
              clipped++; failures.push(`${tag}: name "${l.name}" clipped by the window (${l.left.toFixed(1)}..${l.right.toFixed(1)} of ${d.innerWidth})`);
            }
            if (l.opacity !== "1") failures.push(`${tag}: name "${l.name}" is not opaque (opacity ${l.opacity})`);
            const alpha = (l.bg.match(/rgba\([^)]+,\s*([\d.]+)\s*\)/) || [])[1];
            if (l.bg === "transparent" || (alpha != null && Number(alpha) < 1)) failures.push(`${tag}: name "${l.name}" background is not opaque (${l.bg})`);
            for (const o of d.labels) if (o !== l && overlaps(l, o)) { nameOverlaps++; failures.push(`${tag}: name "${l.name}" overlaps name "${o.name}"`); }
            for (const o of d.obstacles) if (overlaps(l, o)) { covered++; failures.push(`${tag}: name "${l.name}" covers ${o.kind} "${o.text}"`); }
            for (const ln of d.lines) if (overlaps(l, ln)) lineCross++;
          }
          const lastLine = d.order.lastIndexOf("kl-line");
          const firstLabel = d.order.indexOf("kl-label");
          if (!(lastLine >= 0 && firstLabel > lastLine)) failures.push(`${tag}: a line paints above a name (order ${d.order.join(",")})`);

          // Full capture, then the label strip in two parts at 2x so the names stay legible
          // when index.html shows them narrower than the capture.
          const shot = await cdp.send("Page.captureScreenshot", { format: "png" }, sessionId);
          fs.writeFileSync(path.join(shotsDir, `grid-${tag}.png`), Buffer.from(shot.data, "base64"));
          const band = Math.min(size.h, Math.ceil(Math.max(0, ...d.labels.map((l) => l.bottom)) + 8));
          const halves = splitStrip(d.labels, size.w);
          // Judged on the crops actually captured: every name whole in at least one of them.
          let cut = 0;
          for (const l of d.labels) {
            if (!halves.some(([, x, w]) => l.left >= x && l.right <= x + w && l.top >= 0 && l.bottom <= band)) {
              cut++; failures.push(`${tag}: name "${l.name}" (${l.left.toFixed(1)}..${l.right.toFixed(1)}) is not whole in either name strip`);
            }
          }
          for (const [half, x, width] of halves) {
            const clip = await cdp.send("Page.captureScreenshot", {
              format: "png",
              clip: { x, y: 0, width, height: band, scale: 2 },
            }, sessionId);
            fs.writeFileSync(path.join(shotsDir, `grid-${tag}-labels-${half}.png`), Buffer.from(clip.data, "base64"));
          }
          note(`${tag}: ${d.labels.length} names, ${d.lines.length} lines; clipped ${clipped}, name-overlaps ${nameOverlaps}, over text/widgets/icons ${covered}, line/name geometric crossings ${lineCross} (hidden: names paint above lines, opaque); label strip ${band}px tall, captured at 2x as ${halves.map(([, x, w]) => `${x}..${x + w}`).join(" and ")}, names cut by the split ${cut}`);
        } finally {
          await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
        }
      }
    }

    // Part 2: index.html's Grid guide section as rendered, at the brief's 850x390 and at 1280x800.
    for (const vp of [{ w: 850, h: 390 }, { w: 1280, h: 800 }]) {
      const url = pathToFileURL(path.join(HERE, "index.html")).href;
      const { targetId, sessionId } = await openTarget(cdp, url, vp, "light");
      try {
        const res = await cdp.send("Runtime.evaluate", { expression: `(${measureIndex.toString()})()`, returnByValue: true }, sessionId);
        const d = res.result.value;
        if (d.error) { failures.push(`index.html ${vp.w}x${vp.h}: ${d.error}`); continue; }
        let worst = Infinity, visibleGrid = 0;
        for (const img of d.imgs) {
          const file = path.join(HERE, img.src.split("#")[0]);
          if (!fs.existsSync(file)) failures.push(`index.html ${vp.w}x${vp.h}: image does not exist: ${img.src}`);
          if (!/grid-/.test(img.src)) continue;
          if (!img.visible) continue;
          visibleGrid++;
          const captureScale = img.src.includes("-labels-") ? 2 : 1;
          const eff = (LABEL_PX * captureScale * img.shown) / img.natural;
          worst = Math.min(worst, eff);
          if (eff < LEGIBLE_MIN) failures.push(`index.html ${vp.w}x${vp.h}: ${img.src} shows names at ${eff.toFixed(1)}px, under ${LEGIBLE_MIN}px`);
        }
        // Every name of every capture must appear in a visible, legible image. Part 1 checked that
        // each name is whole in one of the two strips, so here both strips must be shown.
        for (const page of PAGES) for (const size of SIZES) {
          for (const half of ["left", "right"]) {
            const src = `after/shots/grid-${page}-light-${size.w}-labels-${half}.png`;
            const img = d.imgs.find((i) => i.src === src);
            if (!img) failures.push(`index.html ${vp.w}x${vp.h}: no image for ${src}`);
            else if (!img.visible) failures.push(`index.html ${vp.w}x${vp.h}: ${src} is not visible`);
          }
        }
        let links = 0;
        for (const href of d.links) {
          const file = href.split("#")[0];
          if (!file || /^(https?:|mailto:)/.test(file)) continue;
          links++;
          if (!fs.existsSync(path.join(HERE, file))) failures.push(`index.html ${vp.w}x${vp.h}: broken link: ${href}`);
        }
        note(`index.html Grid guide at ${vp.w}x${vp.h}: ${visibleGrid} grid captures visible, smallest name on screen ${worst === Infinity ? "n/a" : worst.toFixed(1) + "px"} (limit ${LEGIBLE_MIN}px), ${links} links checked`);
      } finally {
        await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
      }
    }
  } finally {
    await browser.close();
  }

  if (failures.length) {
    console.log(`\nFAIL (${failures.length})`);
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
  console.log(`\nPASS: every overlay name inside the window, off other names and off the page's text, widgets and icons, whole in a name strip, painted above every line on an opaque background; captures refreshed; index.html's Grid guide legible at 850x390 and 1280x800 with no broken link.`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(2);
});
