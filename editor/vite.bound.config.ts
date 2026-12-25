import { defineConfig } from "vite";
import { resolve } from "path";
import { aliases } from "./aliases";

const none = resolve(__dirname, "src/stubs/no-automerge.ts");

// The bound build: `npx vite build -c vite.bound.config.ts`.
// One script, editor-bound.js, that adds mountBound to window.SpriteEditor.
// The Automerge binding and library are swapped for an empty stand-in, so
// nothing of Automerge is in the script and no WebAssembly is fetched.
export default defineConfig({
  cacheDir: "/dev/shm/sprite-editor/vite-cache-bound",
  resolve: {
    alias: [
      { find: /^.*\/automerge-sync$/, replacement: none },
      { find: /^@automerge\/automerge(\/.*)?$/, replacement: none },
      aliases[0],
    ],
  },
  build: {
    outDir: resolve(__dirname, "../desktop/ui/editor"),
    emptyOutDir: false,
    copyPublicDir: false,
    sourcemap: false,
    target: "es2022",
    lib: {
      entry: resolve(__dirname, "src/bound/index.ts"),
      name: "SpriteEditor",
      formats: ["iife"],
      fileName: () => "editor-bound.js",
    },
    rollupOptions: {
      external: ["mermaid", "react", "react-dom/client", "@excalidraw/excalidraw"],
      // extend: keep SpriteEditor.mount if editor.js is on the page too.
      output: { inlineDynamicImports: true, extend: true },
    },
  },
});
