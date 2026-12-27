import { AiWorkload as StoredWorkload } from "@prisma/client";
import type { AppConfig } from "../config/env.js";
import { RollingWindowRateLimiter } from "../chat/rateLimit.js";
import { db } from "../lib/db.js";
import type { RedisAiCoordinator } from "../lib/distributedRateLimit.js";
import { AiProviderError } from "./gemini.js";

export type AiWorkload = "moderation" | "ask" | "summary" | "commentary";

export interface DailyUsageSnapshot {
  requests: number;
  tokens: number;
  errors: number;
}

/**
 * Replaceable daily quota store. PostgreSQL keeps daily free-tier counts across
 * API restarts in this single-instance deployment; Phase 10 can swap in Redis.
 */
export interface DailyQuotaStore {
  getAll(dateKey: string): Promise<Record<AiWorkload, DailyUsageSnapshot>>;
  increment(
    dateKey: string,
    workload: AiWorkload,
    delta: { requests?: number; tokens?: number; errors?: number },
  ): Promise<void>;
}

const WORKLOADS: readonly AiWorkload[] = [
  "moderation",
  "ask",
  "summary",
  "commentary",
];

function toStoredWorkload(workload: AiWorkload): StoredWorkload {
  if (workload === "moderation") return StoredWorkload.MODERATION;
  if (workload === "ask") return StoredWorkload.ASK;
  if (workload === "summary") return StoredWorkload.SUMMARY;
  return StoredWorkload.COMMENTARY;
}

function fromStoredWorkload(workload: StoredWorkload): AiWorkload {
  if (workload === StoredWorkload.MODERATION) return "moderation";
  if (workload === StoredWorkload.ASK) return "ask";
  if (workload === StoredWorkload.SUMMARY) return "summary";
  return "commentary";
}

function emptyDailyMap(): Record<AiWorkload, DailyUsageSnapshot> {
  return {
    moderation: { requests: 0, tokens: 0, errors: 0 },
    ask: { requests: 0, tokens: 0, errors: 0 },
    summary: { requests: 0, tokens: 0, errors: 0 },
    commentary: { requests: 0, tokens: 0, errors: 0 },
  };
}

/** Google AI Studio free-tier RPD quotas reset at midnight Pacific Time. */
export function pacificDateKey(nowMs: number = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
}

export class MemoryDailyQuotaStore implements DailyQuotaStore {
  private readonly days = new Map<
    string,
    Record<AiWorkload, DailyUsageSnapshot>
  >();

  async getAll(
    dateKey: string,
  ): Promise<Record<AiWorkload, DailyUsageSnapshot>> {
    const existing = this.days.get(dateKey);
    if (!existing) return emptyDailyMap();
    return {
      moderation: { ...existing.moderation },
      ask: { ...existing.ask },
      summary: { ...existing.summary },
      commentary: { ...existing.commentary },
    };
  }

  async increment(
    dateKey: string,
    workload: AiWorkload,
    delta: { requests?: number; tokens?: number; errors?: number },
  ): Promise<void> {
    let day = this.days.get(dateKey);
    if (!day) {
      day = emptyDailyMap();
      this.days.set(dateKey, day);
    }
    const target = day[workload];
    target.requests += delta.requests ?? 0;
    target.tokens += delta.tokens ?? 0;
    target.errors += delta.errors ?? 0;
  }
}

export class PostgresDailyQuotaStore implements DailyQuotaStore {
  async getAll(
    dateKey: string,
  ): Promise<Record<AiWorkload, DailyUsageSnapshot>> {
    const map = emptyDailyMap();
    const rows = await db.aiQuotaUsage.findMany({ where: { dateKey } });
    for (const row of rows) {
      map[fromStoredWorkload(row.workload)] = {
        requests: row.requests,
        tokens: row.tokens,
        errors: row.errors,
      };
    }
    return map;
  }

