// Opens desktop/ui/editor/demo-bound.html in headless Chromium, types with
// real key events while the second writer types, and measures a keystroke.
//
//   node scripts/demo-bound-check.mjs [path to the built note_host example]
//
// Needs `chromium` on the PATH. Uses no packages: Chromium's own debugging
// protocol over node's WebSocket. Everything it starts, it stops.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, "..", "..", "desktop", "ui", "editor");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".wasm": "application/wasm" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return { keys: sorted.length, median: +sorted[Math.floor(sorted.length / 2)].toFixed(3), worst: +sorted[sorted.length - 1].toFixed(3) };
};

// ── A file server for the page ─────────────────────────────────────
const fetched = [];
const server = createServer((request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname));
  fetched.push(path);
  try {
    const body = readFileSync(join(site, path));
    response.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

// ── Chromium ───────────────────────────────────────────────────────
const profile = mkdtempSync(join(tmpdir(), "sprite-bound-demo-"));
const chromium = spawn("chromium", [
  "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run",
  "--disable-gpu", "--window-size=1200,800", "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise((resolve, reject) => {
  let text = "";
  chromium.stderr.on("data", (chunk) => {
    text += chunk;
    const found = text.match(/DevTools listening on (ws:\/\/\S+)/);
    if (found) resolve(found[1]);
  });
  setTimeout(() => reject(new Error("Chromium did not start: " + text.slice(0, 400))), 15000);
});
const port = new URL(wsUrl).port;

let ok = true;
const check = (name, pass, detail = "") => {
  if (!pass) ok = false;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${detail ? "  " + detail : ""}`);
};

try {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = targets.find((t) => t.type === "page");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (socket.onopen = r));
  let nextId = 1;
  const waiting = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && waiting.has(message.id)) {
      waiting.get(message.id)(message);
      waiting.delete(message.id);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, (m) => (m.error ? reject(new Error(method + ": " + m.error.message)) : resolve(m.result)));
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "page error");
    return result.result.value;
  };
  const key = (text) => send("Input.dispatchKeyEvent", { type: "char", text });

  await send("Page.enable");
  await send("Page.navigate", { url: `${origin}/demo-bound.html` });
  for (let i = 0; i < 100; i++) {
    if (await evaluate("document.getElementById('status')?.textContent === 'Ready.'").catch(() => false)) break;
    await sleep(100);
  }
  check("the page is ready", (await evaluate("document.getElementById('status').textContent")) === "Ready.");

  const resources = await evaluate("performance.getEntriesByType('resource').map(e => e.name)");
  check("no WebAssembly and no Automerge fetched",
    !fetched.concat(resources).some((name) => /wasm|automerge/i.test(name)) &&
      (await evaluate("typeof WebAssembly.Module")) === "function" &&
      (await evaluate("typeof SpriteEditor.mount")) === "undefined",
    "fetched: " + fetched.filter((p) => !p.includes("fonts")).join(" "));

  // ── Type while the second writer types ──
  const before = await evaluate("JSON.stringify({ caret: demo.note.caret(), blocks: demo.host.blocks() })");
  console.log("before:", before);
  await evaluate("demo.secondWriter(), true");
  for (const letter of "<typed by the person>") {
    await key(letter);
    await sleep(45);
  }
  for (let i = 0; i < 100; i++) {
    if ((await evaluate("document.getElementById('status').textContent")) === "The second writer is done.") break;
    await sleep(50);
  }
  const after = JSON.parse(await evaluate(`JSON.stringify({
    caret: demo.note.caret(),
    blocks: demo.host.blocks(),
    shown: [...document.querySelectorAll('#editor [contenteditable]')].map(e => e.textContent),
    focused: document.activeElement?.isContentEditable === true,
  })`));
  console.log("after: ", JSON.stringify(after));
  const b2 = after.blocks.find((b) => b.id === "b2").text;
  const b4 = after.blocks.find((b) => b.id === "b4");
  check("the first paragraph has both writers' text, each in one piece",
    b2 === "[the box] The first<typed by the person> paragraph of the note. Put the caret in the middle of it.", JSON.stringify(b2));
  check("the caret stayed after what the person typed", after.caret?.block === "b2" && after.caret.offset === "[the box] The first<typed by the person>".length, JSON.stringify(after.caret));
  check("the last paragraph got the second writer's text and kept its bold word",
    b4.text === "The last paragraph. The box added this." && JSON.stringify(b4.marks) === '[{"name":"bold","value":true,"start":4,"end":8}]');
  check("the second writer's new block is shown", after.shown.includes("Buy bread (added by the box)"));
  check("the editor shows what the host holds", after.blocks.every((b) => after.shown.includes(b.text)));
  check("the editor still has the keyboard", after.focused);

  const shot = await send("Page.captureScreenshot", { format: "png" });
  const shotPath = join(tmpdir(), "sprite-bound-demo.png");
  writeFileSync(shotPath, Buffer.from(shot.data, "base64"));
  console.log("screenshot:", shotPath);

  // ── One keystroke through the interface, stand-in host ──
  // keydown-to-host: from the browser handing the key to the page until the
  // host has the edit. Round trip: the host answers every edit with a change
  // of its own (a letter in another block), timed until the editor has drawn it.
  await evaluate(`(() => {
    const m = window.measure = { toHost: [], roundTrip: [], started: 0 };
    document.addEventListener("beforeinput", () => { m.started = performance.now(); }, true);
    const apply = demo.host.apply;
    demo.host.apply = (edits) => {
      apply(edits);
      m.toHost.push(performance.now() - m.started);
      demo.host.remote([{ op: "insert_text", block: "b3", offset: 0, text: "." }]);
      m.roundTrip.push(performance.now() - m.started);
    };
    demo.note.timings.sent.length = 0;
    demo.note.timings.received.length = 0;
    return true;
  })()`);
  for (let i = 0; i < 300; i++) await key("abcdefghij"[i % 10]);
  await sleep(200);
  const measured = JSON.parse(await evaluate("JSON.stringify({ m: window.measure, t: demo.note.timings })"));
  check("300 keys reached the host", measured.m.toHost.length === 300, String(measured.m.toHost.length));
  console.log("stand-in, key event to host has the edit (ms):       ", JSON.stringify(stats(measured.m.toHost)));
  console.log("stand-in, key event to host's answer drawn (ms):     ", JSON.stringify(stats(measured.m.roundTrip)));
  console.log("  of which the binding, change event to host (ms):   ", JSON.stringify(stats(measured.t.sent)));
  console.log("  of which the binding, drawing a host change (ms):  ", JSON.stringify(stats(measured.t.received)));

  // ── The same edits through a pipe into the Rust host and back ──
  const rustHost = process.argv[2];
  if (rustHost) {
    const child = spawn(rustHost, ["--stdio"], { stdio: ["pipe", "pipe", "inherit"] });
    const lines = createInterface({ input: child.stdout });
    const replies = [];
    let wake = null;
    lines.on("line", (line) => { replies.push(line); wake?.(); });
    const ask = async (message) => {
      child.stdin.write(JSON.stringify(message) + "\n");
      while (replies.length === 0) await new Promise((r) => (wake = r));
      return JSON.parse(replies.shift());
    };
    const opened = await ask({ open: true });
    const block = opened.blocks[0].id;
    const times = [];
    for (let i = 0; i < 300; i++) {
      const started = performance.now();
      const reply = await ask({ edits: [{ op: "insert_text", block, offset: i, text: "x" }] });
      times.push(performance.now() - started);
      if (!reply.ok || reply.refused.length) ok = false;
    }
    console.log("Rust host over a pipe, edit sent to reply read (ms): ", JSON.stringify(stats(times)));
    const merged = await ask({ remote: [{ op: "insert_text", block, offset: 0, text: "[box] " }] });
    check("the Rust host merges a second writer and reports it", merged.changes?.[0]?.op === "insert_text", JSON.stringify(merged.changes));
    child.stdin.end();
  }
  socket.close();
} finally {
  chromium.kill();
  server.close();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
console.log(ok ? "all checks passed" : "SOME CHECKS FAILED");
process.exit(ok ? 0 : 1);
