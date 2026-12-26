import { Prisma } from "@prisma/client";
import type {
  BallHistoryResponse,
  BattingLine,
  BowlingLine,
  InningsDetail,
  MatchDetail,
  MatchSummary,
  MatchesResponse,
} from "@krikbuzz/shared";
import { db } from "../lib/db.js";
import { MatchNotFound } from "./service.js";
import { formatOvers, perHundredRate, perOverRate } from "./rules.js";
import { publicDismissal, scoreSnapshot, serializeBall } from "./serialize.js";

const summaryInclude = {
  homeTeam: true,
  awayTeam: true,
  cycles: {
    orderBy: { number: "desc" },
    take: 2,
    include: { innings: { orderBy: { number: "asc" } } },
  },
} as const satisfies Prisma.MatchInclude;

type SummaryRecord = Prisma.MatchGetPayload<{ include: typeof summaryInclude }>;

function team(team: SummaryRecord["homeTeam"]) {
  return {
    id: team.id,
    name: team.name,
    shortName: team.shortName,
    brandColor: team.brandColor,
  };
}

function summary(match: SummaryRecord): MatchSummary {
  const currentCycle = match.cycles.find(
    (cycle) => cycle.number === match.currentCycleNumber,
  );
  const current = currentCycle?.innings.find(
    (innings) => innings.number === match.currentInningsNumber,
  );
  if (!current) throw new Error("Current match innings is missing.");
  const runsRemaining =
    current.target === null ? null : Math.max(0, current.target - current.runs);
  const legalBallsRemaining = 120 - current.legalBalls;
  return {
    id: match.id,
    homeTeam: team(match.homeTeam),
    awayTeam: team(match.awayTeam),
    venue: match.venue,
    format: "T20",
    status: currentCycle?.result ? "completed" : "live",
    cycle: match.currentCycleNumber,
    innings: match.currentInningsNumber,
    latestSeq: match.latestSeq,
    battingTeamId: current.battingTeamId,
    score: scoreSnapshot(current.runs, current.wickets, current.legalBalls),
    inningsScores: currentCycle!.innings.map((innings) => ({
      number: innings.number,
      battingTeamId: innings.battingTeamId,
      score: scoreSnapshot(innings.runs, innings.wickets, innings.legalBalls),
    })),
    target: current.target,
    runsRemaining,
    legalBallsRemaining,
    currentRunRate: perOverRate(current.runs, current.legalBalls),
    requiredRunRate:
      runsRemaining === null
        ? null
        : perOverRate(runsRemaining, legalBallsRemaining),
    lastResult:
      match.cycles.find((cycle) => cycle.number < match.currentCycleNumber)
        ?.result ?? null,
    result: currentCycle?.result ?? null,
  };
}

export async function listMatches(): Promise<MatchesResponse> {
  const matches = await db.match.findMany({ include: summaryInclude });
  return { matches: matches.map(summary) };
}

const detailInclude = {
  ...summaryInclude,
  cycles: {
    orderBy: { number: "desc" },
    take: 2,
    include: {
      innings: {
        orderBy: { number: "asc" },
        include: {
          battingStats: { include: { player: true } },
          bowlingStats: { include: { player: true } },
        },
      },
    },
  },
} as const satisfies Prisma.MatchInclude;

export async function getMatchDetail(id: string): Promise<MatchDetail> {
  return db.$transaction(
    async (tx) => {
      const match = await tx.match.findUnique({
        where: { id },
        include: detailInclude,
      });
      if (!match) throw new MatchNotFound();
      const currentCycle = match.cycles.find(
        (cycle) => cycle.number === match.currentCycleNumber,
      );
      if (!currentCycle) throw new Error("Current match cycle is missing.");
      const [wickets, recent] = await Promise.all([
        tx.ball.findMany({
          where: { cycleId: currentCycle.id, wicket: true },
          orderBy: { seq: "asc" },
          select: {
            inningsId: true,
            seq: true,
            dismissedId: true,
            scoreRuns: true,
            scoreWickets: true,
            legalBallsAfter: true,
          },
        }),
        tx.ball.findMany({
          where: { matchId: id },
          orderBy: { seq: "desc" },
          take: 12,
          include: { cycle: true, innings: true },
        }),
      ]);
      const inningsDetails: InningsDetail[] = currentCycle.innings.map(
        (innings) => {
          const batting: BattingLine[] = innings.battingStats
            .filter(
              (stat) =>
                stat.player.battingOrder <= innings.nextBatterIndex ||
                stat.runs > 0 ||
                stat.balls > 0,
            )
            .sort((a, b) => a.player.battingOrder - b.player.battingOrder)
            .map((stat) => ({
              playerId: stat.playerId,
              name: stat.player.name,
              runs: stat.runs,
              balls: stat.balls,
              fours: stat.fours,
              sixes: stat.sixes,
              strikeRate: perHundredRate(stat.runs, stat.balls),
              dismissed: stat.dismissed,
              dismissal: publicDismissal(stat.dismissalType),
            }));
          const bowling: BowlingLine[] = innings.bowlingStats
            .filter(
              (stat) =>
                stat.legalBalls > 0 || stat.playerId === innings.bowlerId,
            )
            .sort((a, b) => a.player.battingOrder - b.player.battingOrder)
            .map((stat) => ({
              playerId: stat.playerId,
              name: stat.player.name,
              legalBalls: stat.legalBalls,
              overs: formatOvers(stat.legalBalls),
              runsConceded: stat.runsConceded,
              wickets: stat.wickets,
              economy: perOverRate(stat.runsConceded, stat.legalBalls),
            }));
          return {
            number: innings.number,
            battingTeamId: innings.battingTeamId,
            bowlingTeamId: innings.bowlingTeamId,
            score: scoreSnapshot(
              innings.runs,
              innings.wickets,
              innings.legalBalls,
            ),
            extras: innings.extras,
            target: innings.target,
            complete: innings.complete,
            strikerId: innings.strikerId,
            nonStrikerId: innings.nonStrikerId,
            bowlerId: innings.bowlerId,
            freeHit: innings.freeHit,
            partnership: {
              runs: innings.partnershipRuns,
              balls: innings.partnershipBalls,
            },
            batting,
            bowling,
            fallOfWickets: wickets
              .filter(
                (ball) => ball.inningsId === innings.id && ball.dismissedId,
              )
              .map((ball) => ({
                seq: ball.seq,
                playerId: ball.dismissedId!,
                score: ball.scoreRuns,
                wickets: ball.scoreWickets,
                over: formatOvers(ball.legalBallsAfter),
              })),
          };
        },
      );
      return {
        ...summary(match),
        inningsDetails,
        recentBalls: recent
          .reverse()
          .map((ball) =>
            serializeBall(ball, ball.cycle.number, ball.innings.number),
          ),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

export async function getBallHistory(
  matchId: string,
  since: number,
): Promise<BallHistoryResponse> {
  const exists = await db.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!exists) throw new MatchNotFound();
  const balls = await db.ball.findMany({
    where: { matchId, seq: { gt: since } },
    orderBy: { seq: "asc" },
    include: {
      cycle: { select: { number: true } },
      innings: { select: { number: true } },
    },
  });
  return {
    balls: balls.map((ball) =>
      serializeBall(ball, ball.cycle.number, ball.innings.number),
    ),
  };
}
