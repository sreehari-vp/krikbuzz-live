import { Prisma } from "@prisma/client";
import {
  displayOverNumber,
  type PredictionBucket,
  type PredictionEligibility,
  type PredictionRecord,
} from "@krikbuzz/shared";
import { db } from "../lib/db.js";
import { MatchNotFound } from "../cricket/service.js";
import { serializePrediction, storedBucket } from "./serialize.js";

export type PredictionErrorCode =
  | "MATCH_COMPLETED"
  | "INNINGS_NOT_ACTIVE"
  | "INNINGS_CLOSED"
  | "STALE_CYCLE"
  | "OVER_LOCKED"
  | "DUPLICATE_PREDICTION";

export class PredictionError extends Error {
  constructor(
    readonly status: 409,
    readonly code: PredictionErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface SubmitPredictionInput {
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  cycle?: number;
}

/**
 * Computes the next eligible over for the active match cycle and innings using
 * authoritative persisted deliveries. A wide or no-ball commits a Ball row for
 * the over, locking it even while legalBalls remains unchanged.
 */
async function computeEligibility(
  tx: Prisma.TransactionClient,
  matchId: string,
  userId: string | null,
): Promise<PredictionEligibility> {
  const match = await tx.match.findUnique({ where: { id: matchId } });
  if (!match) throw new MatchNotFound();
  const cycle = await tx.matchCycle.findUniqueOrThrow({
    where: {
      matchId_number: { matchId, number: match.currentCycleNumber },
    },
  });
  const innings = await tx.innings.findUniqueOrThrow({
    where: {
      cycleId_number: { cycleId: cycle.id, number: match.currentInningsNumber },
    },
  });
  const currentOver = Math.min(19, Math.floor(innings.legalBalls / 6));
  const currentOverBall = await tx.ball.findFirst({
    where: { inningsId: innings.id, over: currentOver },
    select: { id: true },
  });
  const currentOverStarted = currentOverBall !== null;

  const base = {
    matchId,
    cycle: cycle.number,
    innings: innings.number,
    matchStatus: cycle.complete ? ("completed" as const) : ("live" as const),
    currentOver,
    currentOverStarted,
  };

  if (cycle.complete) {
    return {
      ...base,
      eligible: false,
      over: null,
      displayOver: null,
      reason: "match_completed",
      existingPrediction: null,
    };
  }
  if (innings.complete) {
    return {
      ...base,
      eligible: false,
      over: null,
      displayOver: null,
      reason: "innings_completed",
      existingPrediction: null,
    };
  }

  let targetOver: number | null = null;
  if (!currentOverStarted && innings.legalBalls < 120) {
    targetOver = currentOver;
  } else if (currentOver + 1 < 20) {
    targetOver = currentOver + 1;
  }

  if (targetOver === null) {
    return {
      ...base,
      eligible: false,
      over: null,
      displayOver: null,
      reason: "no_eligible_over",
      existingPrediction: null,
    };
  }

  const targetBall = await tx.ball.findFirst({
    where: { inningsId: innings.id, over: targetOver },
    select: { id: true },
  });
  const targetLocked = targetBall !== null;

  let existingPrediction: PredictionRecord | null = null;
  if (userId) {
    const existing = await tx.prediction.findUnique({
      where: {
        userId_cycleId_inningsId_over: {
          userId,
          cycleId: cycle.id,
          inningsId: innings.id,
          over: targetOver,
        },
      },
      include: {
        cycle: { select: { number: true } },
        innings: { select: { number: true } },
      },
    });
    if (existing) {
      existingPrediction = serializePrediction(existing, targetLocked);
    }
  }

  if (existingPrediction) {
    return {
      ...base,
      eligible: false,
      over: targetOver,
      displayOver: displayOverNumber(targetOver),
      reason: "already_predicted",
      existingPrediction,
    };
  }
  if (targetLocked) {
    return {
      ...base,
      eligible: false,
      over: targetOver,
      displayOver: displayOverNumber(targetOver),
      reason: "over_locked",
      existingPrediction: null,
    };
  }

  return {
    ...base,
    eligible: true,
    over: targetOver,
    displayOver: displayOverNumber(targetOver),
    reason: "eligible",
    existingPrediction: null,
  };
}

export async function getPredictionEligibility(
  matchId: string,
  userId: string | null,
): Promise<PredictionEligibility> {
  return db.$transaction((tx) => computeEligibility(tx, matchId, userId), {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
}

/**
 * Validates eligibility and inserts a fan prediction atomically under the same
 * PostgreSQL advisory lock used by simulateOne(). This prevents accepting a
 * prediction after the first delivery of an over has started or creating
 * duplicate predictions during concurrent requests.
 */
export async function submitPrediction(
  input: SubmitPredictionInput,
): Promise<PredictionRecord> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('krikbuzz-live'), hashtext(${input.matchId}))::text`;
          const match = await tx.match.findUnique({
            where: { id: input.matchId },
          });
          if (!match) throw new MatchNotFound();
          if (
            input.cycle !== undefined &&
            input.cycle !== match.currentCycleNumber
          ) {
            throw new PredictionError(
              409,
              "STALE_CYCLE",
              "The match cycle changed before your prediction could be saved. Please review the latest over.",
            );
          }
          const cycle = await tx.matchCycle.findUniqueOrThrow({
            where: {
              matchId_number: {
                matchId: input.matchId,
                number: match.currentCycleNumber,
              },
            },
          });
          if (cycle.complete) {
            throw new PredictionError(
              409,
              "MATCH_COMPLETED",
              "Predictions are closed for this completed match cycle.",
            );
          }
          if (input.innings !== match.currentInningsNumber) {
            throw new PredictionError(
              409,
              "INNINGS_NOT_ACTIVE",
              `Only innings ${match.currentInningsNumber} is currently accepting predictions.`,
            );
          }
          const innings = await tx.innings.findUniqueOrThrow({
            where: {
              cycleId_number: {
                cycleId: cycle.id,
                number: match.currentInningsNumber,
              },
            },
          });
          if (innings.complete) {
            throw new PredictionError(
              409,
              "INNINGS_CLOSED",
              "Predictions are closed for this completed innings.",
            );
          }

          const currentOver = Math.floor(innings.legalBalls / 6);
          if (input.over < currentOver) {
            throw new PredictionError(
              409,
              "OVER_LOCKED",
              `Over ${displayOverNumber(input.over)} has already ended.`,
            );
          }

          // Any committed Ball (legal, wide or no-ball) locks the over immediately.
          const started = await tx.ball.findFirst({
            where: { inningsId: innings.id, over: input.over },
            select: { id: true },
          });
          if (started) {
            throw new PredictionError(
              409,
              "OVER_LOCKED",
              `Over ${displayOverNumber(input.over)} is locked because its first delivery has been bowled.`,
            );
          }

          const existing = await tx.prediction.findUnique({
            where: {
              userId_cycleId_inningsId_over: {
                userId: input.userId,
                cycleId: cycle.id,
                inningsId: innings.id,
                over: input.over,
              },
            },
            select: { id: true },
          });
          if (existing) {
            throw new PredictionError(
              409,
              "DUPLICATE_PREDICTION",
              `You already submitted a prediction for over ${displayOverNumber(input.over)}.`,
            );
          }

          const created = await tx.prediction.create({
            data: {
              userId: input.userId,
              matchId: input.matchId,
              cycleId: cycle.id,
              inningsId: innings.id,
              over: input.over,
              bucket: storedBucket(input.bucket),
            },
            include: {
              cycle: { select: { number: true } },
              innings: { select: { number: true } },
            },
          });
          return serializePrediction(created, false);
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 5000,
          timeout: 10000,
        },
      );
    } catch (error) {
      if (error instanceof PredictionError || error instanceof MatchNotFound)
        throw error;
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === "P2002") {
          throw new PredictionError(
            409,
            "DUPLICATE_PREDICTION",
            `You already submitted a prediction for over ${displayOverNumber(input.over)}.`,
          );
        }
        if (attempt < 2 && error.code === "P2034") {
          await new Promise((resolve) =>
            setTimeout(resolve, 25 * (attempt + 1)),
          );
          continue;
        }
      }
      throw error;
    }
  }
  throw new Error("Prediction submission retries exhausted.");
}
