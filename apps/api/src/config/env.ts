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
    .default("http://localhost:5173,http://127.0.0.1:5173")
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
  WS_MAX_CONNECTIONS: z.coerce
    .number()
    .int()
    .min(50)
    .max(100_000)
    .default(1000),
  WS_MAX_CONNECTIONS_PER_SOURCE: z.coerce
    .number()
    .int()
    .min(50)
    .max(100_000)
    .default(200),
  WS_UPGRADES_PER_MINUTE: z.coerce
    .number()
    .int()
    .min(50)
    .max(100_000)
    .default(120),
  WS_REPLAY_BATCH_SIZE: z.coerce.number().int().min(1).max(2000).default(500),
  WS_MAX_REPLAY_BUFFER_EVENTS: z.coerce
    .number()
    .int()
    .min(1)
    .max(100_000)
    .default(2000),
  WS_MAX_SOCKET_QUEUE_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(100_000_000)
    .default(1_048_576),
  WS_HEARTBEAT_MS: z.coerce
    .number()
    .int()
    .min(100)
    .max(120_000)
    .default(25_000),
  AI_PROVIDER: z.enum(["gemini", "disabled"]).default("gemini"),
  GEMINI_API_KEY: z
    .string()
    .transform((value) => value.trim() || undefined)
    .optional(),
  AI_API_KEY: z
    .string()
    .transform((value) => value.trim() || undefined)
    .optional(),
  AI_MODERATION_MODEL: z
    .string()
    .trim()
    .min(1)
    .default("gemini-3.5-flash-lite"),
  AI_MODERATION_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(15_000)
    .default(5_000),
  AI_MODERATION_RPM: z.coerce.number().int().min(1).max(1000).default(15),
  AI_ASK_MODEL: z.string().trim().min(1).default("gemini-3.5-flash-lite"),
  AI_COMMENTARY_MODEL: z
    .string()
    .trim()
    .min(1)
    .default("gemini-3.5-flash-lite"),
  AI_SUMMARY_MODEL: z.string().trim().min(1).default("gemini-3.5-flash-lite"),
  AI_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(20_000)
    .default(8_000),
  AI_GLOBAL_RPM: z.coerce.number().int().min(1).max(1000).default(14),
  AI_GLOBAL_RPD: z.coerce.number().int().min(1).max(100_000).default(800),
  AI_MODERATION_RPD: z.coerce.number().int().min(1).max(100_000).default(300),
  AI_ASK_RPM: z.coerce.number().int().min(1).max(1000).default(6),
  AI_ASK_RPD: z.coerce.number().int().min(1).max(100_000).default(250),
  AI_SUMMARY_RPM: z.coerce.number().int().min(1).max(1000).default(2),
  AI_SUMMARY_RPD: z.coerce.number().int().min(1).max(100_000).default(80),
  AI_COMMENTARY_RPM: z.coerce.number().int().min(1).max(1000).default(4),
  AI_COMMENTARY_RPD: z.coerce.number().int().min(1).max(100_000).default(200),
  AI_MAX_CONCURRENT: z.coerce.number().int().min(1).max(20).default(2),
  AI_COOLDOWN_MS: z.coerce.number().int().min(100).max(300_000).default(30_000),
  AI_COMMENTARY_ENABLED: z.enum(["true", "false"]).default("true"),
  AI_COMMENTARY_BATCH_SIZE: z.coerce.number().int().min(1).max(10).default(4),
  AI_COMMENTARY_BATCH_WAIT_MS: z.coerce
    .number()
    .int()
    .min(100)
    .max(30_000)
    .default(2_500),
  AI_COMMENTARY_QUEUE_MAX: z.coerce.number().int().min(1).max(100).default(24),
  AI_SUMMARY_ENABLED: z.enum(["true", "false"]).default("true"),
  REDIS_ENABLED: z.enum(["true", "false"]).default("false"),
  REDIS_URL: z
    .string()
    .transform((value) => value.trim() || undefined)
    .optional(),
  REDIS_KEY_PREFIX: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9:_-]{1,40}$/)
    .default("krikbuzz:dev"),
  INSTANCE_ID: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,32}$/)
    .default("api-1"),
  SIMULATOR_LOCK_TTL_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(60_000)
    .default(6_000),
  SIMULATOR_LOCK_RENEW_MS: z.coerce
    .number()
    .int()
    .min(300)
    .max(30_000)
    .default(2_000),
  VAPID_PUBLIC_KEY: z
    .string()
    .transform((value) => value.trim() || undefined)
    .optional(),
  VAPID_PRIVATE_KEY: z
    .string()
    .transform((value) => value.trim() || undefined)
    .optional(),
  VAPID_SUBJECT: z.string().trim().default("mailto:admin@krikbuzz.local"),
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
