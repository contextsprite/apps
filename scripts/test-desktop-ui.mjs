#!/usr/bin/env node
// Page tests for desktop/ui/index.html: interface scale steps and keys,
// Dashboard page row click + Enter opening, other Dashboard rows' affordances,
// and the rail's Sprite mark icon. Uses headless Chromium over CDP with zero
// npm dependencies.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const UI = path.join(ROOT, "desktop/ui");
// The addresses the app has on Windows: Chromium knows no custom schemes.
// Nothing listens there; serve() answers for both.
const APP = "http://tauri.localhost";
const PAGE = "http://sprite-page.localhost";
// The policies the app itself uses, read from where they are set.
const APP_CSP = JSON.parse(fs.readFileSync(path.join(ROOT, "desktop/tauri.conf.json"), "utf8")).app.security.csp;
const PAGE_CSP = fs.readFileSync(path.join(ROOT, "desktop/src/dashboard.rs"), "utf8").match(/const PAGE_POLICY: &str = "([^"]+)";/)[1];
const CHROME = process.env.CHROME || "chromium";

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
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
      } else if (msg.method) this.handlers.get(msg.method)?.(msg.params, msg.sessionId);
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
  close() { this.ws.close(); }
}

async function launchChrome() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-ui-test-"));
  const proc = spawn(CHROME, [
    "--headless=new",
    "--disable-gpu",
    // Frames stay in the page's process, so one session sees them all.
    "--disable-site-isolation-trials",
    "--disable-features=IsolateSandboxedIframes,IsolateOrigins,site-per-process",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--force-device-scale-factor=1",
    `--user-data-dir=${userDataDir}`,
    "--remote-debugging-port=0",
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`Chromium startup timed out:\n${stderr}`)), 12000);
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on("exit", (code) => { clearTimeout(timer); reject(new Error(`Chromium exited (${code}):\n${stderr}`)); });
  });

  const cdp = new CDP(wsUrl);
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

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };

// The app's files under the app's policy, and drawn pages under theirs.
// Anything else is refused and noted.
async function serve(cdp, sid, refused) {
  cdp.handlers.set("Fetch.requestPaused", async ({ requestId, request }, from) => {
    const answer = (status, type, csp, body) => cdp.send("Fetch.fulfillRequest", {
      requestId, responseCode: status, body: Buffer.from(body).toString("base64"),
      responseHeaders: [{ name: "Content-Type", value: type }, { name: "Content-Security-Policy", value: csp }],
    }, from);
    const url = new URL(request.url);
    if (url.origin === APP) {
      const file = path.join(UI, url.pathname);
      if (!fs.existsSync(file)) return answer(404, "text/plain", APP_CSP, "");
      return answer(200, TYPES[path.extname(file)] || "application/octet-stream", APP_CSP, fs.readFileSync(file));
    }
    if (url.origin === PAGE) {
      const html = await evalIn(cdp, sid, `window.__drawn[${JSON.stringify(url.pathname.slice(1))}] ?? null`);
      return answer(html == null ? 404 : 200, "text/html; charset=utf-8", PAGE_CSP, html ?? "");
    }
    refused.push(request.url);
    return cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, from);
  });
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "http*" }] }, sid);
}

// The open page's document, and a computed style in it. Read through the
// DevTools DOM: the page itself runs no script.
async function framed(cdp, sid) {
  await cdp.send("DOM.enable", {}, sid);
  await cdp.send("CSS.enable", {}, sid);
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true }, sid);
  const find = (node) => node.nodeName === "IFRAME" ? node : [...(node.children || [])].map(find).find(Boolean);
  const doc = find(root)?.contentDocument;
  if (!doc) throw new Error("no page document in the frame");
  return {
    url: doc.documentURL,
    async text(selector) {
      const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: doc.nodeId, selector }, sid);
      return nodeId ? (await cdp.send("DOM.getOuterHTML", { nodeId }, sid)).outerHTML : "";
    },
    async style(selector, name) {
      const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: doc.nodeId, selector }, sid);
      if (!nodeId) throw new Error(`the page has no ${selector}`);
      const { computedStyle } = await cdp.send("CSS.getComputedStyleForNode", { nodeId }, sid);
      return computedStyle.find((p) => p.name === name)?.value;
    },
  };
}

