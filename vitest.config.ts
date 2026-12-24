import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./apps/web/src/test/setup.ts"],
    include: ["apps/**/*.{test,spec}.{ts,tsx}"],
    coverage: { reporter: ["text", "html"] },
  },
});
