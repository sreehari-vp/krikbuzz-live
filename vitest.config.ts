import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";
const localEnv = loadEnv("test", process.cwd(), "");
const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ?? localEnv.TEST_DATABASE_URL;
if (!testDatabaseUrl)
  throw new Error("TEST_DATABASE_URL is required for database-backed tests.");
process.env.DATABASE_URL = testDatabaseUrl;
process.env.JWT_SECRET ??= localEnv.JWT_SECRET;
export default defineConfig({
  test: {
    environment: "node",
    // DB-backed suites share one test PostgreSQL instance with Serializable
    // isolation; serializing test files avoids cross-file SSI false conflicts.
    fileParallelism: false,
    setupFiles: ["./apps/web/src/test/setup.ts"],
    include: ["apps/**/*.{test,spec}.{ts,tsx}"],
    coverage: { reporter: ["text", "html"] },
  },
});
