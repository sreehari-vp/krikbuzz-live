import type {
  BallEvent,
  BallHistoryResponse,
  MatchDetail,
  MatchDetailResponse,
  MatchSummary,
  MatchesResponse,
} from "@krikbuzz/shared";
import { ApiError, requestJson } from "./api";
import { parseStreamMessage } from "./matchStream";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function score(value: unknown): boolean {
  return (
    record(value) &&
    Number.isSafeInteger(value.runs) &&
    Number.isSafeInteger(value.wickets) &&
    Number.isSafeInteger(value.legalBalls) &&
    typeof value.overs === "string"
  );
}

function team(value: unknown): boolean {
  return (
    record(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.shortName === "string" &&
    typeof value.brandColor === "string"
  );
}

function nullableNumber(value: unknown): boolean {
  return (
    value === null || (typeof value === "number" && Number.isFinite(value))
  );
}

function nullableString(value: unknown): boolean {
  return value === null || typeof value === "string";
}

function ball(value: unknown): value is BallEvent {
  return (
    record(value) && parseStreamMessage(JSON.stringify(value))?.type === "ball"
  );
}

function innings(value: unknown): boolean {
  return (
    record(value) &&
    Number.isSafeInteger(value.number) &&
    typeof value.battingTeamId === "string" &&
    typeof value.bowlingTeamId === "string" &&
    score(value.score) &&
    Number.isSafeInteger(value.extras) &&
    nullableNumber(value.target) &&
    typeof value.complete === "boolean" &&
    nullableString(value.strikerId) &&
    nullableString(value.nonStrikerId) &&
    nullableString(value.bowlerId) &&
    typeof value.freeHit === "boolean" &&
    record(value.partnership) &&
    Number.isSafeInteger(value.partnership.runs) &&
    Number.isSafeInteger(value.partnership.balls) &&
    Array.isArray(value.batting) &&
    value.batting.every(
      (line: unknown) =>
        record(line) &&
        typeof line.playerId === "string" &&
        typeof line.name === "string" &&
        [line.runs, line.balls, line.fours, line.sixes].every(
          Number.isSafeInteger,
        ) &&
        nullableNumber(line.strikeRate) &&
        typeof line.dismissed === "boolean" &&
        nullableString(line.dismissal),
    ) &&
    Array.isArray(value.bowling) &&
    value.bowling.every(
      (line: unknown) =>
        record(line) &&
        typeof line.playerId === "string" &&
        typeof line.name === "string" &&
        [line.legalBalls, line.runsConceded, line.wickets].every(
          Number.isSafeInteger,
        ) &&
        typeof line.overs === "string" &&
        nullableNumber(line.economy),
    ) &&
    Array.isArray(value.fallOfWickets) &&
    value.fallOfWickets.every(
      (wicket: unknown) =>
        record(wicket) &&
        [wicket.seq, wicket.score, wicket.wickets].every(
          Number.isSafeInteger,
        ) &&
        typeof wicket.playerId === "string" &&
        typeof wicket.over === "string",
    )
  );
}

function summary(value: unknown): value is MatchSummary {
  return (
    record(value) &&
    typeof value.id === "string" &&
    team(value.homeTeam) &&
    team(value.awayTeam) &&
    typeof value.venue === "string" &&
    value.format === "T20" &&
    (value.status === "live" || value.status === "completed") &&
    Number.isSafeInteger(value.cycle) &&
    Number.isSafeInteger(value.innings) &&
    Number.isSafeInteger(value.latestSeq) &&
    typeof value.battingTeamId === "string" &&
    score(value.score) &&
    Array.isArray(value.inningsScores) &&
    value.inningsScores.every(
      (item: unknown) =>
        record(item) &&
        Number.isSafeInteger(item.number) &&
        typeof item.battingTeamId === "string" &&
        score(item.score),
    ) &&
    nullableNumber(value.target) &&
    nullableNumber(value.runsRemaining) &&
    Number.isSafeInteger(value.legalBallsRemaining) &&
    nullableNumber(value.currentRunRate) &&
    nullableNumber(value.requiredRunRate) &&
    nullableString(value.lastResult) &&
    nullableString(value.result)
  );
}

function detail(value: unknown): value is MatchDetail {
  return (
    summary(value) &&
    record(value) &&
    Array.isArray(value.inningsDetails) &&
    value.inningsDetails.every(innings) &&
    Array.isArray(value.recentBalls) &&
    value.recentBalls.every(ball)
  );
}

function malformed(): never {
  throw new ApiError(
    "The API returned an invalid match response.",
    0,
    "INVALID_RESPONSE",
  );
}

export async function getMatches(
  signal?: AbortSignal,
): Promise<MatchSummary[]> {
  const response = await requestJson<MatchesResponse>(
    "/api/matches",
    signal ? { signal } : {},
  );
  if (
    !record(response) ||
    !Array.isArray(response.matches) ||
    !response.matches.every(summary)
  )
    malformed();
  return response.matches;
}

export async function getMatch(
  id: string,
  signal?: AbortSignal,
): Promise<MatchDetail> {
  const response = await requestJson<MatchDetailResponse>(
    `/api/matches/${encodeURIComponent(id)}`,
    signal ? { signal } : {},
  );
  if (!record(response) || !detail(response.match) || response.match.id !== id)
    malformed();
  return response.match;
}

export async function getBalls(
  id: string,
  since: number,
  signal?: AbortSignal,
): Promise<BallEvent[]> {
  if (!Number.isSafeInteger(since) || since < 0)
    throw new ApiError("Invalid ball cursor.", 0, "INVALID_CURSOR");
  const response = await requestJson<BallHistoryResponse>(
    `/api/matches/${encodeURIComponent(id)}/balls?since=${since}`,
    signal ? { signal } : {},
  );
  if (
    !record(response) ||
    !Array.isArray(response.balls) ||
    !response.balls.every(
      (event: unknown) => ball(event) && event.matchId === id,
    )
  )
    malformed();
  return response.balls;
}
