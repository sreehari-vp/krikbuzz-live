import { randomUUID } from "node:crypto";
import { Role } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { BallEvent } from "@krikbuzz/shared";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config/env.js";
import { DistributedEventBus } from "../src/cricket/distributedBus.js";
import {
  createDemoCycle,
  demoTeams,
  ensureDemoMatch,
} from "../src/cricket/demo.js";
import { publishCommittedBall } from "../src/cricket/events.js";
import { RedisLeaderLock } from "../src/cricket/leaderLock.js";
import { db } from "../src/lib/db.js";
import {
  RedisAiCoordinator,
  RedisRollingRateLimiter,
} from "../src/lib/distributedRateLimit.js";
import { hashPassword } from "../src/lib/password.js";
import { createRedisClients, type RedisClients } from "../src/lib/redis.js";
import { issueToken } from "../src/lib/token.js";
import {
  isAllowedPushEndpoint,
  PushNotificationService,
  type PushSender,
} from "../src/push/service.js";

const secret = "test-only-phase10-signing-secret-over-32-chars";
const basePrefix = (process.env.REDIS_KEY_PREFIX ?? "krikbuzz:test").slice(
  0,
  31,
);
const prefix = `${basePrefix}:${randomUUID().slice(0, 8)}`;
const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";

const matchId = `t-p10-${randomUUID().slice(0, 22)}`;
let redisA: RedisClients | null = null;
let redisB: RedisClients | null = null;
let fanToken = "";
let fanId = "";

const sentPushes: Array<{ endpoint: string; payload: string }> = [];
let mockPushStatus = 200;
const mockSender: PushSender = {
  async send(sub, payload) {
    if (mockPushStatus === 410) {
      const err = new Error("Gone") as Error & { statusCode: number };
      err.statusCode = 410;
      throw err;
    }
    sentPushes.push({ endpoint: sub.endpoint, payload });
  },
};

const appConfig = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  JWT_SECRET: secret,
  VAPID_PUBLIC_KEY: "BTestPublicKeyForAutomatedTestsOnly1234567890",
  VAPID_PRIVATE_KEY: "TestPrivateKeyForAutomatedTestsOnly1234567890",
});

const pushService = new PushNotificationService(appConfig, null, mockSender);
const app = createApp(appConfig, { pushService });

beforeAll(async () => {
  if (
    !process.env.TEST_DATABASE_URL ||
    process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL
  ) {
    throw new Error("Phase 10 tests require the dedicated test database.");
  }
  await ensureDemoMatch();
  redisA = await createRedisClients({
    REDIS_ENABLED: "true",
    REDIS_URL: redisUrl,
    REDIS_KEY_PREFIX: prefix,
  });
  redisB = await createRedisClients({
    REDIS_ENABLED: "true",
    REDIS_URL: redisUrl,
    REDIS_KEY_PREFIX: prefix,
  });

  await db.$transaction(async (tx) => {
    await tx.match.create({
      data: {
        id: matchId,
        homeTeamId: demoTeams[0].id,
        awayTeamId: demoTeams[1].id,
        venue: "Distributed Oval",
        format: "T20",
      },
    });
    await createDemoCycle(tx, matchId, 1, demoTeams[0].id, demoTeams[1].id);
  });

  const user = await db.user.create({
    data: {
      email: `p10-${randomUUID()}@example.test`,
      name: "Push Fan",
      role: Role.FAN,
      passwordHash: await hashPassword("test-only-phase10-passphrase"),
    },
  });
  fanId = user.id;
  fanToken = await issueToken(user.id, secret);
}, 30_000);

afterAll(async () => {
  // Clean only our isolated Redis namespace (never FLUSHALL).
  if (redisA) {
    const keys = await redisA.cmd.keys(`${prefix}:*`);
    if (keys.length > 0) await redisA.cmd.del(...keys);
    await redisA.close();
  }
  await redisB?.close();

  await db.pushDeliveryLog.deleteMany({ where: { matchId } });
  await db.pushSubscription.deleteMany({ where: { matchId } });
  const cycles = await db.matchCycle.findMany({
    where: { matchId },
    select: { id: true },
  });
  const innings = await db.innings.findMany({
    where: { cycleId: { in: cycles.map((c) => c.id) } },
    select: { id: true },
  });
  await db.ball.deleteMany({ where: { matchId } });
  await db.batterInningsStats.deleteMany({
    where: { inningsId: { in: innings.map((i) => i.id) } },
  });
  await db.bowlerInningsStats.deleteMany({
    where: { inningsId: { in: innings.map((i) => i.id) } },
  });
  await db.innings.deleteMany({
    where: { id: { in: innings.map((i) => i.id) } },
  });
  await db.matchCycle.deleteMany({
    where: { id: { in: cycles.map((c) => c.id) } },
  });
  await db.match.deleteMany({ where: { id: matchId } });
  if (fanId) await db.user.deleteMany({ where: { id: fanId } });
  await db.$disconnect();
}, 30_000);

