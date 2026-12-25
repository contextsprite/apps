import { defineConfig } from "vite";
import { resolve } from "path";
import { aliases } from "./aliases";

// The build: `npm run build` (vite build -c vite.bound.config.ts).
// One script, editor-bound.js, that defines window.SpriteEditor with mountBound.
export default defineConfig({
  cacheDir: "/dev/shm/sprite-editor/vite-cache-bound",
  resolve: { alias: aliases },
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
      output: { inlineDynamicImports: true, extend: true },
    },
  },
});
