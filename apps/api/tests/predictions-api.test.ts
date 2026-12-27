import { randomUUID } from "node:crypto";
import { Role } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LeaderboardUpdatedEvent } from "@krikbuzz/shared";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config/env.js";
import { createDemoCycle, demoTeams } from "../src/cricket/demo.js";
import { subscribeToLeaderboardUpdates } from "../src/cricket/events.js";
import { simulateOne } from "../src/cricket/service.js";
import { db } from "../src/lib/db.js";
import { hashPassword } from "../src/lib/password.js";
import { issueToken } from "../src/lib/token.js";
import { settleCompletedOver } from "../src/predictions/settlement.js";

const secret = "test-only-predictions-signing-secret-over-32-chars";
const app = createApp(
  parseConfig({
    NODE_ENV: "test",
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    JWT_SECRET: secret,
  }),
);

const createdMatchIds: string[] = [];
const createdUserIds: string[] = [];

async function makeMatch(): Promise<string> {
  const id = `p-${randomUUID().slice(0, 28)}`;
  createdMatchIds.push(id);
  await db.$transaction(async (tx) => {
    await tx.match.create({
      data: {
        id,
        homeTeamId: demoTeams[0].id,
        awayTeamId: demoTeams[1].id,
        venue: "Prediction Oval",
        format: "T20",
      },
    });
    await createDemoCycle(tx, id, 1, demoTeams[0].id, demoTeams[1].id);
  });
  return id;
}

async function makeUser(role: Role, name: string) {
  const passwordHash = await hashPassword("test-only-prediction-passphrase");
  const user = await db.user.create({
    data: {
      email: `pred-${randomUUID()}@example.test`,
      name,
      role,
      passwordHash,
    },
  });
  createdUserIds.push(user.id);
  return { user, token: await issueToken(user.id, secret) };
}

async function removeTestMatch(id: string) {
  const cycles = await db.matchCycle.findMany({
    where: { matchId: id },
    select: { id: true },
  });
  const cycleIds = cycles.map((cycle) => cycle.id);
  const innings = await db.innings.findMany({
    where: { cycleId: { in: cycleIds } },
    select: { id: true },
  });
  const inningsIds = innings.map((entry) => entry.id);
  await db.prediction.deleteMany({ where: { matchId: id } });
  await db.ball.deleteMany({ where: { matchId: id } });
  await db.batterInningsStats.deleteMany({
    where: { inningsId: { in: inningsIds } },
  });
  await db.bowlerInningsStats.deleteMany({
    where: { inningsId: { in: inningsIds } },
  });
  await db.innings.deleteMany({ where: { id: { in: inningsIds } } });
  await db.matchCycle.deleteMany({ where: { id: { in: cycleIds } } });
  await db.match.deleteMany({ where: { id } });
}

let fanA: Awaited<ReturnType<typeof makeUser>>;
let fanB: Awaited<ReturnType<typeof makeUser>>;
let fanC: Awaited<ReturnType<typeof makeUser>>;
let admin: Awaited<ReturnType<typeof makeUser>>;

beforeAll(async () => {
  if (
    !process.env.TEST_DATABASE_URL ||
    process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL
  )
    throw new Error("Prediction tests require the dedicated test database.");
  for (const team of demoTeams) {
    await db.team.upsert({
      where: { id: team.id },
      create: {
        id: team.id,
        name: team.name,
        shortName: team.shortName,
        brandColor: team.brandColor,
      },
      update: {},
    });
    for (const [index, player] of team.players.entries()) {
      await db.player.upsert({
        where: { id: player.id },
        create: { ...player, teamId: team.id, battingOrder: index + 1 },
        update: {},
      });
    }
  }
  fanA = await makeUser(Role.FAN, "Alpha Fan");
  fanB = await makeUser(Role.FAN, "Beta Fan");
  fanC = await makeUser(Role.FAN, "Gamma Fan");
  admin = await makeUser(Role.ADMIN, "Match Admin");
}, 30_000);

