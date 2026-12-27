import type { MatchAnalyticsResponse } from "@krikbuzz/shared";
import { ApiError, requestJson } from "./api";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function getMatchAnalytics(
  matchId: string,
  options: { cycle?: number; innings?: number } = {},
  signal?: AbortSignal,
): Promise<MatchAnalyticsResponse> {
  const params = new URLSearchParams();
  if (options.cycle !== undefined) params.set("cycle", String(options.cycle));
  if (options.innings !== undefined)
    params.set("innings", String(options.innings));
  const qs = params.toString();
  const response = await requestJson<MatchAnalyticsResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/analytics${qs ? `?${qs}` : ""}`,
    signal ? { signal } : {},
  );
  if (
    !isRecord(response) ||
    typeof response.matchId !== "string" ||
    !Number.isSafeInteger(response.cycle) ||
    !Number.isSafeInteger(response.latestSeq) ||
    !Array.isArray(response.innings)
  ) {
    throw new ApiError(
      "The API returned an invalid analytics response.",
      0,
      "INVALID_RESPONSE",
    );
  }
  return response;
}
