import { Link } from "react-router-dom";
import { DEMO_MATCH_ID } from "@krikbuzz/shared";
import { LeaderboardTable } from "../components/cricket/LeaderboardCard";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  ResponsiveContainer,
} from "../components/ui";
import { useAuth } from "../features/auth/useAuth";
import { useLiveMatch, useMatchDirectory } from "../hooks/useLiveMatch";
import { usePredictions } from "../hooks/usePredictions";

export function LeaderboardPage() {
  const { user } = useAuth();
  const directory = useMatchDirectory();
  const selected =
    directory.matches.find((match) => match.id === DEMO_MATCH_ID) ??
    directory.matches[0];
  const live = useLiveMatch(selected?.id ?? null);
  const { leaderboard, leaderboardLoading, leaderboardError, refresh } =
    usePredictions({
      matchId: selected?.id ?? null,
      match: live.match,
      leaderboardVersion: live.leaderboardVersion,
      leaderboardLimit: 25,
      includeHistory: false,
    });

  const stale =
    live.connection === "reconnecting" ||
    live.connection === "disconnected" ||
    live.connection === "error";

  return (
    <ResponsiveContainer className="route-page">
      <PageHeader
        eyebrow="Live rankings"
        title="Fan leaderboard"
        description="Cumulative match points across all completed and active cycles for the selected match."
      />
      {directory.loading || (live.loading && !live.match) ? (
        <LoadingState label="Loading match rankings" />
      ) : directory.error ? (
        <ErrorState message={directory.error} retry={directory.retry} />
      ) : !selected ? (
        <EmptyState
          title="No match available"
          detail="Rankings will appear once a match is available."
        />
      ) : (
        <>
          <div className="panel pred-match-context">
            <div>
              <strong>
                {selected.homeTeam.shortName} vs {selected.awayTeam.shortName}
              </strong>
              <span className="pred-context-meta">
                {" "}
                · Scope: cumulative across cycles · Exact 10 pts · Adjacent 3
                pts · Other 0 pts
              </span>
            </div>
            <div className="pred-context-right">
              <span
                className={
                  live.connection === "connected"
                    ? "stream-dot connected"
                    : "stream-dot"
                }
              />
              <small>
                {live.connection === "connected"
                  ? "Live updates connected"
                  : stale
                    ? "Offline · rankings may be stale"
                    : "Connecting…"}
              </small>
              <Link to="/predictions">Predict</Link>
            </div>
          </div>

          <section className="panel side-card lb-page-panel">
            {leaderboardLoading && !leaderboard ? (
              <LoadingState label="Loading leaderboard" />
            ) : leaderboardError && !leaderboard ? (
              <ErrorState message={leaderboardError} retry={refresh} />
            ) : !leaderboard || leaderboard.entries.length === 0 ? (
              <EmptyState
                title="No settled predictions yet"
                detail="Submit a prediction on the next over. Rankings appear automatically when overs complete."
              />
            ) : (
              <>
                <LeaderboardTable
                  leaderboard={leaderboard}
                  currentUserId={user?.id ?? null}
                />
                {leaderboardError && (
                  <p className="form-error" role="alert">
                    {leaderboardError}
                  </p>
                )}
                <p className="innings-note">
                  Tied fans with the same total points and exact picks share a
                  rank; display order breaks ties alphabetically. Last updated{" "}
                  {new Date(leaderboard.updatedAt).toLocaleTimeString()}.
                </p>
              </>
            )}
          </section>
        </>
      )}
    </ResponsiveContainer>
  );
}
