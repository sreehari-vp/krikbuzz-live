import {
  CHAT_DEFAULT_LIMIT,
  type ChatHistoryResponse,
  type ChatMessageRecord,
  type CreateChatRequest,
  type CreateChatResponse,
} from "@krikbuzz/shared";
import { ApiError, requestJson } from "./api";

type AuthRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isChatMessage(value: unknown): value is ChatMessageRecord {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.matchId === "string" &&
    Number.isSafeInteger(value.seq) &&
    Number(value.seq) >= 1 &&
    (value.cycle === null || Number.isSafeInteger(value.cycle)) &&
    typeof value.userId === "string" &&
    typeof value.name === "string" &&
    typeof value.text === "string" &&
    typeof value.createdAt === "string"
  );
}

function invalid(): never {
  throw new ApiError(
    "The API returned an invalid chat response.",
    0,
    "INVALID_RESPONSE",
  );
}

export async function getChatHistory(
  matchId: string,
  options: { limit?: number; before?: number; since?: number } = {},
  signal?: AbortSignal,
): Promise<ChatHistoryResponse> {
  const params = new URLSearchParams();
  params.set("limit", String(options.limit ?? CHAT_DEFAULT_LIMIT));
  if (options.before !== undefined)
    params.set("before", String(options.before));
  if (options.since !== undefined) params.set("since", String(options.since));
  const response = await requestJson<ChatHistoryResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/chat?${params.toString()}`,
    signal ? { signal } : {},
  );
  if (
    !isRecord(response) ||
    typeof response.matchId !== "string" ||
    !Array.isArray(response.messages) ||
    !response.messages.every(isChatMessage) ||
    typeof response.hasMore !== "boolean" ||
    !(
      response.nextBefore === null || Number.isSafeInteger(response.nextBefore)
    ) ||
    !Number.isSafeInteger(response.latestSeq)
  )
    invalid();
  return response;
}

export async function sendChatMessage(
  matchId: string,
  payload: CreateChatRequest,
  request: AuthRequest,
): Promise<ChatMessageRecord> {
  const response = await request<CreateChatResponse>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!isRecord(response) || !isChatMessage(response.message)) invalid();
  return response.message;
}