const MOCK_HOST = `
(() => {
  const now = Math.floor(Date.now() / 1000);
  // These tests are of Today; the window opens on Mind unless told.
  localStorage.setItem('section', 'dashboard');
  window.__calls = [];
  window.__scale = 1.25;
  window.__pendingDashboard = [];
  window.__holdDashboard = false;
  window.__dashboardOverride = null;
  window.__pendingViewPage = [];
  window.__holdViewPage = false;
  const pages = {
    // Styled the way the box styles a page, and trying what a page may not do.
    v1: "<!doctype html><html><head><style>h1 { color: rgb(12, 34, 56); }</style></head><body>" +
      "<h1>Household money</h1><p style='padding-left: 17px'>All square.</p><div id='drawn'></div>" +
      "<img src='http://elsewhere.test/pixel.png'>" +
      "<script>document.getElementById('drawn').textContent = 'a script ran';</scr" + "ipt></body></html>",
    v2: "<!doctype html><html><body><h1>Lisbon trip</h1><p>Flight at 08:15.</p></body></html>",
  };
  window.__drawn = {};
  let drawn = 0;
  const draw = html => {
    window.__drawn[++drawn] = html;
    return { page: String(drawn), scripted: html.includes("<scr" + "ipt") };
  };
  const responses = {
    start: { paired: true, locked: false, kept: true, person: "Sam", box_name: "Test box", version: "0.9.4" },
    theme: { look: "system" },
    dashboard: {
      approvals: [
        { id: "a1", about: "Send reply to roofer", asked_by: "Inbox", source: "Mail", at: now - 1200 },
      ],
      cards: [
        {
          name: "Bill reminders", headline: "2 bills this week", urgent: true, run: "r1",
          choices: ["Paid both"],
          parts: [{ title: "", lines: [{ lead: "Fri", title: "Electricity", detail: "Northgrid", figure: "84.20" }] }],
        },
      ],
      todo: [{ id: "t1", title: "Water the tomatoes", due_at: now, every: "day" }],
      goals: [{ id: "g1", title: "Run", target: 3, per: "week", value: 2, state: "on_track" }],
      views: [
        { id: "v1", title: "Household money", about: "Monthly summary", updated_at: now - 14400 },
        { id: "v2", title: "Lisbon trip", about: "", updated_at: now - 86400 },
      ],
      notices: [{ seq: 1, title: "Seed order dispatched.", text: "", at: now - 3600 }],
    },
  };
  if (window.top !== window) return;
  window.__TAURI__ = {
    core: {
      convertFileSrc: (path, scheme) => "http://" + scheme + ".localhost/" + encodeURIComponent(path),
      invoke: async (cmd, args) => {
        window.__calls.push({ cmd, args });
        if (cmd === "zoom_get") return window.__scale;
        if (cmd === "zoom_set") { window.__scale = args.level; return window.__scale; }
        if (cmd === "dashboard") {
          const payload = window.__dashboardOverride || responses.dashboard;
          if (window.__holdDashboard) {
            return new Promise((resolve, reject) => {
              window.__pendingDashboard.push({ resolve: (v) => resolve(v ?? payload), reject });
            });
          }
          return payload;
        }
        if (cmd === "view_page") {
          const resolvePage = () => {
            if (pages[args.id]) return draw(pages[args.id]);
            throw new Error("no such view");
          };
          if (window.__holdViewPage) {
            return new Promise((resolve, reject) => {
              window.__pendingViewPage.push({ id: args.id, resolve: html => resolve(draw(html)), reject });
            });
          }
          return resolvePage();
        }
        return responses[cmd] ?? {};
      },
    },
    event: { listen: async () => () => {} },
  };
})();
`;

