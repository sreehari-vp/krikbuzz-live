import { useCallback, useEffect, useRef, useState } from "react";
import {
  CHAT_DEFAULT_LIMIT,
  CHAT_MAX_LENGTH,
  type ChatEvent,
  type ChatMessageRecord,
} from "@krikbuzz/shared";
import { useAuth } from "../features/auth/useAuth";
import { ApiError } from "../lib/api";
import { getChatHistory, sendChatMessage } from "../lib/chatApi";

const MAX_RETAINED_MESSAGES = 200;

function isAborted(error: unknown): boolean {
  return (
    (error instanceof ApiError && error.code === "ABORTED") ||
    (error instanceof DOMException && error.name === "AbortError")
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401)
      return "Your session expired. Please log in again to chat.";
    return error.message;
  }
  return error instanceof Error ? error.message : "Chat is unavailable.";
}

/** Merge incoming messages by durable id/seq, keeping ascending chronological order. */
export function mergeChatMessages(
  existing: ChatMessageRecord[],
  incoming: ChatMessageRecord[],
  matchId: string,
): ChatMessageRecord[] {
  const map = new Map<string, ChatMessageRecord>();
  for (const item of existing) {
    if (item.matchId === matchId) map.set(item.id, item);
  }
  for (const item of incoming) {
    if (item.matchId === matchId) map.set(item.id, item);
  }
  const merged = [...map.values()].sort(
    (a, b) => a.seq - b.seq || a.id.localeCompare(b.id),
  );
  return merged.length > MAX_RETAINED_MESSAGES
    ? merged.slice(merged.length - MAX_RETAINED_MESSAGES)
    : merged;
}

interface ChatBucket {
  matchId: string;
  messages: ChatMessageRecord[];
  hasMore: boolean;
  nextBefore: number | null;
}

