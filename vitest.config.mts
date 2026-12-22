import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    env: { PGLITE_DIR: ":memory:", ENFORCE_HOURS: "true" },
    testTimeout: 30_000,
  },
});
