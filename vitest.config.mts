import react from "@vitejs/plugin-react";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "jsdom",
    // DB tests create collections and indexes on a shared Atlas cluster, which can take longer than the 5 s default.
    testTimeout: 30_000,
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    // DB tests share one Atlas cluster; keep them from racing each other.
    fileParallelism: false,
  },
});
