import { defineConfig } from "vite";
import { resolve } from "path";
import { aliases } from "./aliases";

// One script, loaded with a plain <script> tag: window.SpriteEditor.
export default defineConfig({
  cacheDir: "/dev/shm/sprite-editor/vite-cache",
  resolve: {
    alias: [
      // The "slim" build carries no WebAssembly; src/index.ts loads it from
      // the automerge.wasm file next to the script.
      { find: /^@automerge\/automerge$/, replacement: "@automerge/automerge/slim" },
      // Only the "@" shortcut: the optional libraries are left out below.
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
      entry: resolve(__dirname, "src/index.ts"),
      name: "SpriteEditor",
      formats: ["iife"],
      fileName: () => "editor.js",
    },
    rollupOptions: {
      // Diagram and drawing blocks import these lazily and cope when the
      // import fails, which it does here: they are not bundled.
      external: ["mermaid", "react", "react-dom/client", "@excalidraw/excalidraw"],
      output: { inlineDynamicImports: true },
    },
  },
});
