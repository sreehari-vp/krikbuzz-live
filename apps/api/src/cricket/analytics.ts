import { Prisma, type DismissalType, type ExtraType } from "@prisma/client";
import {
  displayOverNumber,
  type AnalyticsBattingLeader,
  type AnalyticsBowlingLeader,
  type AnalyticsFallOfWicket,
  type AnalyticsInsights,
  type AnalyticsOverPoint,
  type AnalyticsPartnership,
  type AnalyticsPhase,
  type InningsAnalytics,
  type MatchAnalyticsResponse,
  type ScoringDistribution,
} from "@krikbuzz/shared";
import { db } from "../lib/db.js";
import { formatOvers, perHundredRate, perOverRate } from "./rules.js";
import { publicDismissal, scoreSnapshot } from "./serialize.js";
import { MatchNotFound } from "./service.js";

export interface AnalyticsBallInput {
  seq: number;
  over: number;
  legal: boolean;
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  batterRuns: number;
  extras: number;
  extraType: ExtraType | null;
  runs: number;
  wicket: boolean;
  dismissalType: DismissalType | null;
  dismissedId: string | null;
  scoreRuns: number;
  scoreWickets: number;
  legalBallsAfter: number;
}

export interface AnalyticsBatterStatInput {
  playerId: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  dismissed: boolean;
  dismissalType: DismissalType | null;
}

export interface AnalyticsBowlerStatInput {
  playerId: string;
  name: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
}

export interface ComputeInningsInput {
  number: number;
  battingTeamId: string;
  battingTeamName: string;
  battingTeamShort: string;
  battingTeamColor: string;
  bowlingTeamName: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  complete: boolean;
  balls: AnalyticsBallInput[];
  battingStats: AnalyticsBatterStatInput[];
  bowlingStats: AnalyticsBowlerStatInput[];
  playerNames: Map<string, string>;
}

const PHASES: Array<{
  id: "powerplay" | "middle" | "death";
  label: string;
  startOver: number;
  endOver: number;
}> = [
  { id: "powerplay", label: "Powerplay (1–6)", startOver: 0, endOver: 5 },
  { id: "middle", label: "Middle (7–15)", startOver: 6, endOver: 14 },
  { id: "death", label: "Death (16–20)", startOver: 15, endOver: 19 },
];

/**
 * Pure deterministic T20 analytics calculation from authoritative persisted
 * ball records and player stat projections. Zero LLM involvement.
 */
