import { randomUUID } from "node:crypto";
import { DismissalType, ExtraType } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config/env.js";
import {
  clearAnalyticsCache,
  computeInningsAnalytics,
  getMatchAnalytics,
} from "../src/cricket/analytics.js";
import {
  createDemoCycle,
  demoTeams,
  ensureDemoMatch,
} from "../src/cricket/demo.js";
import { simulateOne } from "../src/cricket/service.js";
import { db } from "../src/lib/db.js";

const secret = "test-only-analytics-signing-secret-over-32-chars";
const app = createApp(
  parseConfig({
    NODE_ENV: "test",
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    JWT_SECRET: secret,
  }),
);
const matchId = `t-an-${randomUUID().slice(0, 24)}`;

async function createTestMatch(id: string) {
  await db.$transaction(async (tx) => {
    await tx.match.create({
      data: {
        id,
        homeTeamId: demoTeams[0].id,
        awayTeamId: demoTeams[1].id,
        venue: "Analytics Oval",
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
  const cycleIds = cycles.map((c) => c.id);
  const innings = await db.innings.findMany({
    where: { cycleId: { in: cycleIds } },
    select: { id: true },
  });
  const inningsIds = innings.map((i) => i.id);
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
  ) {
    throw new Error("Analytics tests require the dedicated test database.");
  }
  await ensureDemoMatch();
  await createTestMatch(matchId);
  clearAnalyticsCache();
}, 30_000);

afterAll(async () => {
  clearAnalyticsCache();
  await removeTestMatch(matchId);
  await db.$disconnect();
}, 30_000);

describe("computeInningsAnalytics (pure calculations)", () => {
  const names = new Map([
    ["b1", "Batter One"],
    ["b2", "Batter Two"],
    ["b3", "Batter Three"],
    ["bw1", "Bowler One"],
  ]);

  it("handles zero legal balls without NaN or Infinity", () => {
    const res = computeInningsAnalytics({
      number: 1,
      battingTeamId: "t1",
      battingTeamName: "Team One",
      battingTeamShort: "TO",
      battingTeamColor: "#087554",
      bowlingTeamName: "Team Two",
      runs: 1,
      wickets: 0,
      legalBalls: 0,
      target: null,
      complete: false,
      balls: [
        {
          seq: 1,
          over: 0,
          legal: false,
          batterId: "b1",
          nonStrikerId: "b2",
          bowlerId: "bw1",
          batterRuns: 0,
          extras: 1,
          extraType: ExtraType.WIDE,
          runs: 1,
          wicket: false,
          dismissalType: null,
          dismissedId: null,
          scoreRuns: 1,
          scoreWickets: 0,
          legalBallsAfter: 0,
        },
      ],
      battingStats: [
        {
          playerId: "b1",
          name: "Batter One",
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          dismissed: false,
          dismissalType: null,
        },
      ],
      bowlingStats: [
        {
          playerId: "bw1",
          name: "Bowler One",
          legalBalls: 0,
          runsConceded: 1,
          wickets: 0,
        },
      ],
      playerNames: names,
    });

    expect(res.overs).toHaveLength(1);
    expect(res.overs[0]).toMatchObject({
      over: 0,
      displayOver: 1,
      runs: 1,
      extras: 1,
      legalBalls: 0,
      complete: false,
      runRate: null,
      requiredRunRate: null,
    });
    expect(res.insights.dotBallPercentage).toBeNull();
    expect(res.insights.boundaryPercentage).toBe(0);
    expect(res.scoring.totalRuns).toBe(1);
    expect(res.scoring.extras).toBe(1);
  });

  it("computes phases, scoring sum, partnerships, FOW and omits RRR in innings 1", () => {
    const balls = [
      // Over 0 (powerplay): wide(1), 4, 6, 0, 1, 2, run-out(0)
      {
        seq: 1,
        over: 0,
        legal: false,
        batterId: "b1",
        nonStrikerId: "b2",
        bowlerId: "bw1",
        batterRuns: 0,
        extras: 1,
        extraType: ExtraType.WIDE,
        runs: 1,
        wicket: false,
        dismissalType: null,
        dismissedId: null,
        scoreRuns: 1,
        scoreWickets: 0,
        legalBallsAfter: 0,
      },
      {
        seq: 2,
        over: 0,
        legal: true,
        batterId: "b1",
        nonStrikerId: "b2",
        bowlerId: "bw1",
        batterRuns: 4,
        extras: 0,
        extraType: null,
        runs: 4,
        wicket: false,
        dismissalType: null,
        dismissedId: null,
        scoreRuns: 5,
        scoreWickets: 0,
        legalBallsAfter: 1,
      },
      {
        seq: 3,
        over: 0,
        legal: true,
        batterId: "b1",
        nonStrikerId: "b2",
        bowlerId: "bw1",
        batterRuns: 6,
        extras: 0,
        extraType: null,
        runs: 6,
        wicket: false,
        dismissalType: null,
        dismissedId: null,
        scoreRuns: 11,
        scoreWickets: 0,
        legalBallsAfter: 2,
      },
      {
        seq: 4,
        over: 0,
        legal: true,
        batterId: "b1",
        nonStrikerId: "b2",
        bowlerId: "bw1",
        batterRuns: 0,
        extras: 0,
        extraType: null,
        runs: 0,
        wicket: false,
        dismissalType: null,
        dismissedId: null,
        scoreRuns: 11,
        scoreWickets: 0,
        legalBallsAfter: 3,
      },
      {
        seq: 5,
        over: 0,
        legal: true,
        batterId: "b1",
        nonStrikerId: "b2",
        bowlerId: "bw1",
        batterRuns: 1,
        extras: 0,
        extraType: null,
        runs: 1,
        wicket: false,
        dismissalType: null,
        dismissedId: null,
        scoreRuns: 12,
        scoreWickets: 0,
        legalBallsAfter: 4,
      },
      {
        seq: 6,
        over: 0,
        legal: true,
        batterId: "b2",
        nonStrikerId: "b1",
        bowlerId: "bw1",
        batterRuns: 2,
        extras: 0,
        extraType: null,
        runs: 2,
        wicket: false,
        dismissalType: null,
        dismissedId: null,
        scoreRuns: 14,
        scoreWickets: 0,
        legalBallsAfter: 5,
      },
      {
        seq: 7,
        over: 0,
        legal: true,
        batterId: "b2",
        nonStrikerId: "b1",
        bowlerId: "bw1",
        batterRuns: 0,
        extras: 0,
        extraType: null,
        runs: 0,
        wicket: true,
        dismissalType: DismissalType.RUN_OUT,
        dismissedId: "b2",
        scoreRuns: 14,
        scoreWickets: 1,
        legalBallsAfter: 6,
      },
      // Over 6 (middle): 3 runs (partial)
      {
        seq: 8,
        over: 6,
        legal: true,
        batterId: "b1",
        nonStrikerId: "b3",
        bowlerId: "bw1",
        batterRuns: 3,
        extras: 0,
        extraType: null,
        runs: 3,
        wicket: false,
        dismissalType: null,
        dismissedId: null,
        scoreRuns: 17,
        scoreWickets: 1,
        legalBallsAfter: 7,
      },
      // Over 15 (death): 1 no-ball + 4 batter = 5 runs
      {
        seq: 9,
        over: 15,
        legal: false,
        batterId: "b1",
        nonStrikerId: "b3",
        bowlerId: "bw1",
        batterRuns: 4,
        extras: 1,
        extraType: ExtraType.NO_BALL,
        runs: 5,
        wicket: false,
        dismissalType: null,
        dismissedId: null,
        scoreRuns: 22,
        scoreWickets: 1,
        legalBallsAfter: 7,
      },
    ];

    const res = computeInningsAnalytics({
      number: 1,
      battingTeamId: "t1",
      battingTeamName: "Team One",
      battingTeamShort: "TO",
      battingTeamColor: "#087554",
      bowlingTeamName: "Team Two",
      runs: 22,
      wickets: 1,
      legalBalls: 7,
      target: null,
      complete: false,
      balls,
      battingStats: [
        {
          playerId: "b1",
          name: "Batter One",
          runs: 18,
          balls: 5,
          fours: 2,
          sixes: 1,
          dismissed: false,
          dismissalType: null,
        },
        {
          playerId: "b2",
          name: "Batter Two",
          runs: 2,
          balls: 2,
          fours: 0,
          sixes: 0,
          dismissed: true,
          dismissalType: DismissalType.RUN_OUT,
        },
      ],
      bowlingStats: [
        {
          playerId: "bw1",
          name: "Bowler One",
          legalBalls: 7,
          runsConceded: 22,
          wickets: 0, // run-out not credited to bowler
        },
      ],
      playerNames: names,
    });

    // Overs
    expect(res.overs.map((o) => [o.displayOver, o.runs, o.complete])).toEqual([
      [1, 14, true],
      [7, 3, false],
      [16, 5, false],
    ]);
    expect(res.overs[0]?.requiredRunRate).toBeNull();
    // Scoring distribution sums strictly to total runs (22)
    expect(res.scoring).toEqual({
      singles: 1,
      twos: 2,
      threes: 3,
      fours: 8,
      sixes: 6,
      otherBatterRuns: 0,
      extras: 2,
      totalRuns: 22,
    });
    // Phases
    expect(
      res.phases.map((p) => [p.id, p.runs, p.wickets, p.dotBalls]),
    ).toEqual([
      ["powerplay", 14, 1, 2],
      ["middle", 3, 0, 0],
      ["death", 5, 0, 0],
    ]);
    // Bowling figures preserve authoritative bowler wickets (0 for run-out)
    expect(res.bowlingLeaders[0]?.wickets).toBe(0);
    expect(res.bowlingLeaders[0]?.dotBalls).toBe(2);
    // Partnerships split cleanly on wicket
    expect(res.partnerships).toHaveLength(2);
    expect(res.partnerships[0]).toMatchObject({
      runs: 14,
      legalBalls: 6,
      current: false,
    });
    expect(res.partnerships[1]).toMatchObject({
      runs: 8,
      legalBalls: 1,
      current: true,
    });
    // Fall of wickets
    expect(res.fallOfWickets).toEqual([
      {
        wicketNumber: 1,
        seq: 7,
        playerId: "b2",
        playerName: "Batter Two",
        score: 14,
        over: "1.0",
        dismissal: "run_out",
      },
    ]);
    // Insights denominators explicit
    expect(res.insights.boundaryDenominatorRuns).toBe(22);
    expect(res.insights.dotDenominatorBalls).toBe(7);
    expect(res.insights.boundaryPercentage).toBeCloseTo((14 * 100) / 22, 4);
  });
});

describe("GET /api/matches/:id/analytics", () => {
  it("validates params and returns 404 for unknown match or cycle", async () => {
    expect(
      (await request(app).get(`/api/matches/${matchId}/analytics?cycle=0`))
        .status,
    ).toBe(400);
    expect(
      (await request(app).get(`/api/matches/${matchId}/analytics?innings=3`))
        .status,
    ).toBe(400);
    expect(
      (await request(app).get("/api/matches/does-not-exist/analytics")).status,
    ).toBe(404);
    expect(
      (await request(app).get(`/api/matches/${matchId}/analytics?cycle=99`))
        .status,
    ).toBe(404);
  });

  it("returns consistent DB-backed snapshots, caches live seq, and isolates completed cycles", async () => {
    // 1. Live innings 1 deliveries
    await simulateOne(matchId, {
      outcome: { batterRuns: 4, extraType: null, dismissal: null },
    });
    await simulateOne(matchId, {
      outcome: { batterRuns: 2, extraType: null, dismissal: null },
    });

    const first = await request(app).get(`/api/matches/${matchId}/analytics`);
    expect(first.status).toBe(200);
    expect(first.body.matchId).toBe(matchId);
    expect(first.body.cycle).toBe(1);
    expect(first.body.latestSeq).toBe(2);
    expect(first.body.innings[0].scoring.totalRuns).toBe(
      first.body.innings[0].score.runs,
    );
    expect(first.body.innings[0].overs[0]).toMatchObject({
      displayOver: 1,
      runs: 6,
      complete: false,
    });

    // Repeat call returns cached snapshot with identical generatedAt.
    const cached = await getMatchAnalytics(matchId);
    expect(cached.generatedAt).toBe(first.body.generatedAt);

    // Finish innings 1 all-out (10 wickets).
    for (let i = 0; i < 10; i++) {
      await simulateOne(matchId, {
        outcome: { batterRuns: 0, extraType: null, dismissal: "bowled" },
      });
    }
    // Chase target (7 runs) with two boundaries in innings 2 -> completes cycle 1 and starts cycle 2.
    await simulateOne(matchId, {
      outcome: { batterRuns: 4, extraType: null, dismissal: null },
    });
    const chaseRes = await request(app).get(
      `/api/matches/${matchId}/analytics?cycle=1&innings=2`,
    );
    expect(chaseRes.status).toBe(200);
    expect(chaseRes.body.innings[0].target).toBe(7);
    expect(chaseRes.body.innings[0].overs[0].requiredRunRate).not.toBeNull();

    await simulateOne(matchId, {
      outcome: { batterRuns: 4, extraType: null, dismissal: null },
    });
    // Cycle 2 has started; verify cycle 1 historical analytics remain immutable & isolated.
    await simulateOne(matchId, {
      outcome: { batterRuns: 1, extraType: null, dismissal: null },
    });

    const cycle1 = await request(app).get(
      `/api/matches/${matchId}/analytics?cycle=1`,
    );
    const cycle2 = await request(app).get(
      `/api/matches/${matchId}/analytics?cycle=2`,
    );
    expect(cycle1.status).toBe(200);
    expect(cycle1.body.status).toBe("completed");
    expect(cycle1.body.latestSeq).toBe(14);
    expect(cycle1.body.innings).toHaveLength(2);
    expect(cycle2.status).toBe(200);
    expect(cycle2.body.status).toBe("live");
    expect(cycle2.body.latestSeq).toBe(15);
    expect(cycle2.body.innings).toHaveLength(1);
    expect(cycle2.body.innings[0].score.runs).toBe(1);
  }, 60_000);
});