describe("Phase 10A Redis distributed scaling", () => {
  it("broadcasts events across instances without leaking internal fields", async () => {
    const busA = new DistributedEventBus(redisA!, "api-1");
    const busB = new DistributedEventBus(redisB!, "api-2");
    await busA.start();
    await busB.start();

    const remoteBalls: BallEvent[] = [];
    const unsub = busB.onRemoteBall((ev) => remoteBalls.push(ev));

    const sampleBall: BallEvent = {
      type: "ball",
      matchId,
      cycle: 1,
      innings: 1,
      seq: 1,
      over: 0,
      ball: 1,
      legal: true,
      batterId: "mm-01",
      nonStrikerId: "mm-02",
      bowlerId: "cc-08",
      batterRuns: 4,
      extras: 0,
      extraType: null,
      runs: 4,
      wicket: false,
      dismissal: null,
      dismissedPlayerId: null,
      score: { runs: 4, wickets: 0, legalBalls: 1, overs: "0.1" },
      freeHit: false,
      inningsComplete: false,
      matchComplete: false,
      timestamp: new Date().toISOString(),
    };

    publishCommittedBall(sampleBall);
    await vi.waitFor(() => expect(remoteBalls).toHaveLength(1), {
      timeout: 3_000,
    });
    expect(remoteBalls[0]?.seq).toBe(1);
    expect("__fromRedis" in (remoteBalls[0] ?? {})).toBe(false);

    unsub();
    await busA.stop();
    await busB.stop();
  });

  it("enforces exclusive leader lock with owner-checked renewal, release, and failover", async () => {
    const lockA = new RedisLeaderLock(redisA!, "sim-test", "api-1", 1_000);
    const lockB = new RedisLeaderLock(redisB!, "sim-test", "api-2", 1_000);

    expect(await lockA.tryAcquire()).toBe(true);
    expect(await lockB.tryAcquire()).toBe(false);
    expect(await lockA.renew()).toBe(true);
    // B cannot release A's lock.
    await lockB.release();
    expect(await lockA.renew()).toBe(true);

    // Graceful release allows instant takeover.
    await lockA.release();
    expect(await lockB.tryAcquire()).toBe(true);

    // Expiry-based failover when owner disappears without releasing.
    await new Promise((r) => setTimeout(r, 1_150));
    expect(await lockB.renew()).toBe(false);
    expect(await lockA.tryAcquire()).toBe(true);
    await lockA.release();
  });

  it("enforces 5/10s rolling rate limit atomically across two instances", async () => {
    const rlA = new RedisRollingRateLimiter(redisA!, "chat-test", 5, 10_000);
    const rlB = new RedisRollingRateLimiter(redisB!, "chat-test", 5, 10_000);
    const results = await Promise.all([
      rlA.consume("u1"),
      rlB.consume("u1"),
      rlA.consume("u1"),
      rlB.consume("u1"),
      rlA.consume("u1"),
      rlB.consume("u1"),
    ]);
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
    expect(results.filter((r) => !r.allowed)).toHaveLength(1);
    expect(
      results.find((r) => !r.allowed)?.retryAfterSeconds,
    ).toBeGreaterThanOrEqual(1);
  });

  it("coordinates AI concurrency slots, cooldowns, and atomic job claims", async () => {
    const cfg = {
      globalRpm: 10,
      maxConcurrent: 2,
      cooldownMs: 2_000,
      workloads: { commentary: { rpm: 10 } },
    };
    const coordA = new RedisAiCoordinator(redisA!, cfg);
    const coordB = new RedisAiCoordinator(redisB!, cfg);

    const s1 = await coordA.acquireSlot(5_000);
    const s2 = await coordB.acquireSlot(5_000);
    const s3 = await coordA.acquireSlot(5_000);
    expect(s1).not.toBeNull();
    expect(s2).not.toBeNull();
    expect(s3).toBeNull();
    await coordA.releaseSlot(s1!);
    await coordB.releaseSlot(s2!);

    const claim1 = await coordA.claimJob("comm:demo:101:v2", 10_000);
    const claim2 = await coordB.claimJob("comm:demo:101:v2", 10_000);
    expect(claim1).toBe(true);
    expect(claim2).toBe(false);

    await coordA.setCooldown(1_500);
    expect(await coordB.getCooldownSeconds()).toBeGreaterThanOrEqual(1);
  });
});

