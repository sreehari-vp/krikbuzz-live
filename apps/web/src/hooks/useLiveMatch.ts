import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BallEvent,
  ChatEvent,
  CommentaryEvent,
  InningsSummaryEvent,
  MatchDetail,
  MatchSummary,
} from "@krikbuzz/shared";
import { ApiError } from "../lib/api";
import { getMatch, getMatches } from "../lib/matchApi";
import { MatchStream, type StreamStatus } from "../lib/matchStream";
import {
  loadOfflineScorecard,
  saveOfflineScorecard,
} from "../lib/offlineScorecard";

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Match data is unavailable.";
}

export function applyBall(match: MatchDetail, ball: BallEvent): MatchDetail {
  if (ball.matchId !== match.id || ball.seq !== match.latestSeq + 1)
    throw new Error("Unexpected delivery sequence");
  const sameInnings =
    ball.cycle === match.cycle && ball.innings === match.innings;
  const score = sameInnings ? ball.score : match.score;
  const runsRemaining =
    match.target === null || !sameInnings
      ? match.runsRemaining
      : Math.max(0, match.target - score.runs);
  const legalBallsRemaining = sameInnings
    ? Math.max(0, 120 - score.legalBalls)
    : match.legalBallsRemaining;
  const rate = (runs: number, balls: number): number | null =>
    balls ? (runs * 6) / balls : null;
  return {
    ...match,
    latestSeq: ball.seq,
    score,
    inningsScores: sameInnings
      ? match.inningsScores.map((inning) =>
          inning.number === match.innings ? { ...inning, score } : inning,
        )
      : match.inningsScores,
    runsRemaining,
    legalBallsRemaining,
    currentRunRate: sameInnings
      ? rate(score.runs, score.legalBalls)
      : match.currentRunRate,
    requiredRunRate:
      sameInnings && runsRemaining !== null
        ? rate(runsRemaining, legalBallsRemaining)
        : match.requiredRunRate,
    recentBalls: [...match.recentBalls, ball].slice(-12),
  };
}

export function isTransitioning(match: MatchDetail | null): boolean {
  const last = match?.recentBalls.at(-1);
  return Boolean(
    last && (last.cycle !== match?.cycle || last.innings !== match?.innings),
  );
}

/** Keep the socket cursor intact while incorporating a detail read that raced a ball. */
export function reconcileSnapshot(
  snapshot: MatchDetail,
  applied: MatchDetail,
): MatchDetail | null {
  if (snapshot.id !== applied.id || snapshot.latestSeq > applied.latestSeq)
    return null;
  if (snapshot.latestSeq === applied.latestSeq) return snapshot;
  const later = applied.recentBalls.filter(
    (ball) => ball.seq > snapshot.latestSeq,
  );
  if (
    later.length !== applied.latestSeq - snapshot.latestSeq ||
    later[0]?.seq !== snapshot.latestSeq + 1
  )
    return null;
  try {
    return later.reduce(applyBall, snapshot);
  } catch {
    return null;
  }
}

export function useMatchDirectory() {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void getMatches(controller.signal)
      .then(setMatches)
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(message(cause));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt]);
  return {
    matches,
    loading,
    error,
    retry: () => {
      setLoading(true);
      setError(null);
      setAttempt((value) => value + 1);
    },
  };
}

