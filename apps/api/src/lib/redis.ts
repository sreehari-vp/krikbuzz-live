import { Redis } from "ioredis";
import pino from "pino";
import type { AppConfig } from "../config/env.js";

const logger = pino({
  name: "redis",
  level: process.env.NODE_ENV === "test" ? "silent" : "info",
});

/**
 * Atomic Lua script: renew lock TTL only if the caller still owns it.
 * Returns 1 if renewed, 0 if lost/expired/owned by another instance.
 */
export const RENEW_LOCK_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
else
  return 0
end
`;

/**
 * Atomic Lua script: release lock only if the caller still owns it.
 * Returns 1 if deleted, 0 otherwise.
 */
export const RELEASE_LOCK_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`;

/**
 * Atomic Lua script: rolling-window rate limiter using a sorted set.
 * KEYS[1] = rate limit key
 * ARGV[1] = current timestamp (ms)
 * ARGV[2] = window length (ms)
 * ARGV[3] = max allowed requests
 * ARGV[4] = unique member id
 * Returns { allowed (1|0), remaining, retryAfterMs }.
 */
export const ROLLING_RATE_LIMIT_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
local cutoff = now - window

redis.call("ZREMRANGEBYSCORE", key, "-inf", cutoff)
local count = redis.call("ZCARD", key)

if count >= limit then
  local oldest = redis.call("ZRANGE", key, 0, 0, "WITHSCORES")
  local retryMs = window
  if oldest[2] then
    retryMs = math.max(1, tonumber(oldest[2]) + window - now)
  end
  redis.call("PEXPIRE", key, window + 1000)
  return { 0, 0, retryMs }
end

redis.call("ZADD", key, now, member)
redis.call("PEXPIRE", key, window + 1000)
return { 1, math.max(0, limit - count - 1), 0 }
`;

/**
 * Atomic Lua script: acquire an expiring concurrency slot if active count < max.
 */
export const ACQUIRE_SLOT_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local expiresAt = tonumber(ARGV[2])
local maxConcurrent = tonumber(ARGV[3])
local token = ARGV[4]

redis.call("ZREMRANGEBYSCORE", key, "-inf", now)
local count = redis.call("ZCARD", key)
if count >= maxConcurrent then
  return 0
end
redis.call("ZADD", key, expiresAt, token)
redis.call("PEXPIRE", key, math.max(1000, expiresAt - now + 5000))
return 1
`;

export interface RedisClients {
  readonly prefix: string;
  readonly enabled: boolean;
  readonly cmd: Redis;
  readonly pub: Redis;
  readonly sub: Redis;
  key(name: string): string;
  isReady(): boolean;
  close(): Promise<void>;
}

function createConnection(url: string, label: string): Redis {
  const client = new Redis(url, {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    lazyConnect: true,
    retryStrategy(times) {
      // Bounded reconnect backoff capped at 5s.
      return Math.min(5_000, 150 * Math.min(times, 10));
    },
  });
  client.on("error", (err) => {
    logger.warn({ conn: label, errorName: err.name }, "Redis connection error");
  });
  return client;
}

export async function createRedisClients(
  config: Pick<AppConfig, "REDIS_ENABLED" | "REDIS_URL" | "REDIS_KEY_PREFIX">,
): Promise<RedisClients | null> {
  if (config.REDIS_ENABLED !== "true") return null;
  if (!config.REDIS_URL) {
    throw new Error("REDIS_URL is required when REDIS_ENABLED=true.");
  }

  const cmd = createConnection(config.REDIS_URL, "cmd");
  const pub = createConnection(config.REDIS_URL, "pub");
  const sub = createConnection(config.REDIS_URL, "sub");

  await Promise.all([cmd.connect(), pub.connect(), sub.connect()]);

  const prefix = config.REDIS_KEY_PREFIX;
  let closed = false;

  return {
    prefix,
    enabled: true,
    cmd,
    pub,
    sub,
    key(name: string) {
      return `${prefix}:${name}`;
    },
    isReady() {
      return (
        !closed &&
        cmd.status === "ready" &&
        pub.status === "ready" &&
        sub.status === "ready"
      );
    },
    async close() {
      if (closed) return;
      closed = true;
      await Promise.allSettled([cmd.quit(), pub.quit(), sub.quit()]);
    },
  };
}