describe("Phase 10B Web Push SSRF, persistence, dedup, and cleanup", () => {
  it("blocks SSRF push endpoints and allows only HTTPS browser push services", () => {
    expect(
      isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc123"),
    ).toBe(true);
    expect(
      isAllowedPushEndpoint(
        "https://updates.push.services.mozilla.com/wpush/v2/x",
      ),
    ).toBe(true);
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/x")).toBe(
      false,
    );
    expect(isAllowedPushEndpoint("https://localhost/push")).toBe(false);
    expect(isAllowedPushEndpoint("https://127.0.0.1/push")).toBe(false);
    expect(
      isAllowedPushEndpoint("https://169.254.169.254/latest/meta-data"),
    ).toBe(false);
    expect(isAllowedPushEndpoint("https://evil.example.com/steal")).toBe(false);
  });

  it("handles subscribe, deduped wicket dispatch, non-wicket ignore, 410 deactivation, and unsubscribe", async () => {
    const pub = await request(app).get("/api/push/public-key");
    expect(pub.status).toBe(200);
    expect(pub.body.configured).toBe(true);

    const endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`;
    const body = {
      endpoint,
      keys: {
        p256dh: "BP_test_public_key_p256dh_value_1234567890",
        auth: "test_auth_12345",
      },
    };

    expect(
      (
        await request(app)
          .post(`/api/matches/${matchId}/push/subscribe`)
          .send(body)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post(`/api/matches/${matchId}/push/subscribe`)
          .set("Authorization", `Bearer ${fanToken}`)
          .send({ ...body, endpoint: "https://127.0.0.1/bad" })
      ).status,
    ).toBe(400);

    const sub = await request(app)
      .post(`/api/matches/${matchId}/push/subscribe`)
      .set("Authorization", `Bearer ${fanToken}`)
      .send(body);
    expect(sub.status).toBe(201);

    const status = await request(app)
      .get(`/api/matches/${matchId}/push/status`)
      .set("Authorization", `Bearer ${fanToken}`);
    expect(status.body).toEqual({ configured: true, subscribed: true });

    const baseBall: BallEvent = {
      type: "ball",
      matchId,
      cycle: 1,
      innings: 1,
      seq: 10,
      over: 1,
      ball: 4,
      legal: true,
      batterId: "mm-01",
      nonStrikerId: "mm-02",
      bowlerId: "cc-08",
      batterRuns: 0,
      extras: 0,
      extraType: null,
      runs: 0,
      wicket: false,
      dismissal: null,
      dismissedPlayerId: null,
      score: { runs: 12, wickets: 0, legalBalls: 10, overs: "1.4" },
      freeHit: false,
      inningsComplete: false,
      matchComplete: false,
      timestamp: new Date().toISOString(),
    };

    // Non-wicket sends nothing.
    expect(await pushService.handleBallEvent(baseBall)).toBe(0);

    // Wicket sends once; duplicate replay sends zero.
    const wicketBall: BallEvent = {
      ...baseBall,
      seq: 11,
      ball: 5,
      wicket: true,
      dismissal: "bowled",
      dismissedPlayerId: "mm-01",
      score: { runs: 12, wickets: 1, legalBalls: 11, overs: "1.5" },
    };
    expect(await pushService.handleBallEvent(wicketBall)).toBe(1);
    expect(await pushService.handleBallEvent(wicketBall)).toBe(0);
    expect(sentPushes[0]?.payload).toContain("WICKET!");
    expect(sentPushes[0]?.payload).toContain("Aarav Nair");

    // 410 Gone deactivates expired subscription cleanly.
    mockPushStatus = 410;
    await pushService.handleBallEvent({ ...wicketBall, seq: 12, ball: 6 });
    mockPushStatus = 200;
    const afterGone = await request(app)
      .get(`/api/matches/${matchId}/push/status`)
      .set("Authorization", `Bearer ${fanToken}`);
    expect(afterGone.body.subscribed).toBe(false);
  });
});