export function computeInningsAnalytics(
  input: ComputeInningsInput,
): InningsAnalytics {
  const ordered = [...input.balls].sort((a, b) => a.seq - b.seq);

  // 1. Per-over Manhattan, worm progression, and run-rate progression.
  const overMap = new Map<
    number,
    {
      runs: number;
      batterRuns: number;
      extras: number;
      wickets: number;
      legalBalls: number;
      endRuns: number;
      endWickets: number;
      endLegalBalls: number;
    }
  >();

  for (const ball of ordered) {
    const bucket = overMap.get(ball.over) ?? {
      runs: 0,
      batterRuns: 0,
      extras: 0,
      wickets: 0,
      legalBalls: 0,
      endRuns: 0,
      endWickets: 0,
      endLegalBalls: 0,
    };
    bucket.runs += ball.runs;
    bucket.batterRuns += ball.batterRuns;
    bucket.extras += ball.extras;
    if (ball.wicket) bucket.wickets += 1;
    if (ball.legal) bucket.legalBalls += 1;
    bucket.endRuns = ball.scoreRuns;
    bucket.endWickets = ball.scoreWickets;
    bucket.endLegalBalls = ball.legalBallsAfter;
    overMap.set(ball.over, bucket);
  }

  const overs: AnalyticsOverPoint[] = [...overMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([over, bucket]) => {
      const legalBallsRemaining = Math.max(0, 120 - bucket.endLegalBalls);
      const runsRemaining =
        input.target === null
          ? null
          : Math.max(0, input.target - bucket.endRuns);
      return {
        over,
        displayOver: displayOverNumber(over),
        runs: bucket.runs,
        batterRuns: bucket.batterRuns,
        extras: bucket.extras,
        wickets: bucket.wickets,
        legalBalls: bucket.legalBalls,
        complete: bucket.legalBalls >= 6 || input.complete,
        cumulativeRuns: bucket.endRuns,
        cumulativeWickets: bucket.endWickets,
        cumulativeLegalBalls: bucket.endLegalBalls,
        runRate: perOverRate(bucket.endRuns, bucket.endLegalBalls),
        requiredRunRate:
          runsRemaining === null
            ? null
            : perOverRate(runsRemaining, legalBallsRemaining),
      };
    });

  // 2. Match phase breakdown (powerplay, middle, death).
  const phases: AnalyticsPhase[] = PHASES.map((def) => {
    const phaseBalls = ordered.filter(
      (b) => b.over >= def.startOver && b.over <= def.endOver,
    );
    const runs = phaseBalls.reduce((s, b) => s + b.runs, 0);
    const wickets = phaseBalls.filter((b) => b.wicket).length;
    const legalBalls = phaseBalls.filter((b) => b.legal).length;
    const fours = phaseBalls.filter((b) => b.batterRuns === 4).length;
    const sixes = phaseBalls.filter((b) => b.batterRuns === 6).length;
    const dotBalls = phaseBalls.filter((b) => b.legal && b.runs === 0).length;
    const expectedLegal = (def.endOver - def.startOver + 1) * 6;
    const started = phaseBalls.length > 0;
    const complete =
      legalBalls >= expectedLegal ||
      (input.complete && input.legalBalls > def.startOver * 6);
    return {
      ...def,
      runs,
      wickets,
      legalBalls,
      overs: formatOvers(legalBalls),
      runRate: perOverRate(runs, legalBalls),
      boundaries: fours + sixes,
      fours,
      sixes,
      dotBalls,
      started,
      complete,
    };
  });

  // 3. Mutually exclusive scoring distribution summing to authoritative total.
  const scoring: ScoringDistribution = {
    singles: 0,
    twos: 0,
    threes: 0,
    fours: 0,
    sixes: 0,
    otherBatterRuns: 0,
    extras: 0,
    totalRuns: 0,
  };
  for (const ball of ordered) {
    scoring.extras += ball.extras;
    if (ball.batterRuns === 1) scoring.singles += 1;
    else if (ball.batterRuns === 2) scoring.twos += 2;
    else if (ball.batterRuns === 3) scoring.threes += 3;
    else if (ball.batterRuns === 4) scoring.fours += 4;
    else if (ball.batterRuns === 6) scoring.sixes += 6;
    else if (ball.batterRuns > 0) scoring.otherBatterRuns += ball.batterRuns;
  }
  scoring.totalRuns =
    scoring.singles +
    scoring.twos +
    scoring.threes +
    scoring.fours +
    scoring.sixes +
    scoring.otherBatterRuns +
    scoring.extras;

  // 4. Bowler dot-ball counts from persisted deliveries.
  const bowlerDots = new Map<string, number>();
  let totalDotBalls = 0;
  for (const ball of ordered) {
    if (ball.legal && ball.runs === 0) {
      totalDotBalls += 1;
      bowlerDots.set(ball.bowlerId, (bowlerDots.get(ball.bowlerId) ?? 0) + 1);
    }
  }

  // 5. Batting & bowling leaders with deterministic tie-breaking.
  const battingLeaders: AnalyticsBattingLeader[] = [...input.battingStats]
    .filter((s) => s.balls > 0 || s.runs > 0 || s.dismissed)
    .sort(
      (a, b) =>
        b.runs - a.runs || a.balls - b.balls || a.name.localeCompare(b.name),
    )
    .map((s) => ({
      playerId: s.playerId,
      name: s.name,
      runs: s.runs,
      balls: s.balls,
      fours: s.fours,
      sixes: s.sixes,
      strikeRate: perHundredRate(s.runs, s.balls),
      dismissed: s.dismissed,
      dismissal: publicDismissal(s.dismissalType),
    }));

  const bowlingLeaders: AnalyticsBowlingLeader[] = [...input.bowlingStats]
    .filter((s) => s.legalBalls > 0)
    .sort(
      (a, b) =>
        b.wickets - a.wickets ||
        a.runsConceded - b.runsConceded ||
        a.name.localeCompare(b.name),
    )
    .map((s) => ({
      playerId: s.playerId,
      name: s.name,
      legalBalls: s.legalBalls,
      overs: formatOvers(s.legalBalls),
      runsConceded: s.runsConceded,
      wickets: s.wickets,
      economy: perOverRate(s.runsConceded, s.legalBalls),
      dotBalls: bowlerDots.get(s.playerId) ?? 0,
    }));

  // 6. Partnerships reconstructed from chronological ball records.
  const partnerships: AnalyticsPartnership[] = [];
  let currentPair: {
    pairKey: string;
    batters: [string, string];
    runs: number;
    legalBalls: number;
  } | null = null;

  for (const ball of ordered) {
    const names: [string, string] = [
      input.playerNames.get(ball.batterId) ?? ball.batterId,
      input.playerNames.get(ball.nonStrikerId) ?? ball.nonStrikerId,
    ];
    const pairKey = [ball.batterId, ball.nonStrikerId].sort().join("|");
    if (!currentPair || currentPair.pairKey !== pairKey) {
      if (currentPair) {
        partnerships.push({
          index: partnerships.length + 1,
          batters: currentPair.batters,
          runs: currentPair.runs,
          legalBalls: currentPair.legalBalls,
          runRate: perOverRate(currentPair.runs, currentPair.legalBalls),
          current: false,
        });
      }
      currentPair = { pairKey, batters: names, runs: 0, legalBalls: 0 };
    }
    currentPair.runs += ball.runs;
    if (ball.legal) currentPair.legalBalls += 1;
    if (ball.wicket) {
      partnerships.push({
        index: partnerships.length + 1,
        batters: currentPair.batters,
        runs: currentPair.runs,
        legalBalls: currentPair.legalBalls,
        runRate: perOverRate(currentPair.runs, currentPair.legalBalls),
        current: false,
      });
      currentPair = null;
    }
  }
  if (currentPair) {
    partnerships.push({
      index: partnerships.length + 1,
      batters: currentPair.batters,
      runs: currentPair.runs,
      legalBalls: currentPair.legalBalls,
      runRate: perOverRate(currentPair.runs, currentPair.legalBalls),
      current: !input.complete,
    });
  }

  // 7. Fall of wickets in chronological order.
  const fallOfWickets: AnalyticsFallOfWicket[] = ordered
    .filter((b) => b.wicket)
    .map((b, idx) => {
      const playerId = b.dismissedId ?? b.batterId;
      return {
        wicketNumber: idx + 1,
        seq: b.seq,
        playerId,
        playerName: input.playerNames.get(playerId) ?? playerId,
        score: b.scoreRuns,
        over: formatOvers(b.legalBallsAfter),
        dismissal: publicDismissal(b.dismissalType),
      };
    });

  // 8. Key deterministic insights with explicit denominators.
  const highestOver =
    overs.length > 0
      ? [...overs].sort(
          (a, b) => b.runs - a.runs || a.displayOver - b.displayOver,
        )[0]!
      : null;
  const bestPartnership =
    partnerships.length > 0
      ? [...partnerships].sort(
          (a, b) => b.runs - a.runs || a.legalBalls - b.legalBalls,
        )[0]!
      : null;
  const topBatter = battingLeaders[0] ?? null;
  const topBowler =
    bowlingLeaders.find((b) => b.wickets > 0) ?? bowlingLeaders[0] ?? null;

  const boundaryRuns = scoring.fours + scoring.sixes;
  const insights: AnalyticsInsights = {
    highestScoringOver: highestOver
      ? {
          displayOver: highestOver.displayOver,
          runs: highestOver.runs,
          wickets: highestOver.wickets,
        }
      : null,
    bestPartnership: bestPartnership
      ? {
          batters: `${bestPartnership.batters[0]} & ${bestPartnership.batters[1]}`,
          runs: bestPartnership.runs,
          legalBalls: bestPartnership.legalBalls,
        }
      : null,
    leadingScorer: topBatter
      ? { name: topBatter.name, runs: topBatter.runs, balls: topBatter.balls }
      : null,
    leadingWicketTaker: topBowler
      ? {
          name: topBowler.name,
          wickets: topBowler.wickets,
          runsConceded: topBowler.runsConceded,
          overs: topBowler.overs,
        }
      : null,
    boundaryPercentage:
      scoring.totalRuns > 0 ? (boundaryRuns * 100) / scoring.totalRuns : null,
    dotBallPercentage:
      input.legalBalls > 0 ? (totalDotBalls * 100) / input.legalBalls : null,
    boundaryDenominatorRuns: scoring.totalRuns,
    dotDenominatorBalls: input.legalBalls,
  };

  return {
    number: input.number,
    battingTeamId: input.battingTeamId,
    battingTeamName: input.battingTeamName,
    battingTeamShort: input.battingTeamShort,
    battingTeamColor: input.battingTeamColor,
    bowlingTeamName: input.bowlingTeamName,
    score: scoreSnapshot(input.runs, input.wickets, input.legalBalls),
    target: input.target,
    complete: input.complete,
    overs,
    phases,
    scoring,
    battingLeaders,
    bowlingLeaders,
    partnerships,
    fallOfWickets,
    insights,
  };
}

