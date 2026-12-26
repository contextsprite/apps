#!/usr/bin/env node
// Page tests for desktop/ui/index.html: interface scale steps and keys,
// Dashboard page row click + Enter opening, other Dashboard rows' affordances,
// and the rail's Sprite mark icon. Uses headless Chromium over CDP with zero
// npm dependencies.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const INDEX_URL = pathToFileURL(path.join(ROOT, "desktop/ui/index.html")).href;
const CHROME = process.env.CHROME || "chromium";

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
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
  close() { this.ws.close(); }
}

async function launchChrome() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-ui-test-"));
  const proc = spawn(CHROME, [
    "--headless=new",
    "--disable-gpu",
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

const MOCK_HOST = `
(() => {
  const now = Math.floor(Date.now() / 1000);
  window.__calls = [];
  window.__scale = 1.25;
  window.__pendingDashboard = [];
  window.__holdDashboard = false;
  window.__dashboardOverride = null;
  window.__pendingViewPage = [];
  window.__holdViewPage = false;
  const pages = {
    v1: "<!doctype html><html><body><h1>Household money</h1><p>All square.</p></body></html>",
    v2: "<!doctype html><html><body><h1>Lisbon trip</h1><p>Flight at 08:15.</p></body></html>",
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
  window.__TAURI__ = {
    core: {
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
            if (pages[args.id]) return pages[args.id];
            throw new Error("no such view");
          };
          if (window.__holdViewPage) {
            return new Promise((resolve, reject) => {
              window.__pendingViewPage.push({ id: args.id, resolve, reject });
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
  await chrome.cdp.send("Page.navigate", { url: INDEX_URL }, sid);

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
        ...document.querySelectorAll('#s-dashboard aside section.group:nth-of-type(2) li'),
      ];
      for (const el of nonPick) {
        assert(!el.classList.contains('pick'), 'unexpected .pick on ' + el.className);
        assert(getComputedStyle(el).cursor !== 'pointer', 'unexpected pointer cursor on ' + el.textContent.slice(0, 20));
      }

      pageRows[0].click();
      await wait(50);
      let frame = document.querySelector('#s-dashboard iframe.view-frame');
      assert(frame && !frame.hidden, 'iframe should be visible after click');
      assert(frame.getAttribute('sandbox') === '', 'iframe must be sandboxed');
      assert(frame.srcdoc.includes('Household money'), 'iframe srcdoc should contain page HTML');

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
      assert(frame && !frame.hidden && frame.srcdoc.includes('Lisbon trip'), 'Enter should open Lisbon trip page');

      document.querySelector('#s-dashboard').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await wait(50);
      assert(document.querySelector('#s-dashboard .dash'), 'Escape should close page view');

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
      assert(frame && frame.srcdoc.includes('Fresh page'), 'stale view_page must not overwrite fresh draw');
      window.__holdViewPage = false;
      document.querySelector('#s-dashboard .view-page button').click();
      await wait(50);

      // 5. Rail Dashboard icon is Sprite mark inline SVG, 16x16, centered
      const dashBtn = document.querySelector('#sections button[data-section="dashboard"]');
      const svg = dashBtn.querySelector('svg');
      const br = dashBtn.getBoundingClientRect();
      const sr = svg.getBoundingClientRect();
      assert(svg.querySelector('circle') && svg.querySelector('path'), 'Dashboard icon should be the Sprite mark SVG');
      assert(Math.abs(sr.width - 16) < 0.5 && Math.abs(sr.height - 16) < 0.5, 'icon should be 16x16');
      assert(Math.abs((sr.left + sr.right) / 2 - (br.left + br.right) / 2) < 0.5, 'icon not horizontally centered');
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
