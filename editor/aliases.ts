import { resolve } from "path";

const stub = resolve(__dirname, "src/stubs/not-bundled.ts");

/** The first entry is shared by the build and the tests; the rest are for the tests,
 *  where the optional libraries are not installed. */
export const aliases = [
  { find: "@", replacement: resolve(__dirname, "lib") },
  { find: /^mermaid$/, replacement: stub },
  { find: /^react$/, replacement: stub },
  { find: /^react-dom\/client$/, replacement: stub },
  { find: /^@excalidraw\/excalidraw$/, replacement: stub },
];
