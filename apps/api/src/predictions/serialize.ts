import {
  PredictionBucket as StoredBucket,
  PredictionStatus as StoredStatus,
  type Prediction,
} from "@prisma/client";
import {
  displayOverNumber,
  type PredictionBucket,
  type PredictionRecord,
  type PredictionStatus,
} from "@krikbuzz/shared";

export function storedBucket(value: PredictionBucket): StoredBucket {
  if (value === "0-5") return StoredBucket.ZERO_FIVE;
  if (value === "6-10") return StoredBucket.SIX_TEN;
  return StoredBucket.ELEVEN_PLUS;
}

export function publicBucket(value: StoredBucket): PredictionBucket {
  if (value === StoredBucket.ZERO_FIVE) return "0-5";
  if (value === StoredBucket.SIX_TEN) return "6-10";
  return "11+";
}

export function publicStatus(value: StoredStatus): PredictionStatus {
  if (value === StoredStatus.SETTLED) return "settled";
  if (value === StoredStatus.VOID) return "void";
  return "pending";
}

export type PredictionWithRelations = Prediction & {
  cycle: { number: number };
  innings: { number: number };
};

export function serializePrediction(
  prediction: PredictionWithRelations,
  locked: boolean,
): PredictionRecord {
  return {
    id: prediction.id,
    matchId: prediction.matchId,
    cycle: prediction.cycle.number,
    innings: prediction.innings.number,
    over: prediction.over,
    displayOver: displayOverNumber(prediction.over),
    bucket: publicBucket(prediction.bucket),
    status: publicStatus(prediction.status),
    locked: prediction.status === StoredStatus.PENDING ? locked : true,
    actualRuns: prediction.actualRuns,
    actualBucket:
      prediction.actualBucket === null
        ? null
        : publicBucket(prediction.actualBucket),
    points: prediction.points,
    createdAt: prediction.createdAt.toISOString(),
    settledAt: prediction.settledAt ? prediction.settledAt.toISOString() : null,
  };
}
