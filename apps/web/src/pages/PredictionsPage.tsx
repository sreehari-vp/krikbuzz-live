import { Link } from "react-router-dom";
import { DEMO_MATCH_ID } from "@krikbuzz/shared";
import {
  PredictionPanel,
  PredictionStatusChip,
} from "../components/cricket/PredictionPanel";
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
import { matchSituation } from "../lib/cricketDisplay";

export function PredictionsPage() {
  const { user, checking } = useAuth();
  const directory = useMatchDirectory();
  const selected =
    directory.matches.find((match) => match.id === DEMO_MATCH_ID) ??
    directory.matches[0];
  const live = useLiveMatch(selected?.id ?? null);
  const predictions = usePredictions({
    matchId: selected?.id ?? null,
    match: live.match,
    leaderboardVersion: live.leaderboardVersion,
    leaderboardLimit: 5,
    historyLimit: 30,
    includeHistory: true,
  });
  const latestSettled =
    predictions.history.find((item) => item.status === "settled") ?? null;

  return (
    <ResponsiveContainer className="route-page">
      <PageHeader
        eyebrow="Live predictions"
        title="Over predictions"
        description="Pick the total runs (including extras) before the first delivery of an over begins."
      />
      {directory.loading || live.loading ? (
        <LoadingState label="Loading live match" />
      ) : directory.error ? (
        <ErrorState message={directory.error} retry={directory.retry} />
      ) : !live.match ? (
        <EmptyState
          title="No live match available"
          detail="Predictions open when a match is available."
        />
      ) : (
        <>
          <div className="panel pred-match-context">
            <div>
              <strong>
                {live.match.homeTeam.shortName} vs{" "}
                {live.match.awayTeam.shortName}
              </strong>
              <span className="pred-context-meta">
                {" "}
                · {live.match.score.runs}/{live.match.score.wickets} (
                {live.match.score.overs}) · {matchSituation(live.match)}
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
                  ? "Live"
                  : live.connection === "reconnecting"
                    ? "Reconnecting · may be stale"
                    : "Offline · may be stale"}
              </small>
              <Link to={`/match/${encodeURIComponent(live.match.id)}`}>
                Match centre
              </Link>
            </div>
          </div>

          <div className="pred-page-grid">
            <PredictionPanel
              eligibility={predictions.eligibility}
              loading={predictions.eligibilityLoading}
              error={predictions.eligibilityError}
              submitting={predictions.submitting}
              submitError={predictions.submitError}
              submitNotice={predictions.submitNotice}
              onSubmit={predictions.submit}
              onRetry={predictions.refresh}
              latestSettled={latestSettled}
            />

            <section
              className="panel side-card"
              aria-label="Your prediction history"
            >
              <h2>Your recent predictions</h2>
              {!checking && !user ? (
                <div className="pred-empty-box">
                  <p>Sign in to view your prediction history and points.</p>
                  <Link className="button button-secondary" to="/login">
                    Log in
                  </Link>
                </div>
              ) : predictions.historyLoading ? (
                <LoadingState label="Loading prediction history" />
              ) : predictions.historyError ? (
                <ErrorState
                  message={predictions.historyError}
                  retry={predictions.refresh}
                />
              ) : predictions.history.length === 0 ? (
                <EmptyState
                  title="No predictions yet"
                  detail="Submit your first over prediction to start earning points."
                />
              ) : (
                <div className="score-tables">
                  <table className="batting pred-history-table">
                    <caption>Latest 30 predictions</caption>
                    <thead>
                      <tr>
                        <th>Cycle</th>
                        <th>Over</th>
                        <th>Pick</th>
                        <th>Actual</th>
                        <th>Status</th>
                        <th>Pts</th>
                      </tr>
                    </thead>
                    <tbody>
                      {predictions.history.map((item) => (
                        <tr key={item.id}>
                          <td>C{item.cycle}</td>
                          <td>
                            Inn {item.innings} · {item.displayOver}
                          </td>
                          <td>{item.bucket}</td>
                          <td>
                            {item.actualRuns !== null &&
                            item.actualBucket !== null
                              ? `${item.actualRuns} (${item.actualBucket})`
                              : "—"}
                          </td>
                          <td>
                            <PredictionStatusChip prediction={item} />
                          </td>
                          <td>
                            <strong>
                              {item.points !== null ? item.points : "—"}
                            </strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </ResponsiveContainer>
  );
}
