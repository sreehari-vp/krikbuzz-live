import { Prisma, PredictionStatus } from "@prisma/client";
import {
  PREDICTION_BUCKETS,
  type LeaderboardUpdatedEvent,
} from "@krikbuzz/shared";
import { publishLeaderboardUpdated } from "../cricket/events.js";
import { db } from "../lib/db.js";
import { bucketForRuns, scorePrediction } from "./scoring.js";
import { storedBucket } from "./serialize.js";

export interface SettlementInput {
  matchId: string;
  cycleId: string;
  cycleNumber: number;
  inningsId: string;
  inningsNumber: number;
  over: number;
  voidFutureOvers: boolean;
}

export interface SettlementResult {
  settledCount: number;
  voidedCount: number;
  actualRuns: number | null;
  event: LeaderboardUpdatedEvent | null;
}

/**
 * Atomically and idempotently settles pending predictions for a completed or
 * innings-ending over, and voids predictions for future overs that never began.
 * Must run inside the match-locked transaction after the completing ball insert.
 */
export async function settlePredictionsInTx(
  tx: Prisma.TransactionClient,
  input: SettlementInput,
): Promise<SettlementResult> {
  const now = new Date();
  let settledCount = 0;
  let voidedCount = 0;
  let actualRuns: number | null = null;

  const pendingForOver = await tx.prediction.count({
    where: {
      inningsId: input.inningsId,
      over: input.over,
      status: PredictionStatus.PENDING,
    },
  });

  if (pendingForOver > 0) {
    const totals = await tx.ball.aggregate({
      where: { inningsId: input.inningsId, over: input.over },
      _sum: { runs: true },
      _count: { id: true },
    });
    if (totals._count.id > 0) {
      actualRuns = totals._sum.runs ?? 0;
      const actualBucket = bucketForRuns(actualRuns);
      const actualStoredBucket = storedBucket(actualBucket);
      // At most 3 batched updates regardless of how many fans predicted this over.
      for (const bucket of PREDICTION_BUCKETS) {
        const updated = await tx.prediction.updateMany({
          where: {
            inningsId: input.inningsId,
            over: input.over,
            status: PredictionStatus.PENDING,
            bucket: storedBucket(bucket),
          },
          data: {
            status: PredictionStatus.SETTLED,
            actualRuns,
            actualBucket: actualStoredBucket,
            points: scorePrediction(bucket, actualBucket),
            settledAt: now,
          },
        });
        settledCount += updated.count;
      }
    }
  }

  if (input.voidFutureOvers) {
    const voided = await tx.prediction.updateMany({
      where: {
        inningsId: input.inningsId,
        over: { gt: input.over },
        status: PredictionStatus.PENDING,
      },
      data: {
        status: PredictionStatus.VOID,
        settledAt: now,
      },
    });
    voidedCount = voided.count;
  }

  const event: LeaderboardUpdatedEvent | null =
    settledCount > 0 || voidedCount > 0
      ? {
          type: "leaderboard",
          matchId: input.matchId,
          cycle: input.cycleNumber,
          innings: input.inningsNumber,
          over: input.over,
          settledCount,
          voidedCount,
          updatedAt: now.toISOString(),
        }
      : null;

  return { settledCount, voidedCount, actualRuns, event };
}

/**
 * Standalone idempotent settlement helper using the same match advisory lock
 * as simulation and prediction submission. Useful for recovery and verification.
 */
export async function settleCompletedOver(
  input: SettlementInput,
): Promise<SettlementResult> {
  const result = await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('krikbuzz-live'), hashtext(${input.matchId}))::text`;
      return settlePredictionsInTx(tx, input);
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 5000,
      timeout: 10000,
    },
  );
  if (result.event) publishLeaderboardUpdated(result.event);
  return result;
}
