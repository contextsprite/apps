// Writes the stylesheet, the fonts and Automerge's WebAssembly next to the
// script that vite has just built.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const out = join(root, "..", "desktop", "ui", "editor");
mkdirSync(join(out, "fonts"), { recursive: true });

const css =
  readFileSync(join(root, "src", "fonts.css"), "utf8") +
  readFileSync(join(root, "style.css"), "utf8");
writeFileSync(join(out, "editor.css"), css);

for (const name of readdirSync(join(root, "fonts"))) {
  copyFileSync(join(root, "fonts", name), join(out, "fonts", name));
}

copyFileSync(
  join(root, "node_modules", "@automerge", "automerge", "dist", "automerge.wasm"),
  join(out, "automerge.wasm"),
);

console.log(`wrote editor.css, fonts and automerge.wasm to ${out}`);
