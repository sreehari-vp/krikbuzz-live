import { PREDICTION_BUCKETS, type PredictionBucket } from "@krikbuzz/shared";

export function bucketForRuns(runs: number): PredictionBucket {
  if (!Number.isSafeInteger(runs) || runs < 0)
    throw new Error("Over runs must be a non-negative safe integer.");
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function scorePrediction(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): 0 | 3 | 10 {
  const predictedIndex = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIndex = PREDICTION_BUCKETS.indexOf(actual);
  if (predictedIndex === -1 || actualIndex === -1)
    throw new Error("Invalid prediction bucket.");
  const distance = Math.abs(predictedIndex - actualIndex);
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}
