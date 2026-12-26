import "dotenv/config";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const rootEnvPath = resolve(
  fileURLToPath(new URL("../../../..", import.meta.url)),
  ".env",
);
if (existsSync(rootEnvPath)) process.loadEnvFile(rootEnvPath);

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z
    .string()
    .default("http://localhost:5173")
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  API_BODY_LIMIT: z.string().default("100kb"),
  DATABASE_URL: z.string().url().optional(),
  JWT_SECRET: z.string().min(32).optional(),
  SIMULATION_ENABLED: z.enum(["true", "false"]).default("true"),
  SIMULATION_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(50)
    .max(3000)
    .default(2000),
});

export type AppConfig = z.infer<typeof envSchema>;

export function parseConfig(input: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(input);
  if (
    parsed.NODE_ENV === "production" &&
    (!parsed.DATABASE_URL || !parsed.JWT_SECRET)
  ) {
    throw new Error("DATABASE_URL and JWT_SECRET are required in production.");
  }
  return parsed;
}

export const config = parseConfig();