  async increment(
    dateKey: string,
    workload: AiWorkload,
    delta: { requests?: number; tokens?: number; errors?: number },
  ): Promise<void> {
    const stored = toStoredWorkload(workload);
    await db.aiQuotaUsage.upsert({
      where: { dateKey_workload: { dateKey, workload: stored } },
      create: {
        dateKey,
        workload: stored,
        requests: delta.requests ?? 0,
        tokens: delta.tokens ?? 0,
        errors: delta.errors ?? 0,
      },
      update: {
        ...(delta.requests ? { requests: { increment: delta.requests } } : {}),
        ...(delta.tokens ? { tokens: { increment: delta.tokens } } : {}),
        ...(delta.errors ? { errors: { increment: delta.errors } } : {}),
      },
    });
  }
}

export interface QuotaLimits {
  globalRpm: number;
  globalRpd: number;
  maxConcurrent: number;
  cooldownMs: number;
  workloads: Record<AiWorkload, { rpm: number; rpd: number }>;
}

export interface AiMetricsSnapshot {
  dateKey: string;
  cooldownActive: boolean;
  inFlight: number;
  configuredBudgets: QuotaLimits;
  dailyUsed: Record<AiWorkload, DailyUsageSnapshot>;
  globalDailyRequests: number;
  globalDailyTokens: number;
  counters: {
    requestsByWorkload: Record<AiWorkload, number>;
    succeeded: number;
    failed: number;
    rateLimited: number;
    timeouts: number;
    cacheHits: number;
    cacheMisses: number;
    commentaryAi: number;
    commentaryFactual: number;
    summariesAi: number;
    summariesFactual: number;
    commentaryQueueDepth: number;
    avgLatencyMs: number;
  };
}

export class AiQuotaExceededError extends Error {
  constructor(
    readonly workload: AiWorkload,
    readonly retryAfterSeconds: number,
    message = "Free-tier AI quota budget is temporarily reached.",
  ) {
    super(message);
    this.name = "AiQuotaExceededError";
  }
}

/**
 * Shared provider-wide quota manager protecting the zero-cost Gemini API key.
 * Priority: moderation > ask > summary > commentary. Daily counts persist in
 * PostgreSQL (via DailyQuotaStore) so restarting the server never resets usage.
 */
export class AiQuotaManager {
  private readonly globalLimiter: RollingWindowRateLimiter;
  private readonly workloadLimiters: Record<
    AiWorkload,
    RollingWindowRateLimiter
  >;
  private readonly now: () => number;
  private cooldownUntil = 0;
  private inFlight = 0;
  private loadedDateKey: string | null = null;
  private dailyCache: Record<AiWorkload, DailyUsageSnapshot> = emptyDailyMap();
  private latencySamples = 0;
  private latencyTotalMs = 0;

  private readonly counters = {
    requestsByWorkload: {
      moderation: 0,
      ask: 0,
      summary: 0,
      commentary: 0,
    },
    succeeded: 0,
    failed: 0,
    rateLimited: 0,
    timeouts: 0,
    cacheHits: 0,
    cacheMisses: 0,
    commentaryAi: 0,
    commentaryFactual: 0,
    summariesAi: 0,
    summariesFactual: 0,
    commentaryQueueDepth: 0,
  };

  constructor(
    private readonly limits: QuotaLimits,
    private readonly store: DailyQuotaStore = new PostgresDailyQuotaStore(),
    now: () => number = Date.now,
    private readonly coordinator: RedisAiCoordinator | null = null,
  ) {
    this.now = now;
    this.globalLimiter = new RollingWindowRateLimiter({
      limit: limits.globalRpm,
      windowMs: 60_000,
      maxEntries: 1,
      now,
    });
    this.workloadLimiters = {
      moderation: new RollingWindowRateLimiter({
        limit: limits.workloads.moderation.rpm,
        windowMs: 60_000,
        maxEntries: 1,
        now,
      }),
      ask: new RollingWindowRateLimiter({
        limit: limits.workloads.ask.rpm,
        windowMs: 60_000,
        maxEntries: 1,
        now,
      }),
      summary: new RollingWindowRateLimiter({
        limit: limits.workloads.summary.rpm,
        windowMs: 60_000,
        maxEntries: 1,
        now,
      }),
      commentary: new RollingWindowRateLimiter({
        limit: limits.workloads.commentary.rpm,
        windowMs: 60_000,
        maxEntries: 1,
        now,
      }),
    };
  }

