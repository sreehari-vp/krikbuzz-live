import {
  CHAT_RATE_LIMIT_MAX,
  CHAT_RATE_LIMIT_WINDOW_MS,
} from "@krikbuzz/shared";

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Replaceable rate-limiter interface. Phase 7 uses a bounded in-process rolling
 * window (single API instance); Phase 10 can swap in a Redis atomic sorted-set
 * implementation without changing chat routes.
 */
export interface ChatRateLimiter {
  consume(userId: string): RateLimitDecision | Promise<RateLimitDecision>;
}

export interface RollingWindowOptions {
  limit?: number;
  windowMs?: number;
  maxEntries?: number;
  now?: () => number;
}

export class RollingWindowRateLimiter implements ChatRateLimiter {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: RollingWindowOptions = {}) {
    this.limit = options.limit ?? CHAT_RATE_LIMIT_MAX;
    this.windowMs = options.windowMs ?? CHAT_RATE_LIMIT_WINDOW_MS;
    this.maxEntries = options.maxEntries ?? 10_000;
    this.now = options.now ?? Date.now;
  }

  consume(userId: string): RateLimitDecision {
    const current = this.now();
    const cutoff = current - this.windowMs;
    const existing = this.buckets.get(userId);
    const active = existing
      ? existing.filter((timestamp) => timestamp > cutoff)
      : [];

    if (active.length >= this.limit) {
      this.buckets.set(userId, active);
      const oldest = active[0]!;
      const retryAfterMs = Math.max(1, oldest + this.windowMs - current);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    active.push(current);
    // Refresh insertion order for simple bounded eviction.
    this.buckets.delete(userId);
    this.buckets.set(userId, active);

    if (this.buckets.size > this.maxEntries) {
      this.prune(cutoff);
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.limit - active.length),
      retryAfterSeconds: 0,
    };
  }

  private prune(cutoff: number): void {
    for (const [key, timestamps] of this.buckets) {
      const latest = timestamps.at(-1);
      if (latest === undefined || latest <= cutoff) {
        this.buckets.delete(key);
      }
      if (this.buckets.size <= this.maxEntries) return;
    }
    while (this.buckets.size > this.maxEntries) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey === undefined) break;
      this.buckets.delete(oldestKey);
    }
  }
}