// Bounded cache (immutable completed cycles live longer; live cycles key by latestSeq).
const analyticsCache = new Map<string, MatchAnalyticsResponse>();
const inFlightAnalytics = new Map<string, Promise<MatchAnalyticsResponse>>();
const MAX_CACHE_ENTRIES = 60;

export function clearAnalyticsCache(): void {
  analyticsCache.clear();
  inFlightAnalytics.clear();
}

export async function getMatchAnalytics(
  matchId: string,
  options: { cycle?: number; innings?: number } = {},
): Promise<MatchAnalyticsResponse> {
  const meta = await db.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      currentCycleNumber: true,
      latestSeq: true,
    },
  });
  if (!meta) throw new MatchNotFound();

  const targetCycle = options.cycle ?? meta.currentCycleNumber;
  const cacheKey = `${matchId}|c${targetCycle}|i${options.innings ?? "all"}|s${
    targetCycle < meta.currentCycleNumber ? "done" : meta.latestSeq
  }`;

  const cached = analyticsCache.get(cacheKey);
  if (cached) return cached;

  const pending = inFlightAnalytics.get(cacheKey);
  if (pending) return pending;

  const work = loadAnalyticsSnapshot(
    matchId,
    targetCycle,
    options.innings,
  ).then((result) => {
    if (analyticsCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = analyticsCache.keys().next().value;
      if (oldest !== undefined) analyticsCache.delete(oldest);
    }
    analyticsCache.set(cacheKey, result);
    return result;
  });

  inFlightAnalytics.set(cacheKey, work);
  try {
    return await work;
  } finally {
    inFlightAnalytics.delete(cacheKey);
  }
}

