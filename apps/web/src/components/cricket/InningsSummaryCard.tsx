import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import type { InningsSummaryRecord } from "@krikbuzz/shared";
import { getInningsSummary } from "../../lib/aiMatchApi";

export function InningsSummaryCard({
  matchId,
  cycle,
  innings,
  liveSummary,
}: {
  matchId: string;
  cycle: number;
  innings: number;
  liveSummary: InningsSummaryRecord | null;
}) {
  const [fetched, setFetched] = useState<InningsSummaryRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void getInningsSummary(matchId, innings, cycle, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setFetched(res);
          setError(null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError("Innings summary is unavailable right now.");
        }
      });
    return () => controller.abort();
  }, [matchId, cycle, innings]);

  const matchingLive =
    liveSummary &&
    liveSummary.matchId === matchId &&
    liveSummary.cycle === cycle &&
    liveSummary.innings === innings
      ? liveSummary
      : null;
  const summary =
    matchingLive && matchingLive.source === "ai"
      ? matchingLive
      : fetched &&
          fetched.matchId === matchId &&
          fetched.cycle === cycle &&
          fetched.innings === innings
        ? fetched
        : matchingLive;

  if (error && !summary) return null;
  if (!summary) return null;

  return (
    <section
      className="innings-summary"
      aria-label={`Innings ${innings} summary`}
    >
      <div className="innings-summary-head">
        <h4>
          Innings {summary.innings} summary · {summary.battingTeamName}{" "}
          {summary.score.runs}/{summary.score.wickets} ({summary.score.overs})
        </h4>
        <span
          className={`ai-badge ${summary.source === "ai" ? "ai-badge-ai" : "ai-badge-factual"}`}
        >
          {summary.source === "ai" ? (
            <>
              <Sparkles size={10} aria-hidden="true" /> AI summary
            </>
          ) : (
            "Factual summary"
          )}
        </span>
      </div>
      <p>{summary.overview}</p>
      {summary.highlights.length > 0 && (
        <ul>
          {summary.highlights.map((highlight, idx) => (
            <li key={idx}>{highlight}</li>
          ))}
        </ul>
      )}
      {summary.limitation && <small>{summary.limitation}</small>}
    </section>
  );
}
