import { useCallback, useEffect, useRef, useState } from "react";
import type { MatchAnalyticsResponse, MatchDetail } from "@krikbuzz/shared";
import { ApiError } from "../lib/api";
import { getMatchAnalytics } from "../lib/analyticsApi";
import type { StreamStatus } from "../lib/matchStream";

function isAborted(error: unknown): boolean {
  return (
    (error instanceof ApiError && error.code === "ABORTED") ||
    (error instanceof DOMException && error.name === "AbortError")
  );
}

/**
 * Fetches analytics only when the Analytics tab is visible, coalescing live
 * updates to avoid firing overlapping requests or extra WebSocket connections.
 */
export function useMatchAnalytics({
  matchId,
  match,
  active,
  connection,
}: {
  matchId: string;
  match: MatchDetail;
  active: boolean;
  connection: StreamStatus;
}) {
  const [state, setState] = useState<{
    matchId: string;
    data: MatchAnalyticsResponse;
  } | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const inFlightRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFetchedRef = useRef<{
    matchId: string;
    cycle: number;
    seq: number;
  } | null>(null);
  const prevTickRef = useRef(refreshTick);

  // Coarse live invalidation key: refresh on over/innings/cycle change or reconnect,
  // coalesced every 1.5s to stay gentle on the API while remaining lively.
  const triggerKey = `${match.cycle}:${match.innings}:${match.score.legalBalls}:${match.status}:${connection}`;

  useEffect(() => {
    if (!active) return;
    const prev = lastFetchedRef.current;
    const sameCycle = prev?.matchId === matchId && prev.cycle === match.cycle;
    const isRetry = prevTickRef.current !== refreshTick;
    prevTickRef.current = refreshTick;
    const immediate = !sameCycle || prev.seq === 0 || isRetry;

    const runFetch = () => {
      timerRef.current = null;
      if (inFlightRef.current) return;
      const controller = new AbortController();
      inFlightRef.current = controller;
      void getMatchAnalytics(matchId, { cycle: match.cycle }, controller.signal)
        .then((response) => {
          if (controller.signal.aborted) return;
          // Ignore outdated cycle responses if a rollover happened while fetching.
          if (response.cycle !== match.cycle) return;
          lastFetchedRef.current = {
            matchId,
            cycle: response.cycle,
            seq: response.latestSeq,
          };
          setState({ matchId, data: response });
          setError(null);
          setLoadedFor(`${matchId}:${match.cycle}`);
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted && !isAborted(cause)) {
            setError(
              cause instanceof Error
                ? cause.message
                : "Match analytics are unavailable.",
            );
            setLoadedFor(`${matchId}:${match.cycle}`);
          }
        })
        .finally(() => {
          if (inFlightRef.current === controller) inFlightRef.current = null;
        });
    };

    if (immediate) {
      runFetch();
    } else if (!timerRef.current) {
      timerRef.current = setTimeout(runFetch, 1_500);
    }

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [active, matchId, match.cycle, triggerKey, connection, refreshTick]);

  // Cancel any in-flight request when switching match or unmounting.
  useEffect(() => {
    return () => {
      inFlightRef.current?.abort();
      inFlightRef.current = null;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [matchId]);

  const retry = useCallback(() => {
    setError(null);
    setRefreshTick((t) => t + 1);
  }, []);

  const data =
    state?.matchId === matchId && state.data.cycle === match.cycle
      ? state.data
      : null;

  return {
    analytics: data,
    loading: active && loadedFor !== `${matchId}:${match.cycle}` && !data,
    error,
    stale:
      connection === "reconnecting" ||
      connection === "disconnected" ||
      connection === "error",
    retry,
  };
}