  private async ensureDailyLoaded(dateKey: string): Promise<void> {
    if (this.loadedDateKey === dateKey) return;
    this.dailyCache = await this.store.getAll(dateKey);
    this.loadedDateKey = dateKey;
  }

  private totalDailyRequests(): number {
    return WORKLOADS.reduce(
      (sum, key) => sum + this.dailyCache[key].requests,
      0,
    );
  }

  private totalDailyTokens(): number {
    return WORKLOADS.reduce((sum, key) => sum + this.dailyCache[key].tokens, 0);
  }

  async run<T>(
    workload: AiWorkload,
    operation: () => Promise<{
      result: T;
      tokens?: number;
      latencyMs?: number;
    }>,
  ): Promise<T> {
    const current = this.now();
    if (current < this.cooldownUntil) {
      this.counters.rateLimited++;
      throw new AiQuotaExceededError(
        workload,
        Math.max(1, Math.ceil((this.cooldownUntil - current) / 1000)),
        "AI provider is cooling down after a quota response.",
      );
    }

    if (this.coordinator) {
      const distCooldown = await this.coordinator.getCooldownSeconds();
      if (distCooldown > 0) {
        this.counters.rateLimited++;
        throw new AiQuotaExceededError(
          workload,
          distCooldown,
          "AI provider is cooling down across instances after a quota response.",
        );
      }
    }

    const dateKey = pacificDateKey(current);
    // Always re-read durable daily usage in distributed mode so concurrent instances share totals.
    if (this.coordinator) {
      this.dailyCache = await this.store.getAll(dateKey);
      this.loadedDateKey = dateKey;
    } else {
      await this.ensureDailyLoaded(dateKey);
    }

    if (this.inFlight >= this.limits.maxConcurrent) {
      this.counters.rateLimited++;
      throw new AiQuotaExceededError(
        workload,
        2,
        "AI provider is busy handling other requests.",
      );
    }

    const workloadLimit = this.limits.workloads[workload];
    if (
      this.dailyCache[workload].requests >= workloadLimit.rpd ||
      this.totalDailyRequests() >= this.limits.globalRpd
    ) {
      this.counters.rateLimited++;
      throw new AiQuotaExceededError(
        workload,
        60,
        "Daily free-tier AI budget has been reached.",
      );
    }

    // Reserve global headroom for higher-priority interactive workloads.
    if (
      (workload === "commentary" || workload === "summary") &&
      this.totalDailyRequests() >= Math.floor(this.limits.globalRpd * 0.85)
    ) {
      this.counters.rateLimited++;
      throw new AiQuotaExceededError(
        workload,
        60,
        "Remaining daily AI budget is reserved for interactive features.",
      );
    }

    if (this.coordinator) {
      const distRpm = await this.coordinator.checkRpm(workload);
      if (!distRpm.allowed) {
        this.counters.rateLimited++;
        throw new AiQuotaExceededError(workload, distRpm.retryAfterSeconds);
      }
    } else {
      const wRpm = this.workloadLimiters[workload].consume(workload);
      if (!wRpm.allowed) {
        this.counters.rateLimited++;
        throw new AiQuotaExceededError(workload, wRpm.retryAfterSeconds);
      }
      const gRpm = this.globalLimiter.consume("global");
      if (!gRpm.allowed) {
        this.counters.rateLimited++;
        throw new AiQuotaExceededError(workload, gRpm.retryAfterSeconds);
      }
    }

    let slotToken: string | null = null;
    if (this.coordinator) {
      slotToken = await this.coordinator.acquireSlot(25_000);
      if (!slotToken) {
        this.counters.rateLimited++;
        throw new AiQuotaExceededError(
          workload,
          2,
          "AI provider concurrency budget is currently in use.",
        );
      }
    }

    // Charge request budget immediately before network call (counts failed attempts too).
    this.inFlight++;
    this.counters.requestsByWorkload[workload]++;
    this.dailyCache[workload].requests++;
    await this.store.increment(dateKey, workload, { requests: 1 });

    try {
      const outcome = await operation();
      this.counters.succeeded++;
      if (outcome.tokens && outcome.tokens > 0) {
        this.dailyCache[workload].tokens += outcome.tokens;
        await this.store.increment(dateKey, workload, {
          tokens: outcome.tokens,
        });
      }
      if (outcome.latencyMs !== undefined) {
        this.latencySamples++;
        this.latencyTotalMs += outcome.latencyMs;
      }
      return outcome.result;
    } catch (error) {
      this.counters.failed++;
      this.dailyCache[workload].errors++;
      await this.store.increment(dateKey, workload, { errors: 1 });
      if (error instanceof AiProviderError) {
        if (error.code === "QUOTA_EXCEEDED") {
          this.cooldownUntil = this.now() + this.limits.cooldownMs;
          await this.coordinator?.setCooldown(this.limits.cooldownMs);
          this.counters.rateLimited++;
        } else if (error.code === "TIMEOUT") {
          this.counters.timeouts++;
        }
      }
      throw error;
    } finally {
      this.inFlight--;
      if (slotToken && this.coordinator) {
        await this.coordinator.releaseSlot(slotToken);
      }
    }
  }