export function useLiveMatch(
  id: string | null,
  options: {
    onChat?: (event: ChatEvent) => void;
    onCommentary?: (event: CommentaryEvent) => void;
    onSummary?: (event: InningsSummaryEvent) => void;
  } = {},
) {
  const [match, setMatch] = useState<MatchDetail | null>(null);
  const [loading, setLoading] = useState(Boolean(id));
  const [error, setError] = useState<string | null>(null);
  const [connection, setConnection] = useState<StreamStatus>("disconnected");
  const [scorecardSyncing, setScorecardSyncing] = useState(false);
  const [leaderboardVersion, setLeaderboardVersion] = useState(0);
  const [chatReconnectVersion, setChatReconnectVersion] = useState(0);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const current = useRef<MatchDetail | null>(null);
  const onChatRef = useRef(options.onChat);
  const onCommentaryRef = useRef(options.onCommentary);
  const onSummaryRef = useRef(options.onSummary);
  useEffect(() => {
    onChatRef.current = options.onChat;
    onCommentaryRef.current = options.onCommentary;
    onSummaryRef.current = options.onSummary;
  }, [options.onChat, options.onCommentary, options.onSummary]);
  const retry = useCallback(() => {
    setLoadedId(null);
    setMatch(null);
    setError(null);
    setConnection("disconnected");
    setScorecardSyncing(false);
    setLoading(true);
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    current.current = null;
    if (!id) return;
    let active = true;
    let stream: MatchStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let refreshController: AbortController | null = null;
    let refreshAgain = false;
    const initialController = new AbortController();

    const scheduleRefresh = (delay = 80) => {
      if (!active) return;
      if (refreshController) {
        refreshAgain = true;
        return;
      }
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        const controller = new AbortController();
        refreshController = controller;
        let retryDelay = 80;
        void getMatch(id, controller.signal)
          .then((snapshot) => {
            if (!active || controller.signal.aborted) return;
            const applied = current.current;
            if (!applied) return;
            const reconciled = reconcileSnapshot(snapshot, applied);
            if (!reconciled) {
              refreshAgain = true;
              retryDelay = 500;
              return;
            }
            current.current = reconciled;
            setMatch(reconciled);
            setOfflineSavedAt(null);
            void saveOfflineScorecard(reconciled);
            const caughtUp = snapshot.latestSeq === applied.latestSeq;
            setScorecardSyncing(!caughtUp);
            refreshAgain = !caughtUp;
            setError(null);
          })
          .catch((cause: unknown) => {
            if (
              !active ||
              controller.signal.aborted ||
              (cause instanceof ApiError && cause.code === "ABORTED")
            )
              return;
            setError(message(cause));
            refreshAgain = true;
            retryDelay = 2000;
          })
          .finally(() => {
            if (refreshController === controller) refreshController = null;
            if (active && refreshAgain) {
              refreshAgain = false;
              scheduleRefresh(retryDelay);
            }
          });
      }, delay);
    };

    void getMatch(id, initialController.signal)
      .then((snapshot) => {
        if (!active) return;
        current.current = snapshot;
        setMatch(snapshot);
        setOfflineSavedAt(null);
        void saveOfflineScorecard(snapshot);
        setLoadedId(id);
        setLoading(false);
        stream = new MatchStream(
          id,
          snapshot.latestSeq,
          (state) => {
            if (!active) return;
            setConnection(state.status);
            if (state.status === "connected" && state.reconnects > 0) {
              scheduleRefresh();
              setLeaderboardVersion((version) => version + 1);
              setChatReconnectVersion((version) => version + 1);
            }
            if (state.status === "error" && state.error) setError(state.error);
          },
          (ball) => {
            const previous = current.current;
            if (!previous) throw new Error("Match snapshot missing");
            const next = applyBall(previous, ball);
            current.current = next;
            setMatch(next);
            setScorecardSyncing(true);
            scheduleRefresh();
          },
          () => {
            if (!active) return;
            setLeaderboardVersion((version) => version + 1);
          },
          (event) => {
            if (!active) return;
            onChatRef.current?.(event);
          },
          (event) => {
            if (!active) return;
            onCommentaryRef.current?.(event);
          },
          (event) => {
            if (!active) return;
            onSummaryRef.current?.(event);
          },
        );
        stream.start();
      })
      .catch(async (cause: unknown) => {
        if (!active || initialController.signal.aborted) return;
        // Only fall back to cached offline scorecard for network/offline/5xx errors.
        const isClientError =
          cause instanceof ApiError &&
          cause.status >= 400 &&
          cause.status < 500;
        const cached = isClientError ? null : await loadOfflineScorecard(id);
        if (!active) return;
        if (cached) {
          current.current = cached.match;
          setMatch(cached.match);
          setOfflineSavedAt(cached.savedAt);
          setError("Showing cached offline scorecard (not live).");
        } else {
          setError(message(cause));
        }
        setLoadedId(id);
        setLoading(false);
      });
    return () => {
      active = false;
      initialController.abort();
      refreshController?.abort();
      if (timer) clearTimeout(timer);
      stream?.stop();
    };
  }, [id, attempt]);
  return {
    match: loadedId === id ? match : null,
    loading: Boolean(id) && (loadedId !== id || loading),
    error: loadedId === id ? error : null,
    connection: loadedId === id ? connection : ("disconnected" as StreamStatus),
    scorecardSyncing: loadedId === id && scorecardSyncing,
    transitioning:
      loadedId === id && scorecardSyncing && isTransitioning(match),
    leaderboardVersion: loadedId === id ? leaderboardVersion : 0,
    chatReconnectVersion: loadedId === id ? chatReconnectVersion : 0,
    offlineSavedAt: loadedId === id ? offlineSavedAt : null,
    retry,
  };
}
