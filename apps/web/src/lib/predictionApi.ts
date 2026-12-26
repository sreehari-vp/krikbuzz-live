import {
  PREDICTION_BUCKETS,
  type CreatePredictionRequest,
  type CreatePredictionResponse,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type PredictionBucket,
  type PredictionEligibility,
  type PredictionEligibilityResponse,
  type PredictionHistoryResponse,
  type PredictionRecord,
} from "@krikbuzz/shared";
import { ApiError, requestJson } from "./api";

type AuthRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isBucket(value: unknown): value is PredictionBucket {
  return (
    typeof value === "string" &&
    (PREDICTION_BUCKETS as readonly string[]).includes(value)
  );
}

function isNullableBucket(value: unknown): boolean {
  return value === null || isBucket(value);
}

function isPrediction(value: unknown): value is PredictionRecord {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.matchId === "string" &&
    Number.isSafeInteger(value.cycle) &&
    Number.isSafeInteger(value.innings) &&
    Number.isSafeInteger(value.over) &&
    Number.isSafeInteger(value.displayOver) &&
    isBucket(value.bucket) &&
    (value.status === "pending" ||
      value.status === "settled" ||
      value.status === "void") &&
    typeof value.locked === "boolean" &&
    (value.actualRuns === null || Number.isSafeInteger(value.actualRuns)) &&
    isNullableBucket(value.actualBucket) &&
    (value.points === null || Number.isSafeInteger(value.points)) &&
    typeof value.createdAt === "string" &&
    (value.settledAt === null || typeof value.settledAt === "string")
  );
}

function isEligibility(value: unknown): value is PredictionEligibility {
  return (
    isRecord(value) &&
    typeof value.matchId === "string" &&
    Number.isSafeInteger(value.cycle) &&
    Number.isSafeInteger(value.innings) &&
    (value.matchStatus === "live" || value.matchStatus === "completed") &&
    typeof value.eligible === "boolean" &&
    (value.over === null || Number.isSafeInteger(value.over)) &&
    (value.displayOver === null || Number.isSafeInteger(value.displayOver)) &&
    typeof value.reason === "string" &&
    Number.isSafeInteger(value.currentOver) &&
    typeof value.currentOverStarted === "boolean" &&
    (value.existingPrediction === null ||
      isPrediction(value.existingPrediction))
  );
}

function isLeaderboardEntry(value: unknown): value is LeaderboardEntry {
  return (
    isRecord(value) &&
    Number.isSafeInteger(value.rank) &&
    typeof value.userId === "string" &&
    typeof value.name === "string" &&
    Number.isSafeInteger(value.totalPoints) &&
    Number.isSafeInteger(value.correctPredictions) &&
    Number.isSafeInteger(value.adjacentPredictions) &&
    Number.isSafeInteger(value.settledPredictions)
  );
}

function invalid(): never {
  throw new ApiError(
    "The API returned an invalid prediction response.",
    0,
    "INVALID_RESPONSE",
  );
}

export async function getPredictionEligibility(
  matchId: string,
  request?: AuthRequest,
  signal?: AbortSignal,
): Promise<PredictionEligibility> {
  const path = `/api/matches/${encodeURIComponent(matchId)}/predictions/eligibility`;
  const options: RequestInit = signal ? { signal } : {};
  const response = request
    ? await request<PredictionEligibilityResponse>(path, options)
    : await requestJson<PredictionEligibilityResponse>(path, options);
  if (!isRecord(response) || !isEligibility(response.eligibility)) invalid();
  return response.eligibility;
}

export async function submitPredictionRequest(
  matchId: string,
  payload: CreatePredictionRequest,
  request: AuthRequest,
): Promise<PredictionRecord> {
  const response = await request<CreatePredictionResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!isRecord(response) || !isPrediction(response.prediction)) invalid();
  return response.prediction;
}

export async function getMyPredictions(
  matchId: string,
  request: AuthRequest,
  limit = 30,
  signal?: AbortSignal,
): Promise<PredictionRecord[]> {
  const options: RequestInit = signal ? { signal } : {};
  const response = await request<PredictionHistoryResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions/me?limit=${limit}`,
    options,
  );
  if (
    !isRecord(response) ||
    !Array.isArray(response.predictions) ||
    !response.predictions.every(isPrediction)
  )
    invalid();
  return response.predictions;
}

export async function getLeaderboard(
  matchId: string,
  limit = 25,
  request?: AuthRequest,
  signal?: AbortSignal,
): Promise<LeaderboardResponse> {
  const path = `/api/matches/${encodeURIComponent(matchId)}/leaderboard?limit=${limit}`;
  const options: RequestInit = signal ? { signal } : {};
  const response = request
    ? await request<LeaderboardResponse>(path, options)
    : await requestJson<LeaderboardResponse>(path, options);
  if (
    !isRecord(response) ||
    typeof response.matchId !== "string" ||
    response.scope !== "match_cumulative" ||
    !Array.isArray(response.entries) ||
    !response.entries.every(isLeaderboardEntry) ||
    !(
      response.currentUserEntry === null ||
      isLeaderboardEntry(response.currentUserEntry)
    ) ||
    typeof response.updatedAt !== "string"
  )
    invalid();
  return response;
}
