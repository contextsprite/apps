// Writes the stylesheet, the fonts and the libraries' licence texts next to the script that vite has just built.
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

// The icon set and the code highlighter are inside the script; their licences ask for the notice to travel with it.
mkdirSync(join(out, "licences"), { recursive: true });
for (const name of readdirSync(join(root, "licences"))) {
  copyFileSync(join(root, "licences", name), join(out, "licences", name));
}

console.log(`wrote editor.css, fonts and licences to ${out}`);