afterAll(async () => {
  for (const id of createdMatchIds) await removeTestMatch(id);
  await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await db.$disconnect();
}, 30_000);

describe("predictions API, locking, settlement and leaderboard", () => {
  it("enforces auth, fan role, validation and public match existence", async () => {
    const matchId = await makeMatch();

    const anon = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .send({ innings: 1, over: 0, bucket: "0-5" });
    expect(anon.status).toBe(401);

    const asAdmin = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ innings: 1, over: 0, bucket: "0-5" });
    expect(asAdmin.status).toBe(403);

    const missingMatch = await request(app)
      .post("/api/matches/does-not-exist/predictions")
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 0, bucket: "0-5" });
    expect(missingMatch.status).toBe(404);

    for (const badBody of [
      { innings: 3, over: 0, bucket: "0-5" },
      { innings: 1, over: -1, bucket: "0-5" },
      { innings: 1, over: 20, bucket: "0-5" },
      { innings: 1, over: 1.5, bucket: "0-5" },
      { innings: 1, over: 0, bucket: "0–5" },
      { innings: 1, over: 0, bucket: "12+" },
      { innings: 1, over: 0, bucket: "0-5", userId: fanB.user.id },
    ]) {
      const res = await request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set("Authorization", `Bearer ${fanA.token}`)
        .send(badBody);
      expect(res.status).toBe(400);
    }

    const wrongInnings = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 2, over: 0, bucket: "6-10" });
    expect(wrongInnings.status).toBe(409);
    expect(wrongInnings.body.error.code).toBe("INNINGS_NOT_ACTIVE");
  });

  it("creates a valid prediction using the exact contract and rejects duplicates including concurrent requests", async () => {
    const matchId = await makeMatch();

    const eligibilityBefore = await request(app).get(
      `/api/matches/${matchId}/predictions/eligibility`,
    );
    expect(eligibilityBefore.status).toBe(200);
    expect(eligibilityBefore.body.eligibility).toMatchObject({
      eligible: true,
      cycle: 1,
      innings: 1,
      over: 0,
      displayOver: 1,
      reason: "eligible",
    });

    const created = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 0, bucket: "6-10" });
    expect(created.status).toBe(201);
    expect(created.body.prediction).toMatchObject({
      matchId,
      cycle: 1,
      innings: 1,
      over: 0,
      displayOver: 1,
      bucket: "6-10",
      status: "pending",
      locked: false,
      actualRuns: null,
      actualBucket: null,
      points: null,
    });

    const duplicate = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 0, bucket: "0-5" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe("DUPLICATE_PREDICTION");

    // 5 concurrent submissions by fanB for the same over -> exactly one 201 and four 409.
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post(`/api/matches/${matchId}/predictions`)
          .set("Authorization", `Bearer ${fanB.token}`)
          .send({ innings: 1, over: 0, bucket: "11+" }),
      ),
    );
    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    expect(responses.filter((r) => r.status === 409)).toHaveLength(4);
    expect(
      await db.prediction.count({ where: { matchId, userId: fanB.user.id } }),
    ).toBe(1);
  });

  it("locks over on first legal ball, wide, or no-ball and serializes races with simulation", async () => {
    const legalMatch = await makeMatch();
    await simulateOne(legalMatch, {
      outcome: { batterRuns: 1, extraType: null, dismissal: null },
    });
    const afterLegal = await request(app)
      .post(`/api/matches/${legalMatch}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 0, bucket: "0-5" });
    expect(afterLegal.status).toBe(409);
    expect(afterLegal.body.error.code).toBe("OVER_LOCKED");

    const wideMatch = await makeMatch();
    await simulateOne(wideMatch, {
      outcome: { batterRuns: 0, extraType: "wide", dismissal: null },
    });
    const wideEligibility = await request(app).get(
      `/api/matches/${wideMatch}/predictions/eligibility`,
    );
    expect(wideEligibility.body.eligibility).toMatchObject({
      currentOver: 0,
      currentOverStarted: true,
      over: 1,
      displayOver: 2,
    });
    const afterWide = await request(app)
      .post(`/api/matches/${wideMatch}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 0, bucket: "0-5" });
    expect(afterWide.status).toBe(409);
    expect(afterWide.body.error.code).toBe("OVER_LOCKED");

    const noBallMatch = await makeMatch();
    await simulateOne(noBallMatch, {
      outcome: { batterRuns: 0, extraType: "no_ball", dismissal: null },
    });
    const afterNoBall = await request(app)
      .post(`/api/matches/${noBallMatch}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 0, bucket: "0-5" });
    expect(afterNoBall.status).toBe(409);
    expect(afterNoBall.body.error.code).toBe("OVER_LOCKED");

    // Race simulation starting over 0 against prediction submission for over 0.
    const raceMatch = await makeMatch();
    const [, predRes] = await Promise.all([
      simulateOne(raceMatch, {
        outcome: { batterRuns: 0, extraType: null, dismissal: null },
      }),
      request(app)
        .post(`/api/matches/${raceMatch}/predictions`)
        .set("Authorization", `Bearer ${fanA.token}`)
        .send({ innings: 1, over: 0, bucket: "0-5" }),
    ]);
    // Either prediction won the lock BEFORE the ball committed (201) or AFTER (409).
    expect([201, 409]).toContain(predRes.status);
    if (predRes.status === 201) {
      const saved = await db.prediction.findUniqueOrThrow({
        where: { id: predRes.body.prediction.id },
      });
      const firstBall = await db.ball.findFirstOrThrow({
        where: { matchId: raceMatch, seq: 1 },
      });
      // Both transactions serialize on the match advisory lock. Because PostgreSQL
      // CURRENT_TIMESTAMP reflects transaction BEGIN time rather than lock order,
      // assert durable post-commit invariants instead of a brittle 50ms timestamp window.
      expect(saved.over).toBe(0);
      expect(saved.status).toBe("PENDING");
      expect(firstBall.over).toBe(0);
      expect(await db.prediction.count({ where: { matchId: raceMatch } })).toBe(
        1,
      );
      expect(await db.ball.count({ where: { matchId: raceMatch } })).toBe(1);
    } else {
      expect(predRes.body.error.code).toBe("OVER_LOCKED");
      expect(await db.prediction.count({ where: { matchId: raceMatch } })).toBe(
        0,
      );
    }
  });

  it("includes extras in over totals, settles atomically and idempotently, and emits post-commit events", async () => {
    const matchId = await makeMatch();
    const events: LeaderboardUpdatedEvent[] = [];
    const unsubscribe = subscribeToLeaderboardUpdates((event) => {
      if (event.matchId === matchId) events.push(event);
    });

    try {
      await request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set("Authorization", `Bearer ${fanA.token}`)
        .send({ innings: 1, over: 0, bucket: "6-10" });
      await request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set("Authorization", `Bearer ${fanB.token}`)
        .send({ innings: 1, over: 0, bucket: "0-5" });
      await request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set("Authorization", `Bearer ${fanC.token}`)
        .send({ innings: 1, over: 0, bucket: "11+" });

      // 4 batter runs + 1 wide + 1 no-ball (with 0 batter runs) = 6 total runs -> "6-10"!
      await simulateOne(matchId, {
        outcome: { batterRuns: 4, extraType: null, dismissal: null },
      });
      await simulateOne(matchId, {
        outcome: { batterRuns: 0, extraType: "wide", dismissal: null },
      });
      await simulateOne(matchId, {
        outcome: { batterRuns: 0, extraType: "no_ball", dismissal: null },
      });
      for (let i = 0; i < 4; i++) {
        await simulateOne(matchId, {
          outcome: { batterRuns: 0, extraType: null, dismissal: null },
        });
      }
      // 6th legal ball rolls back -> must NOT settle or emit leaderboard event!
      await expect(
        simulateOne(matchId, {
          outcome: { batterRuns: 0, extraType: null, dismissal: null },
          beforeCommit: () => {
            throw new Error("Simulated rollback");
          },
        }),
      ).rejects.toThrow("Simulated rollback");
      const beforeCommit = await db.prediction.findMany({ where: { matchId } });
      expect(beforeCommit.every((p) => p.status === "PENDING")).toBe(true);
      expect(events).toHaveLength(0);

      // Final legal ball completes over 0 with total 6 runs ("6-10").
      await simulateOne(matchId, {
        outcome: { batterRuns: 0, extraType: null, dismissal: null },
      });
      await new Promise((resolve) => setTimeout(resolve, 25));

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: "leaderboard",
        matchId,
        cycle: 1,
        innings: 1,
        over: 0,
        settledCount: 3,
        voidedCount: 0,
      });

      const histA = await request(app)
        .get(`/api/matches/${matchId}/predictions/me`)
        .set("Authorization", `Bearer ${fanA.token}`);
      expect(histA.status).toBe(200);
      expect(histA.body.predictions[0]).toMatchObject({
        bucket: "6-10",
        status: "settled",
        actualRuns: 6,
        actualBucket: "6-10",
        points: 10,
      });

      // Duplicate & concurrent settlement attempts must be strict no-ops.
      const cycle = await db.matchCycle.findFirstOrThrow({
        where: { matchId },
      });
      const innings = await db.innings.findFirstOrThrow({
        where: { cycleId: cycle.id, number: 1 },
      });
      const dupes = await Promise.all([
        settleCompletedOver({
          matchId,
          cycleId: cycle.id,
          cycleNumber: 1,
          inningsId: innings.id,
          inningsNumber: 1,
          over: 0,
          voidFutureOvers: false,
        }),
        settleCompletedOver({
          matchId,
          cycleId: cycle.id,
          cycleNumber: 1,
          inningsId: innings.id,
          inningsNumber: 1,
          over: 0,
          voidFutureOvers: false,
        }),
      ]);
      expect(dupes.every((d) => d.settledCount === 0 && d.event === null)).toBe(
        true,
      );

      // Verify leaderboard ranking, privacy, and currentUserEntry outside top limit.
      const lbAll = await request(app).get(
        `/api/matches/${matchId}/leaderboard`,
      );
      expect(lbAll.status).toBe(200);
      expect(lbAll.body.scope).toBe("match_cumulative");
      expect(lbAll.body.entries).toHaveLength(3);
      expect(lbAll.body.entries[0]).toMatchObject({
        rank: 1,
        userId: fanA.user.id,
        name: "Alpha Fan",
        totalPoints: 10,
        correctPredictions: 1,
        adjacentPredictions: 0,
        settledPredictions: 1,
      });
      // Shared rank 2 for fanB and fanC (both adjacent = 3 pts), ordered alphabetically.
      expect(lbAll.body.entries[1]).toMatchObject({
        rank: 2,
        name: "Beta Fan",
        totalPoints: 3,
      });
      expect(lbAll.body.entries[2]).toMatchObject({
        rank: 2,
        name: "Gamma Fan",
        totalPoints: 3,
      });
      // Privacy check: no email or passwordHash exposed anywhere.
      const rawJson = JSON.stringify(lbAll.body);
      expect(rawJson).not.toContain("email");
      expect(rawJson).not.toContain("passwordHash");
      expect(rawJson).not.toContain("@example.test");

      const lbLimited = await request(app)
        .get(`/api/matches/${matchId}/leaderboard?limit=1`)
        .set("Authorization", `Bearer ${fanC.token}`);
      expect(lbLimited.body.entries).toHaveLength(1);
      expect(lbLimited.body.currentUserEntry).toMatchObject({
        rank: 2,
        userId: fanC.user.id,
        totalPoints: 3,
      });
    } finally {
      unsubscribe();
    }
  });

  it("settles mid-over all-out innings, voids future overs, isolates cycles, and rejects stale cycle", async () => {
    const matchId = await makeMatch();

    // Predict over 0 (will end mid-over with all-out or chase) and over 2 (will never begin).
    await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 0, bucket: "0-5" });
    await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 2, bucket: "11+" });

    // Stale cycle guard when optional cycle mismatches.
    const staleRes = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${fanB.token}`)
      .send({ innings: 1, over: 0, bucket: "0-5", cycle: 99 });
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.error.code).toBe("STALE_CYCLE");

    // Take 10 wickets in over 1? No, 10 legal balls -> over 1 (index 1) ends mid-over!
    for (let i = 0; i < 10; i++) {
      await simulateOne(matchId, {
        outcome: { batterRuns: 0, extraType: null, dismissal: "bowled" },
      });
    }
    const inn1History = await db.prediction.findMany({
      where: { matchId, userId: fanA.user.id },
      orderBy: { over: "asc" },
    });
    expect(inn1History[0]).toMatchObject({
      over: 0,
      status: "SETTLED",
      actualRuns: 0,
      points: 10,
    });
    expect(inn1History[1]).toMatchObject({
      over: 2,
      status: "VOID",
      actualRuns: null,
      points: null,
    });

    // Now in innings 2 (target = 1). A single 4 completes the chase mid-over and starts cycle 2!
    await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 2, over: 0, bucket: "0-5" });
    await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 2, over: 3, bucket: "11+" });

    const finalBall = await simulateOne(matchId, {
      outcome: { batterRuns: 4, extraType: null, dismissal: null },
    });
    expect(finalBall.matchComplete).toBe(true);

    const matchAfter = await db.match.findUniqueOrThrow({
      where: { id: matchId },
    });
    expect(matchAfter.currentCycleNumber).toBe(2);
    expect(matchAfter.currentInningsNumber).toBe(1);

    // Cycle 1 innings 2 over 0 settled with 4 runs ("0-5" -> 10 pts); over 3 voided.
    const cycle1 = await db.matchCycle.findUniqueOrThrow({
      where: { matchId_number: { matchId, number: 1 } },
    });
    const inn2 = await db.innings.findUniqueOrThrow({
      where: { cycleId_number: { cycleId: cycle1.id, number: 2 } },
    });
    const inn2Preds = await db.prediction.findMany({
      where: { inningsId: inn2.id },
      orderBy: { over: "asc" },
    });
    expect(inn2Preds[0]).toMatchObject({
      over: 0,
      status: "SETTLED",
      actualRuns: 4,
      points: 10,
    });
    expect(inn2Preds[1]).toMatchObject({ over: 3, status: "VOID" });

    // Cycle 2 innings 1 over 0 MUST be eligible again for the same fan!
    const cycle2Pred = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 0, bucket: "6-10", cycle: 2 });
    expect(cycle2Pred.status).toBe(201);
    expect(cycle2Pred.body.prediction.cycle).toBe(2);

    // Private history only returns requesting user's own predictions.
    const fanBHistory = await request(app)
      .get(`/api/matches/${matchId}/predictions/me`)
      .set("Authorization", `Bearer ${fanB.token}`);
    expect(fanBHistory.body.predictions).toHaveLength(0);
  });

  it("handles innings ending cleanly at an exact over boundary", async () => {
    const matchId = await makeMatch();
    await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ innings: 1, over: 19, bucket: "0-5" });

    for (let i = 0; i < 120; i++) {
      await simulateOne(matchId, {
        outcome: { batterRuns: 0, extraType: null, dismissal: null },
      });
    }
    const pred = await db.prediction.findFirstOrThrow({
      where: { matchId, over: 19 },
    });
    expect(pred).toMatchObject({
      status: "SETTLED",
      actualRuns: 0,
      points: 10,
    });
  }, 30_000);
});
