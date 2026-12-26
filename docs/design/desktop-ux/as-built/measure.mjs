// The review's own figures, read off desktop/ui with host.js: containers in view (right of the
// rail: an outline on all four sides, or a fill that is not the window's; buttons count, text
// fields and tick boxes do not), Dashboard items wholly in view, page height, and the share of
// the width that is navigation (rail and second list).
//   node docs/design/desktop-ux/as-built/measure.mjs
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const here = new URL(".", import.meta.url), ui = new URL("../../../../desktop/ui/index.html", here).href;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "look6-measure-"));
const proc = spawn(process.env.CHROME || "chromium", ["--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const address = await new Promise((resolve, reject) => {
  let said = "";
  proc.stderr.on("data", (d) => { said += d; const m = said.match(/listening on (ws:\S+)/); if (m) resolve(m[1]); });
  proc.on("exit", () => reject(new Error(said)));
});
const ws = new WebSocket(address), waiting = new Map();
let last = 0;
await new Promise((r) => ws.addEventListener("open", r));
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  waiting.set(++last, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
  ws.send(JSON.stringify({ id: last, method, params, sessionId }));
});

async function measure() {
  while (!window.__settled) await new Promise((r) => setTimeout(r, 20));
  await window.__settled;
  const content = document.querySelector("#content"), ground = getComputedStyle(document.body).backgroundColor;
  const seen = (el, whole) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && (whole ? r.bottom <= innerHeight : r.top < innerHeight); };
  const boxes = [...content.querySelectorAll("*")].filter((el) => {
    if (!seen(el) || el.matches("input, textarea, svg *, .goal, .goal *, .blx-caret, .blx-toc *")) return false;
    const cs = getComputedStyle(el), sides = ["Top", "Right", "Bottom", "Left"];
    const outlined = sides.every((s) => parseFloat(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== "none" && !/, 0\)$/.test(cs[`border${s}Color`]));
    return outlined || !(/, 0\)$/.test(cs.backgroundColor) || cs.backgroundColor === ground);
  });
  const items = [...document.querySelectorAll("#s-dashboard .list > li, #s-dashboard .tile")];
  const page = document.querySelector("#s-dashboard"), list = [...document.querySelectorAll("[data-pane=list]")].find((el) => seen(el));
  const nav = (list || document.querySelector("#sidebar")).getBoundingClientRect().right;
  return { boxes: boxes.length, buttons: boxes.filter((b) => b.matches("button")).length, items: items.filter((i) => seen(i, true)).length, of: items.length, pageHeight: page.scrollHeight, nav: Math.round(nav), share: Math.round((1000 * nav) / innerWidth) / 10 };
}

for (const [width, height] of [[1280, 800], [1024, 640], [900, 600]]) {
  for (const state of ["dashboard", "chat", "notes", "memory", "workflows", "machine", "sources", "settings"]) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Page.enable", {}, sessionId);
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] }, sessionId);
    await send("Page.addScriptToEvaluateOnNewDocument", { source: fs.readFileSync(new URL("host.js", here), "utf8") }, sessionId);
    await send("Page.navigate", { url: `${ui}#${state}` }, sessionId);
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: `(${measure})()`, awaitPromise: true, returnByValue: true }, sessionId);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    const m = result.value;
    console.log(`${width}x${height}  ${state.padEnd(10)} containers ${m.boxes} (${m.buttons} buttons)  navigation ${m.nav}px ${m.share}%${state === "dashboard" ? `  items in view ${m.items} of ${m.of}, page ${m.pageHeight}px` : ""}`);
    await send("Target.closeTarget", { targetId });
  }
}
ws.close();
proc.removeAllListeners("exit");
await new Promise((r) => { proc.on("exit", r); proc.kill(); });
fs.rmSync(profile, { recursive: true, force: true });
