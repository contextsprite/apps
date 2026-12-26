#!/usr/bin/env node
// Checks Sprite's colour tokens: that desktop/ui/app.css and after/after.css
// have the same ones, and that every pair used together meets WCAG AA (4.5 for
// text, 3 for the edge of a control and the focus ring). Prints the table.
//
// Usage: node docs/design/desktop-ux/contrast-check.mjs [--html]
import fs from "node:fs";

const read = (file) => {
  const css = fs.readFileSync(new URL(file, import.meta.url), "utf8");
  const colours = (from) => {
    const start = css.indexOf(from);
    if (start < 0) throw new Error(`${file}: no "${from}"`);
    const block = css.slice(start + from.length, css.indexOf("}", start));
    return Object.fromEntries([...block.matchAll(/--sprite-([a-z-]+):\s*(#[0-9a-f]{6})\b/g)].map((m) => [m[1], m[2]]));
  };
  return {
    light: colours(":root {\n  color-scheme: light dark;"),
    dark: colours(":root[data-theme=dark] {"),
    system: colours(":root:not([data-theme=light]) {"),
  };
};
const app = read("../../../desktop/ui/app.css");
const mock = read("after/after.css");
const problems = [];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
if (!same(app, mock)) problems.push("app.css and after.css have different tokens");
if (!same(app.dark, app.system)) problems.push("app.css: dark by the system and dark by data-theme differ");
if (!same(Object.keys(app.light), Object.keys(app.dark))) problems.push("app.css: light and dark name different tokens");

const light = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const grounds = [["background", "ground"], ["surface", "raised surface"], ["accent-soft", "selection"]];
const pairs = [
  ...[["text", "Text"], ["muted", "Secondary text"], ["accent", "Accent: links, marks"], ["warning", "Warning"], ["danger", "Danger"]]
    .flatMap(([f, name]) => grounds.map(([b, on]) => [name, on, f, b, 4.5])),
  ["Main action's text", "main action", "on-main", "main", 4.5],
  ["Text of a filled danger button", "danger", "background", "danger", 4.5],
  ...[["focus", "Focus ring"], ["control", "Edge of a field or button"]]
    .flatMap(([f, name]) => grounds.map(([b, on]) => [name, on, f, b, 3])),
];
const rows = pairs.map(([name, on, f, b, need]) => {
  const cells = ["light", "dark"].map((theme) => {
    const [fg, bg] = [app[theme][f], app[theme][b]];
    const r = ratio(fg, bg);
    if (!(r >= need)) problems.push(`${theme}: ${name} on ${on} is ${r.toFixed(2)}, needs ${need}`);
    // Rounded down, so a ratio never reads better than it is.
    return { fg, bg, r: (Math.floor(r * 100) / 100).toFixed(2) };
  });
  return { name, on, need, cells };
});

if (process.argv.includes("--html")) {
  const cell = (c) => `<td><span style="background:${c.bg};color:${c.fg};padding:2px 6px">Aa</span> ${c.fg} on ${c.bg}: <strong>${c.r}</strong></td>`;
  for (const { name, on, need, cells } of rows) console.log(`    <tr><td>${name}</td><td>${on}</td><td>${need}</td>${cells.map(cell).join("")}</tr>`);
} else {
  console.log("| Pair | On | Needs | Light | Dark |\n|---|---|---|---|---|");
  for (const { name, on, need, cells } of rows) console.log(`| ${name} | ${on} | ${need} | ${cells.map((c) => `${c.fg} on ${c.bg}: ${c.r}`).join(" | ")} |`);
}
for (const p of problems) console.error(`FAIL ${p}`);
if (!problems.length) console.error(`PASS ${rows.length} pairs in light and dark; app.css and after.css agree`);
process.exit(problems.length ? 1 : 0);