  recordCacheHit(): void {
    this.counters.cacheHits++;
  }
  recordCacheMiss(): void {
    this.counters.cacheMisses++;
  }
  recordCommentary(source: "ai" | "factual"): void {
    if (source === "ai") this.counters.commentaryAi++;
    else this.counters.commentaryFactual++;
  }
  recordSummary(source: "ai" | "factual"): void {
    if (source === "ai") this.counters.summariesAi++;
    else this.counters.summariesFactual++;
  }
  setCommentaryQueueDepth(depth: number): void {
    this.counters.commentaryQueueDepth = depth;
  }

  async getMetrics(): Promise<AiMetricsSnapshot> {
    const dateKey = pacificDateKey(this.now());
    await this.ensureDailyLoaded(dateKey);
    return {
      dateKey,
      cooldownActive: this.now() < this.cooldownUntil,
      inFlight: this.inFlight,
      configuredBudgets: this.limits,
      dailyUsed: {
        moderation: { ...this.dailyCache.moderation },
        ask: { ...this.dailyCache.ask },
        summary: { ...this.dailyCache.summary },
        commentary: { ...this.dailyCache.commentary },
      },
      globalDailyRequests: this.totalDailyRequests(),
      globalDailyTokens: this.totalDailyTokens(),
      counters: {
        ...this.counters,
        requestsByWorkload: { ...this.counters.requestsByWorkload },
        avgLatencyMs:
          this.latencySamples > 0
            ? Math.round(this.latencyTotalMs / this.latencySamples)
            : 0,
      },
    };
  }
}

export function quotaLimitsFromConfig(config: AppConfig): QuotaLimits {
  return {
    globalRpm: config.AI_GLOBAL_RPM,
    globalRpd: config.AI_GLOBAL_RPD,
    maxConcurrent: config.AI_MAX_CONCURRENT,
    cooldownMs: config.AI_COOLDOWN_MS,
    workloads: {
      moderation: {
        rpm: config.AI_MODERATION_RPM,
        rpd: config.AI_MODERATION_RPD,
      },
      ask: { rpm: config.AI_ASK_RPM, rpd: config.AI_ASK_RPD },
      summary: { rpm: config.AI_SUMMARY_RPM, rpd: config.AI_SUMMARY_RPD },
      commentary: {
        rpm: config.AI_COMMENTARY_RPM,
        rpd: config.AI_COMMENTARY_RPD,
      },
    },
  };
}
