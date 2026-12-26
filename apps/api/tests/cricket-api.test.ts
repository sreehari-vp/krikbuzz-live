import { randomUUID } from "node:crypto";
import { Role } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config/env.js";
import {
  createDemoCycle,
  demoTeams,
  ensureDemoMatch,
} from "../src/cricket/demo.js";
import { subscribeToBalls } from "../src/cricket/events.js";
import { simulateOne } from "../src/cricket/service.js";
import { db } from "../src/lib/db.js";
import { hashPassword } from "../src/lib/password.js";
import { issueToken } from "../src/lib/token.js";

const secret = "test-only-cricket-signing-secret-over-32-characters";
const app = createApp(
  parseConfig({
    NODE_ENV: "test",
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    JWT_SECRET: secret,
  }),
);
const matchId = `t-${randomUUID().slice(0, 30)}`;
const cycleMatchId = `t-${randomUUID().slice(0, 30)}`;
const testUserIds: string[] = [];
let adminToken = "";
let fanToken = "";

async function createTestMatch(id: string) {
  await db.$transaction(async (tx) => {
    await tx.match.create({
      data: {
        id,
        homeTeamId: demoTeams[0].id,
        awayTeamId: demoTeams[1].id,
        venue: "Test Oval",
        format: "T20",
      },
    });
    await createDemoCycle(tx, id, 1, demoTeams[0].id, demoTeams[1].id);
  });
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

beforeAll(async () => {
  if (
    !process.env.TEST_DATABASE_URL ||
    process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL
  )
    throw new Error("Cricket tests require the dedicated test database.");
  await ensureDemoMatch();
  await createTestMatch(matchId);
  await createTestMatch(cycleMatchId);
  const passwordHash = await hashPassword("test-only-cricket-passphrase");
  for (const role of [Role.FAN, Role.ADMIN]) {
    const user = await db.user.create({
      data: {
        email: `cricket-${randomUUID()}@example.test`,
        name: `Test ${role}`,
        role,
        passwordHash,
      },
    });
    testUserIds.push(user.id);
    const token = await issueToken(user.id, secret);
    if (role === Role.ADMIN) adminToken = token;
    else fanToken = token;
  }
}, 30_000);

afterAll(async () => {
  await removeTestMatch(matchId);
  await removeTestMatch(cycleMatchId);
  await db.user.deleteMany({ where: { id: { in: testUserIds } } });
  await db.$disconnect();
}, 30_000);

describe("persistent cricket API", () => {
  it("seeds the stable demo idempotently without resetting progress", async () => {
    const before = await db.match.findUniqueOrThrow({ where: { id: "demo" } });
    await ensureDemoMatch();
    await ensureDemoMatch();
    const after = await db.match.findUniqueOrThrow({ where: { id: "demo" } });
    expect(after.latestSeq).toBe(before.latestSeq);
    expect(await db.team.count()).toBe(2);
    expect(await db.player.count()).toBe(22);
  });

  it("lists demo and provides a detailed persisted scorecard", async () => {
    const list = await request(app).get("/api/matches");
    expect(list.status).toBe(200);
    expect(list.body.matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "demo", format: "T20", status: "live" }),
      ]),
    );
    const detail = await request(app).get(`/api/matches/${matchId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.match).toMatchObject({
      id: matchId,
      cycle: 1,
      innings: 1,
      latestSeq: 0,
      score: { runs: 0, wickets: 0, legalBalls: 0, overs: "0.0" },
      inningsScores: [
        {
          number: 1,
          battingTeamId: demoTeams[0].id,
          score: { runs: 0, wickets: 0, legalBalls: 0, overs: "0.0" },
        },
      ],
    });
    expect(detail.body.match.inningsDetails[0].batting).toHaveLength(2);
    expect(detail.body.match.inningsDetails[0].bowling).toHaveLength(1);
  });

  it("persists an atomic ball, score, player stats and committed event", async () => {
    const received: number[] = [];
    const unsubscribe = subscribeToBalls((event) => received.push(event.seq));
    const event = await simulateOne(matchId, {
      outcome: { batterRuns: 4, extraType: null, dismissal: null },
    });
    await vi.waitFor(() => expect(received).toContain(event.seq));
    unsubscribe();
    expect(event).toMatchObject({
      type: "ball",
      matchId,
      cycle: 1,
      innings: 1,
      seq: 1,
      batterRuns: 4,
      score: { runs: 4, wickets: 0, legalBalls: 1, overs: "0.1" },
    });
    const innings = await db.innings.findFirstOrThrow({
      where: { cycle: { matchId }, number: 1 },
      include: { battingStats: true, bowlingStats: true },
    });
    expect(innings.runs).toBe(4);
    expect(
      innings.battingStats.find((line) => line.playerId === event.batterId)
        ?.fours,
    ).toBe(1);
    expect(
      innings.bowlingStats.find((line) => line.playerId === event.bowlerId)
        ?.runsConceded,
    ).toBe(4);
    expect(await db.ball.count({ where: { matchId } })).toBe(1);
  });

  it("returns ordered balls strictly after since and validates inputs", async () => {
    await simulateOne(matchId, {
      outcome: { batterRuns: 1, extraType: null, dismissal: null },
    });
    const history = await request(app).get(
      `/api/matches/${matchId}/balls?since=1`,
    );
    expect(history.status).toBe(200);
    expect(Object.keys(history.body)).toEqual(["balls"]);
    expect(history.body.balls.map((ball: { seq: number }) => ball.seq)).toEqual(
      [2],
    );
    expect(
      (await request(app).get(`/api/matches/${matchId}/balls?since=2`)).body,
    ).toEqual({ balls: [] });
    for (const since of ["-1", "1.5", "abc", "9007199254740992"]) {
      expect(
        (await request(app).get(`/api/matches/${matchId}/balls?since=${since}`))
          .status,
      ).toBe(400);
    }
    expect((await request(app).get("/api/matches/unknown/balls")).status).toBe(
      404,
    );
    expect((await request(app).get("/api/matches/unknown")).status).toBe(404);
  });

  it("rejects anonymous and fan controls, and permits one bodyless admin delivery", async () => {
    expect(
      (await request(app).post(`/api/matches/${matchId}/simulate`)).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post(`/api/matches/${matchId}/simulate`)
          .set("Authorization", `Bearer ${fanToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/matches/${matchId}/simulate`)
          .set("Authorization", `Bearer ${adminToken}`)
          .send({ runs: 6 })
      ).status,
    ).toBe(400);
    const success = await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(success.status).toBe(200);
    expect(success.body.ball.seq).toBe(3);
    expect(
      (
        await request(app)
          .post("/api/matches/unknown/simulate")
          .set("Authorization", `Bearer ${adminToken}`)
      ).status,
    ).toBe(404);
  });

  it("rolls back an injected failure after staging the ball and stats", async () => {
    const before = await db.match.findUniqueOrThrow({ where: { id: matchId } });
    const ballCount = await db.ball.count({ where: { matchId } });
    const beforeInnings = await db.innings.findFirstOrThrow({
      where: { cycle: { matchId }, number: 1 },
    });
    const received: number[] = [];
    const unsubscribe = subscribeToBalls((event) => received.push(event.seq));
    await expect(
      simulateOne(matchId, {
        outcome: { batterRuns: 6, extraType: null, dismissal: null },
        beforeCommit: () => {
          throw new Error("intentional rollback");
        },
      }),
    ).rejects.toThrow("intentional rollback");
    unsubscribe();
    const after = await db.match.findUniqueOrThrow({ where: { id: matchId } });
    expect(after.latestSeq).toBe(before.latestSeq);
    expect(await db.ball.count({ where: { matchId } })).toBe(ballCount);
    const afterInnings = await db.innings.findUniqueOrThrow({
      where: { id: beforeInnings.id },
    });
    expect(afterInnings.runs).toBe(beforeInnings.runs);
    expect(afterInnings.legalBalls).toBe(beforeInnings.legalBalls);
    expect(received).toEqual([]);
  });

  it("serializes simultaneous admin requests with unique increasing sequences", async () => {
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post(`/api/matches/${matchId}/simulate`)
          .set("Authorization", `Bearer ${adminToken}`),
      ),
    );
    expect(responses.map((response) => response.status)).toEqual([
      200, 200, 200, 200, 200,
    ]);
    expect(
      responses.map((response) => response.body.ball.seq).sort((a, b) => a - b),
    ).toEqual([4, 5, 6, 7, 8]);
    const rows = await db.ball.findMany({
      where: { matchId },
      orderBy: { seq: "asc" },
    });
    expect(rows.map((ball) => ball.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const detail = await request(app).get(`/api/matches/${matchId}`);
    expect(detail.body.match.latestSeq).toBe(8);
    const innings = await db.innings.findFirstOrThrow({
      where: { cycle: { matchId }, number: 1 },
      include: { battingStats: true, bowlingStats: true },
    });
    const balls = await db.ball.findMany({ where: { inningsId: innings.id } });
    expect(innings.runs).toBe(balls.reduce((sum, ball) => sum + ball.runs, 0));
    expect(innings.legalBalls).toBe(balls.filter((ball) => ball.legal).length);
    expect(innings.wickets).toBe(balls.filter((ball) => ball.wicket).length);
    expect(innings.runs).toBe(
      innings.battingStats.reduce((sum, line) => sum + line.runs, 0) +
        innings.extras,
    );
    expect(
      innings.bowlingStats.reduce((sum, line) => sum + line.runsConceded, 0),
    ).toBe(innings.runs);
  });

  it("completes two innings, records the result and continues into a new cycle", async () => {
    for (let index = 0; index < 10; index++)
      await simulateOne(cycleMatchId, {
        outcome: { batterRuns: 0, extraType: null, dismissal: "bowled" },
      });
    const between = await db.match.findUniqueOrThrow({
      where: { id: cycleMatchId },
    });
    expect(between.currentInningsNumber).toBe(2);
    const last = await simulateOne(cycleMatchId, {
      outcome: { batterRuns: 1, extraType: null, dismissal: null },
    });
    expect(last).toMatchObject({
      seq: 11,
      cycle: 1,
      innings: 2,
      matchComplete: true,
    });
    const match = await db.match.findUniqueOrThrow({
      where: { id: cycleMatchId },
    });
    expect(match).toMatchObject({
      currentCycleNumber: 2,
      currentInningsNumber: 1,
      latestSeq: 11,
    });
    const oldCycle = await db.matchCycle.findUniqueOrThrow({
      where: { matchId_number: { matchId: cycleMatchId, number: 1 } },
    });
    expect(oldCycle.complete).toBe(true);
    expect(oldCycle.result).toContain("won by");
    const next = await simulateOne(cycleMatchId, {
      outcome: { batterRuns: 0, extraType: null, dismissal: null },
    });
    expect(next).toMatchObject({ seq: 12, cycle: 2, innings: 1 });
    const history = await request(app).get(
      `/api/matches/${cycleMatchId}/balls?since=10`,
    );
    expect(
      history.body.balls.map((ball: { seq: number; cycle: number }) => [
        ball.seq,
        ball.cycle,
      ]),
    ).toEqual([
      [11, 1],
      [12, 2],
    ]);
  }, 60_000);
});
