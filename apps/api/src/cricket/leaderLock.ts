import { randomUUID } from "node:crypto";
import {
  RELEASE_LOCK_LUA,
  RENEW_LOCK_LUA,
  type RedisClients,
} from "../lib/redis.js";

export interface LeaderLock {
  readonly isLeader: boolean;
  readonly token: string;
  tryAcquire(): Promise<boolean>;
  renew(): Promise<boolean>;
  release(): Promise<void>;
}

/** Single-instance compatibility lock when Redis is explicitly disabled. */
export class LocalLeaderLock implements LeaderLock {
  readonly token = "local";
  private held = false;
  get isLeader(): boolean {
    return this.held;
  }
  async tryAcquire(): Promise<boolean> {
    this.held = true;
    return true;
  }
  async renew(): Promise<boolean> {
    return this.held;
  }
  async release(): Promise<void> {
    this.held = false;
  }
}

/**
 * Redis-backed distributed lease lock for simulator/worker leadership.
 * Uses SET NX PX for atomic acquisition and Lua owner-checked scripts for
 * renewal and release so a slow or crashed instance can never drop another
 * instance's active lock.
 */
export class RedisLeaderLock implements LeaderLock {
  readonly key: string;
  readonly token: string;
  private held = false;

  constructor(
    private readonly redis: RedisClients,
    lockName: string,
    instanceId: string,
    private readonly ttlMs: number,
  ) {
    this.key = redis.key(`lock:${lockName}`);
    this.token = `${instanceId}:${randomUUID()}`;
  }

  get isLeader(): boolean {
    return this.held;
  }

  async tryAcquire(): Promise<boolean> {
    try {
      const ok = await this.redis.cmd.set(
        this.key,
        this.token,
        "PX",
        this.ttlMs,
        "NX",
      );
      this.held = ok === "OK";
      return this.held;
    } catch {
      this.held = false;
      return false;
    }
  }

  async renew(): Promise<boolean> {
    try {
      const res = await this.redis.cmd.eval(
        RENEW_LOCK_LUA,
        1,
        this.key,
        this.token,
        String(this.ttlMs),
      );
      this.held = Number(res) === 1;
      return this.held;
    } catch {
      // Fail closed on Redis errors so two leaders never run simultaneously.
      this.held = false;
      return false;
    }
  }

  async release(): Promise<void> {
    if (!this.held) return;
    this.held = false;
    try {
      await this.redis.cmd.eval(RELEASE_LOCK_LUA, 1, this.key, this.token);
    } catch {
      // Lease TTL will expire automatically if Redis is unreachable.
    }
  }
}
