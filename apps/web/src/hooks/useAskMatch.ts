import { useCallback, useEffect, useRef, useState } from "react";
import { ASK_MAX_LENGTH, type AskMatchResponse } from "@krikbuzz/shared";
import { useAuth } from "../features/auth/useAuth";
import { ApiError } from "../lib/api";
import { askMatchQuestion } from "../lib/aiMatchApi";

function isAborted(error: unknown): boolean {
  return (
    (error instanceof ApiError && error.code === "ABORTED") ||
    (error instanceof DOMException && error.name === "AbortError")
  );
}

export function useAskMatch(matchId: string | null) {
  const { user, request } = useAuth();
  const [answerState, setAnswerState] = useState<{
    matchId: string;
    data: AskMatchResponse;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorState, setErrorState] = useState<{
    matchId: string;
    message: string;
  } | null>(null);

  const activeControllerRef = useRef<AbortController | null>(null);
  const requestRef = useRef(request);
  useEffect(() => {
    requestRef.current = request;
  }, [request]);

  // Cancel any in-flight request when switching matches or unmounting.
  useEffect(() => {
    return () => {
      activeControllerRef.current?.abort();
      activeControllerRef.current = null;
    };
  }, [matchId]);

  const ask = useCallback(
    async (rawQuestion: string): Promise<boolean> => {
      if (!matchId || activeControllerRef.current) return false;
      const question = rawQuestion.trim();
      if (!question || question.length > ASK_MAX_LENGTH) {
        setErrorState({
          matchId,
          message: `Question must be between 1 and ${ASK_MAX_LENGTH} characters.`,
        });
        return false;
      }
      const controller = new AbortController();
      activeControllerRef.current = controller;
      setLoading(true);
      setErrorState(null);
      try {
        const result = await askMatchQuestion(
          matchId,
          question,
          user ? requestRef.current : undefined,
          controller.signal,
        );
        if (controller.signal.aborted) return false;
        setAnswerState({ matchId, data: result });
        return true;
      } catch (cause: unknown) {
        if (!controller.signal.aborted && !isAborted(cause)) {
          setErrorState({
            matchId,
            message:
              cause instanceof Error
                ? cause.message
                : "Could not answer that question right now.",
          });
        }
        return false;
      } finally {
        if (activeControllerRef.current === controller) {
          activeControllerRef.current = null;
          setLoading(false);
        }
      }
    },
    [matchId, user],
  );

  const clearError = useCallback(() => setErrorState(null), []);

  return {
    answer:
      matchId && answerState?.matchId === matchId ? answerState.data : null,
    loading,
    error:
      matchId && errorState?.matchId === matchId ? errorState.message : null,
    ask,
    clearError,
  };
}
