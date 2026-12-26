import { useCallback, useEffect, useRef, useState } from "react";
import type {
  LeaderboardResponse,
  MatchDetail,
  PredictionBucket,
  PredictionEligibility,
  PredictionRecord,
} from "@krikbuzz/shared";
import { useAuth } from "../features/auth/useAuth";
import { ApiError } from "../lib/api";
import {
  getLeaderboard,
  getMyPredictions,
  getPredictionEligibility,
  submitPredictionRequest,
} from "../lib/predictionApi";

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Prediction data is unavailable.";
}

function isAborted(error: unknown): boolean {
  return (
    (error instanceof ApiError && error.code === "ABORTED") ||
    (error instanceof DOMException && error.name === "AbortError")
  );
}

interface TargetedNotice {
  targetKey: string;
  message: string;
}

export function usePredictions({
  matchId,
  match,
  leaderboardVersion,
  leaderboardLimit = 25,
  historyLimit = 30,
  includeHistory = true,
}: {
  matchId: string | null;
  match: MatchDetail | null;
  leaderboardVersion: number;
  leaderboardLimit?: number;
  historyLimit?: number;
  includeHistory?: boolean;
}) {
  const { user, request } = useAuth();
  const [eligibilityState, setEligibilityState] = useState<{
    matchId: string;
    data: PredictionEligibility;
  } | null>(null);
  const [historyState, setHistoryState] = useState<{
    matchId: string;
    userId: string;
    data: PredictionRecord[];
  } | null>(null);
  const [leaderboardState, setLeaderboardState] = useState<{
    matchId: string;
    data: LeaderboardResponse;
  } | null>(null);
  const [eligibilityLoadedFor, setEligibilityLoadedFor] = useState<
    string | null
  >(null);
  const [leaderboardLoadedFor, setLeaderboardLoadedFor] = useState<
    string | null
  >(null);
  const [historyLoadedFor, setHistoryLoadedFor] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitErrorState, setSubmitErrorState] =
    useState<TargetedNotice | null>(null);
  const [submitNoticeState, setSubmitNoticeState] =
    useState<TargetedNotice | null>(null);
  const [eligibilityError, setEligibilityError] = useState<string | null>(null);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Derive coarse trigger key so eligibility refreshes only on over/innings/cycle
  // boundaries or when the first ball of a new over starts, avoiding per-ball spam.
  const currentOver = match
    ? Math.min(19, Math.floor(match.score.legalBalls / 6))
    : 0;
  const currentOverStarted = Boolean(
    match &&
    match.recentBalls.some(
      (ball) =>
        ball.cycle === match.cycle &&
        ball.innings === match.innings &&
        ball.over === currentOver,
    ),
  );
  const stateKey = match
    ? `${match.cycle}:${match.innings}:${currentOver}:${currentOverStarted}:${match.status}`
    : "none";

  const mountedRef = useRef(true);
  const submitBusyRef = useRef(false);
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

  const userId = user?.id ?? null;
  const eligibility =
    matchId && eligibilityState?.matchId === matchId
      ? eligibilityState.data
      : null;
  const history =
    matchId &&
    userId &&
    includeHistory &&
    historyState?.matchId === matchId &&
    historyState.userId === userId
      ? historyState.data
      : [];
  const leaderboard =
    matchId && leaderboardState?.matchId === matchId
      ? leaderboardState.data
      : null;
  const targetKey = eligibility
    ? `${eligibility.cycle}:${eligibility.innings}:${eligibility.over ?? "none"}`
    : "none";
  const submitError =
    submitErrorState?.targetKey === targetKey ? submitErrorState.message : null;
  const submitNotice =
    submitNoticeState?.targetKey === targetKey
      ? submitNoticeState.message
      : null;

  useEffect(() => {
    if (!matchId) return;
    const controller = new AbortController();
    const authReq = userId ? requestRef.current : undefined;

    void getPredictionEligibility(matchId, authReq, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) {
          setEligibilityState({ matchId, data: next });
          setEligibilityError(null);
          setEligibilityLoadedFor(matchId);
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted && !isAborted(cause)) {
          setEligibilityError(errorMessage(cause));
          setEligibilityLoadedFor(matchId);
        }
      });

    if (userId && includeHistory) {
      const historyKey = `${matchId}:${userId}`;
      void getMyPredictions(
        matchId,
        requestRef.current,
        historyLimit,
        controller.signal,
      )
        .then((next) => {
          if (!controller.signal.aborted) {
            setHistoryState({ matchId, userId, data: next });
            setHistoryError(null);
            setHistoryLoadedFor(historyKey);
          }
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted && !isAborted(cause)) {
            setHistoryError(errorMessage(cause));
            setHistoryLoadedFor(historyKey);
          }
        });
    }

    return () => controller.abort();
  }, [
    matchId,
    userId,
    stateKey,
    leaderboardVersion,
    refreshTick,
    includeHistory,
    historyLimit,
  ]);

  useEffect(() => {
    if (!matchId) return;
    const controller = new AbortController();
    const authReq = userId ? requestRef.current : undefined;
    void getLeaderboard(matchId, leaderboardLimit, authReq, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) {
          setLeaderboardState({ matchId, data: next });
          setLeaderboardError(null);
          setLeaderboardLoadedFor(matchId);
        }
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted && !isAborted(cause)) {
          setLeaderboardError(errorMessage(cause));
          setLeaderboardLoadedFor(matchId);
        }
      });
    return () => controller.abort();
  }, [matchId, userId, leaderboardLimit, leaderboardVersion, refreshTick]);

  const refresh = useCallback(() => {
    setRefreshTick((tick) => tick + 1);
  }, []);

  const submit = useCallback(
    async (bucket: PredictionBucket): Promise<boolean> => {
      if (!matchId || !eligibility || !userId || submitBusyRef.current)
        return false;
      if (!eligibility.eligible || eligibility.over === null) return false;
      const activeTargetKey = `${eligibility.cycle}:${eligibility.innings}:${eligibility.over}`;
      submitBusyRef.current = true;
      setSubmitting(true);
      setSubmitErrorState(null);
      setSubmitNoticeState(null);
      try {
        const prediction = await submitPredictionRequest(
          matchId,
          {
            innings: eligibility.innings,
            over: eligibility.over,
            bucket,
            cycle: eligibility.cycle,
          },
          requestRef.current,
        );
        if (!mountedRef.current) return true;
        setEligibilityState((previous) =>
          previous &&
          previous.matchId === matchId &&
          previous.data.cycle === prediction.cycle &&
          previous.data.innings === prediction.innings &&
          previous.data.over === prediction.over
            ? {
                matchId,
                data: {
                  ...previous.data,
                  eligible: false,
                  reason: "already_predicted",
                  existingPrediction: prediction,
                },
              }
            : previous,
        );
        setHistoryState((previous) => {
          const prior =
            previous?.matchId === matchId && previous.userId === userId
              ? previous.data
              : [];
          return {
            matchId,
            userId,
            data: [
              prediction,
              ...prior.filter((item) => item.id !== prediction.id),
            ].slice(0, historyLimit),
          };
        });
        setSubmitNoticeState({
          targetKey: activeTargetKey,
          message: `Locked in ${prediction.bucket} runs for Innings ${prediction.innings}, Over ${prediction.displayOver}.`,
        });
        return true;
      } catch (cause: unknown) {
        if (!mountedRef.current) return false;
        setSubmitErrorState({
          targetKey: activeTargetKey,
          message: errorMessage(cause),
        });
        setRefreshTick((tick) => tick + 1);
        return false;
      } finally {
        submitBusyRef.current = false;
        if (mountedRef.current) setSubmitting(false);
      }
    },
    [matchId, eligibility, userId, historyLimit],
  );

  const historyKey = matchId && userId ? `${matchId}:${userId}` : null;
  return {
    eligibility,
    history,
    leaderboard,
    eligibilityLoading: Boolean(matchId && eligibilityLoadedFor !== matchId),
    leaderboardLoading: Boolean(matchId && leaderboardLoadedFor !== matchId),
    historyLoading: Boolean(
      includeHistory && historyKey && historyLoadedFor !== historyKey,
    ),
    eligibilityError,
    leaderboardError,
    historyError,
    submitting,
    submitError,
    submitNotice,
    submit,
    refresh,
  };
}