async function evalIn(cdp, sid, expression) {
  const res = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }, sid);
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  }
  return res.result?.value;
}

const chrome = await launchChrome();
try {
  const { targetId } = await chrome.cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId: sid } = await chrome.cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await chrome.cdp.send("Page.enable", {}, sid);
  await chrome.cdp.send("Runtime.enable", {}, sid);
  await chrome.cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1280, height: 800, deviceScaleFactor: 1, mobile: false,
  }, sid);
  await chrome.cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: MOCK_HOST }, sid);
  const refused = [];
  await serve(chrome.cdp, sid, refused);
  await chrome.cdp.send("Page.navigate", { url: APP + "/index.html" }, sid);

  // Wait for dashboard to render
  await evalIn(chrome.cdp, sid, `
    new Promise((resolve, reject) => {
      const deadline = Date.now() + 5000;
      const tick = () => {
        if (document.querySelector('#s-dashboard .dash')) return resolve();
        if (Date.now() > deadline) return reject(new Error('dashboard did not load'));
        setTimeout(tick, 30);
      };
      tick();
    })
  `);

  // A page opens styled, under its own policy: no script, no network.
  await evalIn(chrome.cdp, sid, `document.querySelector('#s-dashboard [data-view=v1]').click(); new Promise(r => setTimeout(r, 300))`);
  const page = await framed(chrome.cdp, sid);
  const expect = (got, want, what) => { if (got !== want) throw new Error(`${what}: expected ${want}, got ${got}`); };
  expect(page.url, `${PAGE}/1`, "the frame's address");
  expect(await page.style("h1", "color"), "rgb(12, 34, 56)", "colour from the page's <style>");
  expect(await page.style("p", "padding-left"), "17px", "padding from a style attribute");
  expect(await page.text("#drawn"), '<div id="drawn"></div>', "the page's script must not run");
  expect(refused.length, 0, "requests that left the page");
  // A dashboard that loads slowly, or not at all, does not keep the page open.
  await evalIn(chrome.cdp, sid, `(async () => {
    window.__holdDashboard = true;
    document.querySelector('#s-dashboard .view-page button').click();
    const row = () => document.activeElement.dataset.view;
    if (row() !== 'v1' || !document.querySelector('#s-dashboard .dash')) throw new Error('Back should return to the row at once');
    window.__holdDashboard = false;
    window.__pendingDashboard.shift().resolve();
    await new Promise(r => setTimeout(r, 50));
    if (row() !== 'v1') throw new Error('a refresh should leave the keyboard on the row');
  })()`);

  const report = await evalIn(chrome.cdp, sid, `
    (async () => {
      const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
      const fireKey = (key, ctrl = true) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: ctrl, bubbles: true, cancelable: true }));
      };
      const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));

      // 1. Scale default & steps via Ctrl+, Ctrl-, Ctrl+0
      assert(sprite.scale === 1.25, 'expected default scale 1.25, got ' + sprite.scale);
      assert(JSON.stringify(sprite.scaleSteps) === JSON.stringify([1, 1.1, 1.25, 1.4, 1.6]), 'wrong scale steps');

      fireKey('='); await wait();
      assert(sprite.scale === 1.4 && window.__scale === 1.4, 'Ctrl+= from 1.25 should reach 1.4, got ' + sprite.scale);
      fireKey('+'); await wait();
      assert(sprite.scale === 1.6 && window.__scale === 1.6, 'Ctrl++ from 1.4 should reach 1.6, got ' + sprite.scale);
      fireKey('+'); await wait();
      assert(sprite.scale === 1.6 && window.__scale === 1.6, 'Ctrl++ at max should stay 1.6, got ' + sprite.scale);

      fireKey('-'); await wait();
      assert(sprite.scale === 1.4, 'Ctrl+- from 1.6 -> 1.4, got ' + sprite.scale);
      fireKey('-'); await wait();
      assert(sprite.scale === 1.25, 'Ctrl+- from 1.4 -> 1.25, got ' + sprite.scale);
      fireKey('-'); await wait();
      assert(sprite.scale === 1.1, 'Ctrl+- from 1.25 -> 1.1, got ' + sprite.scale);
      fireKey('-'); await wait();
      assert(sprite.scale === 1.0, 'Ctrl+- from 1.1 -> 1.0, got ' + sprite.scale);
      fireKey('-'); await wait();
      assert(sprite.scale === 1.0, 'Ctrl+- at min should stay 1.0, got ' + sprite.scale);

      fireKey('0'); await wait();
      assert(sprite.scale === 1.25 && window.__scale === 1.25, 'Ctrl+0 should reset to 1.25, got ' + sprite.scale);

      // 2. Dashboard page row opens on click
      const pageRows = [...document.querySelectorAll('#s-dashboard aside section.group:last-of-type li')];
      assert(pageRows.length === 2, 'expected 2 page rows, got ' + pageRows.length);
      for (const r of pageRows) {
        assert(r.classList.contains('pick'), 'page row missing .pick');
        assert(r.tabIndex === 0, 'page row missing tabIndex=0');
        assert(getComputedStyle(r).cursor === 'pointer', 'page row should have pointer cursor');
      }

      // Other dashboard rows should not look clickable (no .pick, no pointer cursor)
      const nonPick = [
        ...document.querySelectorAll('#s-dashboard .asks li'),
        ...document.querySelectorAll('#s-dashboard .tile'),
        ...document.querySelectorAll('#s-dashboard aside section.group:nth-of-type(1) li'),
      ];
      // Goals have their own page, and Today lists only what is due today.
      assert(document.querySelectorAll('#s-dashboard aside section.group').length === 2, 'Today should have Due today and Pages beside it');
      assert(document.querySelector('#s-dashboard aside section.group li.check'), 'what is due today should be listed with its box');
      for (const el of nonPick) {
        assert(!el.classList.contains('pick'), 'unexpected .pick on ' + el.className);
        assert(getComputedStyle(el).cursor !== 'pointer', 'unexpected pointer cursor on ' + el.textContent.slice(0, 20));
      }

      pageRows[0].click();
      await wait(50);
      let frame = document.querySelector('#s-dashboard iframe.view-frame');
      assert(frame && !frame.hidden, 'iframe should be visible after click');
      assert(frame.getAttribute('sandbox') === '', 'iframe must be sandboxed');
      const shown = () => window.__drawn[new URL(document.querySelector('#s-dashboard iframe.view-frame').src).pathname.slice(1)];
      assert(shown().includes('Household money'), 'the frame should read the drawn page');
      assert(/drawn by a script/.test(document.querySelector('#s-dashboard .view-page .empty').textContent), 'a page that needs a script should say so');

      // Back button returns to dashboard
      document.querySelector('#s-dashboard .view-page button').click();
      await wait(50);
      assert(document.querySelector('#s-dashboard .dash'), 'dashboard should return after Back');

      // 3. Keyboard: Enter on focused page row opens page, Escape closes it
      const rowsAgain = [...document.querySelectorAll('#s-dashboard aside section.group:last-of-type li')];
      rowsAgain[1].focus();
      rowsAgain[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await wait(50);
      frame = document.querySelector('#s-dashboard iframe.view-frame');
      assert(frame && !frame.hidden && shown().includes('Lisbon trip') && document.querySelector('#s-dashboard .view-page .empty').hidden, 'Enter should open Lisbon trip page');

      document.querySelector('#s-dashboard').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(50);
      assert(document.querySelector('#s-dashboard .dash'), 'Escape should close page view');
      assert(document.activeElement.dataset.view === 'v2', 'the keyboard should be back on the row that was opened');

      // 4. Stale/delayed dashboard IPC must not overwrite an open page view or fresh reload
      window.__holdDashboard = true;
      sprite.go('dashboard'); // triggers a pending dashboard refresh
      await wait(20);
      assert(window.__pendingDashboard.length === 1, 'expected 1 pending dashboard IPC');
      const staleDash = window.__pendingDashboard.shift();

      // Open a page while the dashboard refresh is still in flight
      const rowsForRace = [...document.querySelectorAll('#s-dashboard aside section.group:last-of-type li')];
      rowsForRace[0].click();
      await wait(50);
      assert(document.querySelector('#s-dashboard .view-page'), 'page view should be open');
      assert(document.querySelector('#s-dashboard .view-page button'), 'Back button should be present');

      // Now resolve the stale in-flight dashboard response
      staleDash.resolve();
      await wait(50);
      assert(document.querySelector('#s-dashboard .view-page'), 'stale dashboard response must not overwrite open page');
      assert(document.querySelector('#s-dashboard .view-page button'), 'Back button must still be present');
      assert(!document.querySelector('#s-dashboard .dash'), 'dashboard must not replace open page');

      // Clicking Back closes the page and loads a fresh dashboard
      window.__holdDashboard = false;
      document.querySelector('#s-dashboard .view-page button').click();
      await wait(50);
      assert(document.querySelector('#s-dashboard .dash'), 'Back should restore dashboard');

      // Verify switching away and back still refreshes dashboard (openPage not stuck)
      const beforeCalls = window.__calls.filter(c => c.cmd === 'dashboard').length;
      sprite.go('notes');
      await wait(20);
      sprite.go('dashboard');
      await wait(50);
      const afterCalls = window.__calls.filter(c => c.cmd === 'dashboard').length;
      assert(afterCalls > beforeCalls, 'dashboard should refresh on show() after closing page');

      // Also verify stale view_page response does not overwrite a newer Draw again response
      window.__holdViewPage = true;
      const rowsForPageRace = [...document.querySelectorAll('#s-dashboard aside section.group:last-of-type li')];
      rowsForPageRace[0].click();
      await wait(20);
      assert(window.__pendingViewPage.length === 1, 'expected 1 pending view_page');
      const firstFetch = window.__pendingViewPage.shift();
      // Click "Draw again" (second button in .view-page bar)
      document.querySelectorAll('#s-dashboard .view-page button')[1].click();
      await wait(20);
      assert(window.__pendingViewPage.length === 1, 'expected 2nd pending view_page');
      const secondFetch = window.__pendingViewPage.shift();
      secondFetch.resolve('<!doctype html><html><body><h1>Fresh page</h1></body></html>');
      await wait(30);
      firstFetch.resolve('<!doctype html><html><body><h1>Stale page</h1></body></html>');
      await wait(30);
      frame = document.querySelector('#s-dashboard iframe.view-frame');
      assert(frame && shown().includes('Fresh page'), 'stale view_page must not overwrite fresh draw');
      window.__holdViewPage = false;
      document.querySelector('#s-dashboard .view-page button').click();
      await wait(50);

      // 5. Mind's icon in the sidebar is the Sprite mark, inline SVG, 16x16, centered
      const dashBtn = document.querySelector('#sections button[data-section="mind"]');
      const svg = dashBtn.querySelector('svg');
      const br = dashBtn.getBoundingClientRect();
      const sr = svg.getBoundingClientRect();
      assert(svg.querySelector('circle') && svg.querySelector('path'), 'Mind icon should be the Sprite mark SVG');
      assert(Math.abs(sr.width - 16) < 0.5 && Math.abs(sr.height - 16) < 0.5, 'icon should be 16x16');
      // The sidebar's rows are an icon and then a word: the icon starts the row, level with the word.
      assert(dashBtn.querySelector('span')?.textContent === 'Mind', 'the row should carry its name');
      assert(Math.abs((sr.top + sr.bottom) / 2 - (br.top + br.bottom) / 2) < 0.5, 'icon not vertically centered');

      return {
        ok: true,
        viewCalls: window.__calls.filter(c => c.cmd === 'view_page').map(c => c.args.id),
        zoomCalls: window.__calls.filter(c => c.cmd === 'zoom_set').map(c => c.args.level),
      };
    })()
  `);
  console.log("PASS desktop UI tests:", JSON.stringify(report));
} finally {
  await chrome.close();
}
