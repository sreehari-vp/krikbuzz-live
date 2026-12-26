import type {
  AskMatchResponse,
  BallCommentaryRecord,
  CommentaryHistoryResponse,
  InningsSummaryRecord,
  InningsSummaryResponse,
} from "@krikbuzz/shared";
import { ApiError, requestJson } from "./api";

type AuthRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isCommentary(value: unknown): value is BallCommentaryRecord {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.matchId === "string" &&
    Number.isSafeInteger(value.ballSeq) &&
    typeof value.text === "string" &&
    (value.source === "ai" ||
      value.source === "factual" ||
      value.source === "pending")
  );
}

function invalid(): never {
  throw new ApiError(
    "The API returned an invalid AI match response.",
    0,
    "INVALID_RESPONSE",
  );
}

export async function askMatchQuestion(
  matchId: string,
  question: string,
  request?: AuthRequest,
  signal?: AbortSignal,
): Promise<AskMatchResponse> {
  const path = `/api/matches/${encodeURIComponent(matchId)}/ask`;
  const options: RequestInit = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question }),
    ...(signal ? { signal } : {}),
  };
  const response = request
    ? await request<AskMatchResponse>(path, options)
    : await requestJson<AskMatchResponse>(path, options);
  if (
    !isRecord(response) ||
    typeof response.answer !== "string" ||
    (response.source !== "ai" &&
      response.source !== "factual" &&
      response.source !== "refusal") ||
    !Number.isSafeInteger(response.asOfSeq)
  )
    invalid();
  return response;
}

export async function getCommentaryHistory(
  matchId: string,
  options: { limit?: number; before?: number } = {},
  signal?: AbortSignal,
): Promise<CommentaryHistoryResponse> {
  const params = new URLSearchParams();
  params.set("limit", String(options.limit ?? 20));
  if (options.before !== undefined)
    params.set("before", String(options.before));
  const response = await requestJson<CommentaryHistoryResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/commentary?${params.toString()}`,
    signal ? { signal } : {},
  );
  if (
    !isRecord(response) ||
    !Array.isArray(response.entries) ||
    !response.entries.every(isCommentary) ||
    typeof response.hasMore !== "boolean"
  )
    invalid();
  return response;
}

/** Merge live commentary updates and REST entries by ballSeq, preferring AI over factual. */
export function mergeCommentaryEntries(
  existing: BallCommentaryRecord[],
  incoming: BallCommentaryRecord[],
): BallCommentaryRecord[] {
  const bySeq = new Map<number, BallCommentaryRecord>();
  for (const item of existing) bySeq.set(item.ballSeq, item);
  for (const item of incoming) {
    const prev = bySeq.get(item.ballSeq);
    if (!prev || item.source === "ai" || prev.source !== "ai") {
      bySeq.set(item.ballSeq, item);
    }
  }
  return [...bySeq.values()].sort((a, b) => b.ballSeq - a.ballSeq).slice(0, 80);
}

export async function getInningsSummary(
  matchId: string,
  innings: number,
  cycle: number,
  signal?: AbortSignal,
): Promise<InningsSummaryRecord> {
  const response = await requestJson<InningsSummaryResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/innings/${innings}/summary?cycle=${cycle}`,
    signal ? { signal } : {},
  );
  if (
    !isRecord(response) ||
    !isRecord(response.summary) ||
    typeof response.summary.overview !== "string" ||
    !Array.isArray(response.summary.highlights)
  )
    invalid();
  return response.summary;
}
