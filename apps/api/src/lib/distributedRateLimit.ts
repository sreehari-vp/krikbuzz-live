import { randomUUID } from "node:crypto";
import type { RateLimitDecision } from "../chat/rateLimit.js";
import {
  ACQUIRE_SLOT_LUA,
  ROLLING_RATE_LIMIT_LUA,
  type RedisClients,
} from "./redis.js";

export interface AsyncRateLimiter {
  consume(key: string): Promise<RateLimitDecision>;
}

/**
 * Atomic Redis sorted-set rolling-window rate limiter shared across all API
 * instances. Fails closed when Redis is unreachable so distributed limits
 * cannot be silently bypassed during an outage.
 */
export class RedisRollingRateLimiter implements AsyncRateLimiter {
  constructor(
    private readonly redis: RedisClients,
    private readonly scope: string,
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  async consume(subject: string): Promise<RateLimitDecision> {
    const key = this.redis.key(`rl:${this.scope}:${subject}`);
    const now = Date.now();
    const member = `${now}:${randomUUID()}`;
    try {
      const raw = (await this.redis.cmd.eval(
        ROLLING_RATE_LIMIT_LUA,
        1,
        key,
        String(now),
        String(this.windowMs),
        String(this.limit),
        member,
      )) as [number, number, number];
      const allowed = Number(raw[0]) === 1;
      const remaining = Number(raw[1] ?? 0);
      const retryAfterMs = Number(raw[2] ?? this.windowMs);
      return {
        allowed,
        remaining,
        retryAfterSeconds: allowed
          ? 0
          : Math.max(1, Math.ceil(retryAfterMs / 1000)),
      };
    } catch {
      // Fail closed in distributed mode when Redis is unavailable.
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: 5,
      };
    }
  }
}

/**
 * Shared Redis coordinator for AI provider RPM, cooldown, expiring concurrency
 * slots, and job claim deduplication across multiple backend instances.
 */
export class RedisAiCoordinator {
  private readonly globalRpmLimiter: RedisRollingRateLimiter;
  private readonly workloadRpmLimiters: Record<string, RedisRollingRateLimiter>;
  private readonly cooldownKey: string;
  private readonly activeKey: string;

  constructor(
    private readonly redis: RedisClients,
    limits: {
      globalRpm: number;
      maxConcurrent: number;
      cooldownMs: number;
      workloads: Record<string, { rpm: number }>;
    },
  ) {
    this.maxConcurrent = limits.maxConcurrent;
    this.cooldownMs = limits.cooldownMs;
    this.cooldownKey = redis.key("ai:cooldown");
    this.activeKey = redis.key("ai:active");
    this.globalRpmLimiter = new RedisRollingRateLimiter(
      redis,
      "ai:global",
      limits.globalRpm,
      60_000,
    );
    this.workloadRpmLimiters = Object.fromEntries(
      Object.entries(limits.workloads).map(([name, cfg]) => [
        name,
        new RedisRollingRateLimiter(redis, `ai:${name}`, cfg.rpm, 60_000),
      ]),
    );
  }

  private readonly maxConcurrent: number;
  private readonly cooldownMs: number;

  async getCooldownSeconds(): Promise<number> {
    try {
      const pttl = await this.redis.cmd.pttl(this.cooldownKey);
      return pttl > 0 ? Math.max(1, Math.ceil(pttl / 1000)) : 0;
    } catch {
      return 5;
    }
  }

  async setCooldown(ms: number = this.cooldownMs): Promise<void> {
    try {
      await this.redis.cmd.set(this.cooldownKey, "1", "PX", ms);
    } catch {
      /* fail closed handled by local cooldown too */
    }
  }

  async checkRpm(workload: string): Promise<RateLimitDecision> {
    const w = this.workloadRpmLimiters[workload];
    if (w) {
      const decision = await w.consume(workload);
      if (!decision.allowed) return decision;
    }
    return this.globalRpmLimiter.consume("global");
  }

  /**
   * Acquires an expiring concurrency lease in a sorted set so crashed workers
   * automatically release their slot after leaseMs.
   */
  async acquireSlot(leaseMs = 25_000): Promise<string | null> {
    const token = randomUUID();
    const now = Date.now();
    try {
      const ok = await this.redis.cmd.eval(
        ACQUIRE_SLOT_LUA,
        1,
        this.activeKey,
        String(now),
        String(now + leaseMs),
        String(this.maxConcurrent),
        token,
      );
      return Number(ok) === 1 ? token : null;
    } catch {
      return null;
    }
  }

  async releaseSlot(token: string): Promise<void> {
    try {
      await this.redis.cmd.zrem(this.activeKey, token);
    } catch {
      /* lease expires automatically */
    }
  }

  /**
   * Atomic job claim (SET NX PX) to prevent duplicate AI commentary/summary/push
   * execution across multiple backend instances before external API calls run.
   */
  async claimJob(jobKey: string, ttlMs = 60_000): Promise<boolean> {
    try {
      const ok = await this.redis.cmd.set(
        this.redis.key(`job:${jobKey}`),
        "1",
        "PX",
        ttlMs,
        "NX",
      );
      return ok === "OK";
    } catch {
      return false;
    }
  }
}