export function useMatchChat(matchId: string | null, reconnectVersion: number) {
  const { user, request } = useAuth();
  const [bucket, setBucket] = useState<ChatBucket | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<{
    matchId: string;
    message: string;
    code: string;
  } | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const mountedRef = useRef(true);
  const sendingRef = useRef(false);
  const highestSeqRef = useRef<{ matchId: string; seq: number } | null>(null);
  const requestRef = useRef(request);
  useEffect(() => {
    requestRef.current = request;
  }, [request]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const recordHighest = useCallback(
    (targetMatchId: string, messages: ChatMessageRecord[]) => {
      const maxSeq = messages.reduce(
        (max, item) => (item.seq > max ? item.seq : max),
        0,
      );
      if (maxSeq === 0) return;
      const current = highestSeqRef.current;
      if (!current || current.matchId !== targetMatchId) {
        highestSeqRef.current = { matchId: targetMatchId, seq: maxSeq };
      } else if (maxSeq > current.seq) {
        current.seq = maxSeq;
      }
    },
    [],
  );

  // Initial load & reconnect recovery using durable chat cursor.
  useEffect(() => {
    if (!matchId) return;
    const controller = new AbortController();
    const knownSeq =
      highestSeqRef.current?.matchId === matchId
        ? highestSeqRef.current.seq
        : 0;
    const query =
      reconnectVersion > 0 && knownSeq > 0
        ? { limit: CHAT_DEFAULT_LIMIT, since: knownSeq }
        : { limit: CHAT_DEFAULT_LIMIT };

    void getChatHistory(matchId, query, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setBucket((previous) => {
          const prior = previous?.matchId === matchId ? previous.messages : [];
          const merged = mergeChatMessages(prior, response.messages, matchId);
          recordHighest(matchId, merged);
          if (query.since !== undefined && previous?.matchId === matchId) {
            return {
              matchId,
              messages: merged,
              hasMore: previous.hasMore,
              nextBefore: previous.nextBefore,
            };
          }
          return {
            matchId,
            messages: merged,
            hasMore: response.hasMore,
            nextBefore: response.nextBefore,
          };
        });
        setHistoryError(null);
        setLoadedFor(matchId);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted && !isAborted(cause)) {
          setHistoryError(errorMessage(cause));
          setLoadedFor(matchId);
        }
      });
    return () => controller.abort();
  }, [matchId, reconnectVersion, retryTick, recordHighest]);

  const receiveLiveMessage = useCallback(
    (event: ChatEvent) => {
      if (!matchId || event.matchId !== matchId) return;
      setBucket((previous) => {
        const prior = previous?.matchId === matchId ? previous.messages : [];
        const merged = mergeChatMessages(prior, [event.message], matchId);
        recordHighest(matchId, merged);
        return {
          matchId,
          messages: merged,
          hasMore: previous?.matchId === matchId ? previous.hasMore : false,
          nextBefore:
            previous?.matchId === matchId ? previous.nextBefore : null,
        };
      });
    },
    [matchId, recordHighest],
  );

  const loadOlder = useCallback(async () => {
    if (
      !matchId ||
      !bucket ||
      bucket.matchId !== matchId ||
      !bucket.hasMore ||
      bucket.nextBefore === null ||
      loadingOlder
    )
      return false;
    setLoadingOlder(true);
    try {
      const response = await getChatHistory(matchId, {
        limit: CHAT_DEFAULT_LIMIT,
        before: bucket.nextBefore,
      });
      if (!mountedRef.current) return false;
      setBucket((previous) => {
        if (!previous || previous.matchId !== matchId) return previous;
        const merged = mergeChatMessages(
          response.messages,
          previous.messages,
          matchId,
        );
        return {
          matchId,
          messages: merged,
          hasMore: response.hasMore,
          nextBefore: response.nextBefore,
        };
      });
      setHistoryError(null);
      return true;
    } catch (cause: unknown) {
      if (mountedRef.current && !isAborted(cause)) {
        setHistoryError(errorMessage(cause));
      }
      return false;
    } finally {
      if (mountedRef.current) setLoadingOlder(false);
    }
  }, [matchId, bucket, loadingOlder]);

  const send = useCallback(
    async (rawText: string): Promise<boolean> => {
      if (!matchId || !user || sendingRef.current) return false;
      const text = rawText.trim();
      if (!text || text.length > CHAT_MAX_LENGTH) {
        setSendError({
          matchId,
          code: "VALIDATION_ERROR",
          message: `Message must be between 1 and ${CHAT_MAX_LENGTH} characters.`,
        });
        return false;
      }
      sendingRef.current = true;
      setSending(true);
      setSendError(null);
      try {
        const message = await sendChatMessage(
          matchId,
          { text },
          requestRef.current,
        );
        if (!mountedRef.current) return true;
        setBucket((previous) => {
          const prior = previous?.matchId === matchId ? previous.messages : [];
          const merged = mergeChatMessages(prior, [message], matchId);
          recordHighest(matchId, merged);
          return {
            matchId,
            messages: merged,
            hasMore: previous?.matchId === matchId ? previous.hasMore : false,
            nextBefore:
              previous?.matchId === matchId ? previous.nextBefore : null,
          };
        });
        return true;
      } catch (cause: unknown) {
        if (!mountedRef.current) return false;
        setSendError({
          matchId,
          code: cause instanceof ApiError ? cause.code : "ERROR",
          message: errorMessage(cause),
        });
        return false;
      } finally {
        sendingRef.current = false;
        if (mountedRef.current) setSending(false);
      }
    },
    [matchId, user, recordHighest],
  );

  const retry = useCallback(() => {
    setRetryTick((tick) => tick + 1);
  }, []);

  const clearSendError = useCallback(() => setSendError(null), []);

  const active = matchId && bucket?.matchId === matchId ? bucket : null;
  return {
    messages: active?.messages ?? [],
    hasMore: active?.hasMore ?? false,
    loading: Boolean(matchId && loadedFor !== matchId),
    loadingOlder,
    sending,
    historyError,
    sendError: sendError?.matchId === matchId ? sendError : null,
    receiveLiveMessage,
    loadOlder,
    send,
    retry,
    clearSendError,
  };
}
