import { useEffect, useState } from "react";
import { Radio, Sparkles } from "lucide-react";
import type {
  BallCommentaryRecord,
  BallEvent,
  CommentaryEvent,
  MatchDetail,
} from "@krikbuzz/shared";
import {
  getCommentaryHistory,
  mergeCommentaryEntries,
} from "../../lib/aiMatchApi";
import { ballDescription, ballLabel } from "../../lib/cricketDisplay";
import { ErrorState, LoadingState } from "../ui";

function ballToFactualEntry(
  ball: BallEvent,
  match: MatchDetail,
): BallCommentaryRecord {
  return {
    id: `${ball.matchId}-${ball.seq}`,
    matchId: ball.matchId,
    cycle: ball.cycle,
    innings: ball.innings,
    ballSeq: ball.seq,
    over: ball.over,
    ball: ball.ball,
    runs: ball.runs,
    wicket: ball.wicket,
    extraType: ball.extraType,
    text: ballDescription(ball, match),
    source: "factual",
    model: null,
    generatedAt: ball.createdAt,
  };
}

export function CommentaryPanel({
  match,
  liveEvents,
}: {
  match: MatchDetail;
  liveEvents: CommentaryEvent[];
}) {
  const [stored, setStored] = useState<{
    matchId: string;
    entries: BallCommentaryRecord[];
    hasMore: boolean;
    nextBefore: number | null;
  } | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void getCommentaryHistory(match.id, { limit: 20 }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setStored((prev) => ({
          matchId: match.id,
          entries: mergeCommentaryEntries(
            prev?.matchId === match.id ? prev.entries : [],
            res.entries,
          ),
          hasMore: res.hasMore,
          nextBefore: res.nextBefore,
        }));
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Commentary history unavailable.",
          );
        }
      });
    return () => controller.abort();
  }, [match.id]);

  // Combine immediate factual recentBalls, persisted REST entries, and live WS AI updates.
  const factualFromRecent = match.recentBalls.map((ball) =>
    ballToFactualEntry(ball, match),
  );
  const persisted = stored?.matchId === match.id ? stored.entries : [];
  const live = liveEvents
    .filter((ev) => ev.matchId === match.id)
    .map((ev) => ev.commentary);
  const entries = mergeCommentaryEntries(
    mergeCommentaryEntries(factualFromRecent, persisted),
    live,
  );

  async function loadOlder() {
    if (
      !stored ||
      stored.matchId !== match.id ||
      !stored.nextBefore ||
      loadingOlder
    )
      return;
    setLoadingOlder(true);
    try {
      const res = await getCommentaryHistory(match.id, {
        limit: 20,
        before: stored.nextBefore,
      });
      setStored((prev) =>
        prev && prev.matchId === match.id
          ? {
              matchId: match.id,
              entries: mergeCommentaryEntries(prev.entries, res.entries),
              hasMore: res.hasMore,
              nextBefore: res.nextBefore,
            }
          : prev,
      );
      setError(null);
    } catch (cause: unknown) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not load older commentary.",
      );
    } finally {
      setLoadingOlder(false);
    }
  }

  return (
    <>
      <h3>
        <Radio aria-hidden="true" /> Ball by ball
      </h3>
      {error && entries.length === 0 && <ErrorState message={error} />}
      {!stored && entries.length === 0 ? (
        <LoadingState label="Loading commentary" />
      ) : entries.length === 0 ? (
        <p>No deliveries in this match yet.</p>
      ) : (
        <>
          <ol className="commentary-list">
            {entries.map((entry) => {
              const chip = ballLabel({
                type: "ball",
                matchId: entry.matchId,
                cycle: entry.cycle,
                seq: entry.ballSeq,
                innings: entry.innings,
                over: entry.over,
                ball: entry.ball,
                legal: entry.extraType === null,
                batterId: "",
                nonStrikerId: "",
                bowlerId: "",
                batterRuns: entry.runs,
                extras: entry.extraType ? 1 : 0,
                extraType: entry.extraType,
                runs: entry.runs,
                wicket: entry.wicket,
                dismissal: null,
                dismissedPlayerId: null,
                freeHit: false,
                score: { runs: 0, wickets: 0, legalBalls: 0, overs: "0.0" },
                overComplete: false,
                inningsComplete: false,
                matchComplete: false,
                createdAt: entry.generatedAt ?? "",
              });
              return (
                <li key={entry.ballSeq} className="comm-row">
                  <div className="comm-head">
                    <span className="comm-over">
                      {entry.over}.{entry.ball}
                    </span>
                    <span
                      className={`comm-chip${entry.wicket ? " wicket" : entry.runs >= 4 ? " boundary" : ""}`}
                    >
                      {chip}
                    </span>
                    <span
                      className={`ai-badge ${entry.source === "ai" ? "ai-badge-ai" : "ai-badge-factual"}`}
                    >
                      {entry.source === "ai" ? (
                        <>
                          <Sparkles size={10} aria-hidden="true" /> AI
                        </>
                      ) : (
                        "Factual"
                      )}
                    </span>
                    <small className="comm-meta">
                      C{entry.cycle} · Inn {entry.innings} · #{entry.ballSeq}
                    </small>
                  </div>
                  <p>{entry.text}</p>
                </li>
              );
            })}
          </ol>
          {stored?.matchId === match.id && stored.hasMore && (
            <button
              type="button"
              className="chat-older-btn"
              disabled={loadingOlder}
              onClick={() => void loadOlder()}
            >
              {loadingOlder
                ? "Loading older commentary…"
                : "Load older commentary"}
            </button>
          )}
        </>
      )}
    </>
  );
}
