import { Prisma, type Player } from "@prisma/client";
import type { BallEvent } from "@krikbuzz/shared";
import { db } from "../lib/db.js";
import { createDemoCycle, createDemoInnings } from "./demo.js";
import { publishCommittedBall, publishLeaderboardUpdated } from "./events.js";
import { settlePredictionsInTx } from "../predictions/settlement.js";
import { chooseOutcome } from "./outcomes.js";
import {
  applyDelivery,
  matchResult,
  type DeliveryOutcome,
  type InningsState,
  type RandomSource,
} from "./rules.js";
import {
  publicDismissal,
  serializeBall,
  storedDismissal,
  storedExtra,
} from "./serialize.js";

type LoadedInnings = Prisma.InningsGetPayload<{
  include: { battingStats: true; bowlingStats: true };
}>;

export class MatchNotFound extends Error {
  constructor() {
    super("Match not found.");
  }
}

function hydrate(
  innings: LoadedInnings,
  battingPlayers: Player[],
  bowlingPlayers: Player[],
): InningsState {
  return {
    number: innings.number as 1 | 2,
    battingOrder: battingPlayers.map((player) => player.id),
    bowlingOrder: bowlingPlayers
      .filter((player) => player.bowlingSkill > 0)
      .map((player) => player.id),
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    extras: innings.extras,
    target: innings.target,
    strikerId: innings.strikerId,
    nonStrikerId: innings.nonStrikerId,
    bowlerId: innings.bowlerId,
    nextBatterIndex: innings.nextBatterIndex,
    partnershipRuns: innings.partnershipRuns,
    partnershipBalls: innings.partnershipBalls,
    freeHit: innings.freeHit,
    complete: innings.complete,
    batting: Object.fromEntries(
      innings.battingStats.map((stat) => [
        stat.playerId,
        {
          runs: stat.runs,
          balls: stat.balls,
          fours: stat.fours,
          sixes: stat.sixes,
          dismissed: stat.dismissed,
          dismissal: publicDismissal(stat.dismissalType),
        },
      ]),
    ),
    bowling: Object.fromEntries(
      innings.bowlingStats.map((stat) => [
        stat.playerId,
        {
          legalBalls: stat.legalBalls,
          runsConceded: stat.runsConceded,
          wickets: stat.wickets,
        },
      ]),
    ),
  };
}

interface SimulateOptions {
  random?: RandomSource;
  outcome?: DeliveryOutcome;
  /** Internal fault-injection seam used to prove transaction rollback. */
  beforeCommit?: () => void;
}

const queues = new Map<string, Promise<void>>();
function serializeMatch<T>(
  id: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = queues.get(id) ?? Promise.resolve();
  const work = previous.then(operation);
  const settled = work.then(
    () => undefined,
    () => undefined,
  );
  queues.set(id, settled);
  void settled.then(() => {
    if (queues.get(id) === settled) queues.delete(id);
  });
  return work;
}