async function loadAnalyticsSnapshot(
  matchId: string,
  cycleNumber: number,
  inningsFilter?: number,
): Promise<MatchAnalyticsResponse> {
  return db.$transaction(
    async (tx) => {
      const match = await tx.match.findUnique({
        where: { id: matchId },
        include: { homeTeam: true, awayTeam: true },
      });
      if (!match) throw new MatchNotFound();

      const cycle = await tx.matchCycle.findUnique({
        where: { matchId_number: { matchId, number: cycleNumber } },
        include: {
          innings: {
            ...(inningsFilter !== undefined
              ? { where: { number: inningsFilter } }
              : {}),
            orderBy: { number: "asc" },
            include: {
              battingTeam: true,
              bowlingTeam: true,
              battingStats: { include: { player: true } },
              bowlingStats: { include: { player: true } },
            },
          },
        },
      });
      if (!cycle) throw new MatchNotFound();

      const players = await tx.player.findMany({
        where: { teamId: { in: [match.homeTeamId, match.awayTeamId] } },
        select: { id: true, name: true },
      });
      const playerNames = new Map(players.map((p) => [p.id, p.name]));

      const balls = await tx.ball.findMany({
        where: {
          cycleId: cycle.id,
          inningsId: { in: cycle.innings.map((i) => i.id) },
        },
        orderBy: { seq: "asc" },
        select: {
          inningsId: true,
          seq: true,
          over: true,
          legal: true,
          batterId: true,
          nonStrikerId: true,
          bowlerId: true,
          batterRuns: true,
          extras: true,
          extraType: true,
          runs: true,
          wicket: true,
          dismissalType: true,
          dismissedId: true,
          scoreRuns: true,
          scoreWickets: true,
          legalBallsAfter: true,
        },
      });

      const inningsAnalytics = cycle.innings.map((inn) =>
        computeInningsAnalytics({
          number: inn.number,
          battingTeamId: inn.battingTeamId,
          battingTeamName: inn.battingTeam.name,
          battingTeamShort: inn.battingTeam.shortName,
          battingTeamColor: inn.battingTeam.brandColor,
          bowlingTeamName: inn.bowlingTeam.name,
          runs: inn.runs,
          wickets: inn.wickets,
          legalBalls: inn.legalBalls,
          target: inn.target,
          complete: inn.complete,
          balls: balls.filter((b) => b.inningsId === inn.id),
          battingStats: inn.battingStats.map((s) => ({
            playerId: s.playerId,
            name: s.player.name,
            runs: s.runs,
            balls: s.balls,
            fours: s.fours,
            sixes: s.sixes,
            dismissed: s.dismissed,
            dismissalType: s.dismissalType,
          })),
          bowlingStats: inn.bowlingStats.map((s) => ({
            playerId: s.playerId,
            name: s.player.name,
            legalBalls: s.legalBalls,
            runsConceded: s.runsConceded,
            wickets: s.wickets,
          })),
          playerNames,
        }),
      );

      const latestCycleSeq =
        balls.length > 0 ? balls[balls.length - 1]!.seq : 0;

      return {
        matchId,
        cycle: cycle.number,
        currentInnings:
          cycle.number === match.currentCycleNumber
            ? match.currentInningsNumber
            : Math.max(...cycle.innings.map((i) => i.number), 1),
        latestSeq:
          cycle.number === match.currentCycleNumber
            ? match.latestSeq
            : latestCycleSeq,
        status: cycle.complete ? "completed" : "live",
        result: cycle.result,
        generatedAt: new Date().toISOString(),
        innings: inningsAnalytics,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
