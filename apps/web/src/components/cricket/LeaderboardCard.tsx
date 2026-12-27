import { Link } from "react-router-dom";
import { ArrowUpRight, Trophy } from "lucide-react";
import type { LeaderboardResponse } from "@krikbuzz/shared";
import { useAuth } from "../../features/auth/useAuth";
import type { StreamStatus } from "../../lib/matchStream";
import { ErrorState, LoadingState } from "../ui";

export function LeaderboardSidebarCard({
  leaderboard,
  loading,
  error,
  connection,
  onRetry,
}: {
  leaderboard: LeaderboardResponse | null;
  loading: boolean;
  error: string | null;
  connection: StreamStatus;
  onRetry: () => void;
}) {
  const { user } = useAuth();
  const top = leaderboard?.entries.slice(0, 5) ?? [];
  const stale =
    connection === "reconnecting" ||
    connection === "disconnected" ||
    connection === "error";

  return (
    <section
      className="panel side-card leaderboard-card"
      aria-label="Fan leaderboard"
    >
      <h2>
        <Trophy aria-hidden="true" /> Fan leaderboard
      </h2>
      {loading && !leaderboard ? (
        <LoadingState label="Loading rankings" />
      ) : error && !leaderboard ? (
        <ErrorState message={error} retry={onRetry} />
      ) : top.length === 0 ? (
        <p>No settled predictions yet. Rankings appear after the first over.</p>
      ) : (
        <>
          <ol className="lb-compact-list">
            {top.map((entry) => {
              const isMe = user?.id === entry.userId;
              return (
                <li
                  key={entry.userId}
                  className={isMe ? "lb-row lb-me" : "lb-row"}
                >
                  <span
                    className={
                      entry.rank <= 3
                        ? `lb-rank lb-rank-${entry.rank}`
                        : "lb-rank"
                    }
                  >
                    #{entry.rank}
                  </span>
                  <span className="lb-name">
                    {entry.name}
                    {isMe && <small> (you)</small>}
                  </span>
                  <strong className="lb-pts">{entry.totalPoints} pts</strong>
                </li>
              );
            })}
          </ol>
          {stale && (
            <small className="pred-note">
              Offline · leaderboard may be stale
            </small>
          )}
        </>
      )}
      <Link to="/leaderboard">
        View leaderboard <ArrowUpRight />
      </Link>
    </section>
  );
}

export function LeaderboardTable({
  leaderboard,
  currentUserId,
}: {
  leaderboard: LeaderboardResponse;
  currentUserId: string | null;
}) {
  const inTop = currentUserId
    ? leaderboard.entries.some((entry) => entry.userId === currentUserId)
    : true;
  const outsideEntry =
    currentUserId && !inTop ? leaderboard.currentUserEntry : null;

  return (
    <div className="score-tables">
      <table className="batting lb-table">
        <caption>Cumulative match leaderboard</caption>
        <thead>
          <tr>
            <th>Rank</th>
            <th>Fan</th>
            <th>Exact</th>
            <th>Adj</th>
            <th>Settled</th>
            <th>Points</th>
          </tr>
        </thead>
        <tbody>
          {leaderboard.entries.map((entry) => {
            const isMe = currentUserId === entry.userId;
            return (
              <tr key={entry.userId} className={isMe ? "lb-me-row" : undefined}>
                <td>
                  <span
                    className={
                      entry.rank <= 3
                        ? `lb-rank lb-rank-${entry.rank}`
                        : "lb-rank"
                    }
                  >
                    #{entry.rank}
                  </span>
                </td>
                <td>
                  {entry.name}
                  {isMe && <small> (you)</small>}
                </td>
                <td>{entry.correctPredictions}</td>
                <td>{entry.adjacentPredictions}</td>
                <td>{entry.settledPredictions}</td>
                <td>
                  <strong>{entry.totalPoints}</strong>
                </td>
              </tr>
            );
          })}
          {outsideEntry && (
            <tr className="lb-me-row lb-outside-row">
              <td>#{outsideEntry.rank}</td>
              <td>
                {outsideEntry.name}
                <small> (your rank)</small>
              </td>
              <td>{outsideEntry.correctPredictions}</td>
              <td>{outsideEntry.adjacentPredictions}</td>
              <td>{outsideEntry.settledPredictions}</td>
              <td>
                <strong>{outsideEntry.totalPoints}</strong>
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