export function simulateOne(
  matchId: string,
  options: SimulateOptions = {},
): Promise<BallEvent> {
  return serializeMatch(matchId, async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const committed = await db.$transaction(
          async (tx) => {
            // This lock is shared across API processes; read state only after it is acquired.
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('krikbuzz-live'), hashtext(${matchId}))::text`;
            const match = await tx.match.findUnique({
              where: { id: matchId },
              include: { homeTeam: true, awayTeam: true },
            });
            if (!match) throw new MatchNotFound();
            const cycle = await tx.matchCycle.findUniqueOrThrow({
              where: {
                matchId_number: {
                  matchId,
                  number: match.currentCycleNumber,
                },
              },
            });
            const innings = await tx.innings.findUniqueOrThrow({
              where: {
                cycleId_number: {
                  cycleId: cycle.id,
                  number: match.currentInningsNumber,
                },
              },
              include: { battingStats: true, bowlingStats: true },
            });
            const players = await tx.player.findMany({
              where: {
                teamId: { in: [innings.battingTeamId, innings.bowlingTeamId] },
              },
              orderBy: { battingOrder: "asc" },
            });
            const battingPlayers = players.filter(
              (player) => player.teamId === innings.battingTeamId,
            );
            const bowlingPlayers = players.filter(
              (player) => player.teamId === innings.bowlingTeamId,
            );
            const state = hydrate(innings, battingPlayers, bowlingPlayers);
            const batter = players.find(
              (player) => player.id === state.strikerId,
            );
            const bowler = players.find(
              (player) => player.id === state.bowlerId,
            );
            if (!batter || !bowler)
              throw new Error("Current innings players are missing.");
            const outcome =
              options.outcome ??
              chooseOutcome(
                state,
                batter,
                bowler,
                options.random ?? Math.random,
              );
            const { next, delivery } = applyDelivery(state, outcome);
            const matchComplete = innings.number === 2 && next.complete;
            const seq = match.latestSeq + 1;
            const ball = await tx.ball.create({
              data: {
                matchId,
                cycleId: cycle.id,
                inningsId: innings.id,
                seq,
                over: delivery.over,
                ball: delivery.ball,
                legal: delivery.legal,
                batterId: delivery.batterId,
                nonStrikerId: delivery.nonStrikerId,
                bowlerId: delivery.bowlerId,
                batterRuns: delivery.batterRuns,
                extras: delivery.extras,
                extraType: storedExtra(delivery.extraType),
                runs: delivery.runs,
                wicket: delivery.wicket,
                dismissalType: storedDismissal(delivery.dismissal),
                dismissedId: delivery.dismissedPlayerId,
                scoreRuns: delivery.scoreRuns,
                scoreWickets: delivery.scoreWickets,
                legalBallsAfter: delivery.legalBallsAfter,
                freeHit: delivery.freeHit,
                inningsComplete: delivery.inningsComplete,
                matchComplete,
              },
            });
            await tx.innings.update({
              where: { id: innings.id },
              data: {
                runs: next.runs,
                wickets: next.wickets,
                legalBalls: next.legalBalls,
                extras: next.extras,
                strikerId: next.strikerId,
                nonStrikerId: next.nonStrikerId,
                bowlerId: next.bowlerId,
                nextBatterIndex: next.nextBatterIndex,
                partnershipRuns: next.partnershipRuns,
                partnershipBalls: next.partnershipBalls,
                freeHit: next.freeHit,
                complete: next.complete,
                completedAt: next.complete ? new Date() : null,
              },
            });
            const batting = next.batting[delivery.batterId]!;
            await tx.batterInningsStats.update({
              where: {
                inningsId_playerId: {
                  inningsId: innings.id,
                  playerId: delivery.batterId,
                },
              },
              data: {
                runs: batting.runs,
                balls: batting.balls,
                fours: batting.fours,
                sixes: batting.sixes,
                dismissed: batting.dismissed,
                dismissalType: storedDismissal(batting.dismissal),
              },
            });
            const bowling = next.bowling[delivery.bowlerId]!;
            await tx.bowlerInningsStats.update({
              where: {
                inningsId_playerId: {
                  inningsId: innings.id,
                  playerId: delivery.bowlerId,
                },
              },
              data: {
                legalBalls: bowling.legalBalls,
                runsConceded: bowling.runsConceded,
                wickets: bowling.wickets,
              },
            });

            let nextCycleNumber = match.currentCycleNumber;
            let nextInningsNumber = match.currentInningsNumber;
            if (next.complete && innings.number === 1) {
              await createDemoInnings(
                tx,
                cycle.id,
                2,
                innings.bowlingTeamId,
                innings.battingTeamId,
                next.runs + 1,
              );
              nextInningsNumber = 2;
            } else if (matchComplete) {
              const first = await tx.innings.findUniqueOrThrow({
                where: { cycleId_number: { cycleId: cycle.id, number: 1 } },
              });
              const firstTeam =
                first.battingTeamId === match.homeTeamId
                  ? match.homeTeam
                  : match.awayTeam;
              const chasingTeam =
                innings.battingTeamId === match.homeTeamId
                  ? match.homeTeam
                  : match.awayTeam;
              const { winnerTeamId, result } = matchResult(
                first.runs,
                next,
                firstTeam,
                chasingTeam,
              );
              await tx.matchCycle.update({
                where: { id: cycle.id },
                data: {
                  complete: true,
                  result,
                  winnerTeamId,
                  completedAt: new Date(),
                },
              });
              nextCycleNumber += 1;
              nextInningsNumber = 1;
              await createDemoCycle(
                tx,
                matchId,
                nextCycleNumber,
                match.homeTeamId,
                match.awayTeamId,
              );
            }
            await tx.match.update({
              where: { id: matchId },
              data: {
                latestSeq: seq,
                currentCycleNumber: nextCycleNumber,
                currentInningsNumber: nextInningsNumber,
              },
            });
            let leaderboardEvent = null;
            if (delivery.overComplete || delivery.inningsComplete) {
              const settlement = await settlePredictionsInTx(tx, {
                matchId,
                cycleId: cycle.id,
                cycleNumber: cycle.number,
                inningsId: innings.id,
                inningsNumber: innings.number,
                over: delivery.over,
                voidFutureOvers: delivery.inningsComplete,
              });
              leaderboardEvent = settlement.event;
            }
            options.beforeCommit?.();
            return {
              event: serializeBall(ball, cycle.number, innings.number),
              leaderboardEvent,
            };
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            maxWait: 5000,
            timeout: 10000,
          },
        );
        publishCommittedBall(committed.event);
        if (committed.leaderboardEvent)
          publishLeaderboardUpdated(committed.leaderboardEvent);
        return committed.event;
      } catch (error) {
        if (
          attempt < 2 &&
          error instanceof Prisma.PrismaClientKnownRequestError &&
          ["P2034", "P2002"].includes(error.code)
        ) {
          await new Promise((resolve) =>
            setTimeout(resolve, 25 * (attempt + 1)),
          );
          continue;
        }
        throw error;
      }
    }
    throw new Error("Simulation retries exhausted.");
  });
}
