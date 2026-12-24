import { defineConfig } from "vitest/config";
import { aliases } from "./aliases";

export default defineConfig({
  resolve: { alias: aliases },
  cacheDir: "/dev/shm/sprite-editor/vite-cache",
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
  },
});
