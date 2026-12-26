import { useRef } from "react";
import type { CSSProperties } from "react";
import type { MatchSummary, MatchTeam, ScoreSnapshot } from "@krikbuzz/shared";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { matchSituation, teamScore } from "../../lib/cricketDisplay";

export function TeamMark({ team }: { team: MatchTeam }) {
  return (
    <span
      aria-hidden="true"
      className="crest"
      style={{ "--team": team.brandColor } as CSSProperties}
    >
      {team.shortName}
    </span>
  );
}

export function ScoreDisplay({ score }: { score: ScoreSnapshot | null }) {
  return (
    <span className="figures">
      <b>{score ? `${score.runs}/${score.wickets}` : "—"}</b>
      {score && <small> ({score.overs})</small>}
    </span>
  );
}

export function MatchCard({
  match,
  transitioning = false,
}: {
  match: MatchSummary;
  transitioning?: boolean;
}) {
  return (
    <article
      className="fixture"
      aria-label={`${match.homeTeam.name} versus ${match.awayTeam.name}`}
    >
      <div className="match-meta">
        <b className={match.status}>
          {match.status === "live" ? "Live" : "Completed"}
        </b>
        <span>
          {match.format} · {match.venue}
        </span>
      </div>
      {[match.homeTeam, match.awayTeam].map((team) => (
        <div className="team-row" key={team.id}>
          <TeamMark team={team} />
          <strong>{team.name}</strong>
          <ScoreDisplay score={transitioning ? null : teamScore(match, team)} />
        </div>
      ))}
      <p>
        {transitioning
          ? "Synchronizing new match cycle…"
          : matchSituation(match)}
      </p>
      <div className="fixture-links">
        <Link to={`/match/${encodeURIComponent(match.id)}`}>
          Match centre <ChevronRight size={12} />
        </Link>
        <Link to={`/match/${encodeURIComponent(match.id)}?view=scorecard`}>
          Scorecard <ChevronRight size={12} />
        </Link>
      </div>
    </article>
  );
}

export function FixtureList({
  matches,
  listing = false,
  transitioningMatchId,
}: {
  matches: MatchSummary[];
  listing?: boolean;
  transitioningMatchId?: string;
}) {
  const rail = useRef<HTMLDivElement>(null);
  return (
    <section
      className={listing ? "listing" : "strip"}
      aria-label="Live matches"
    >
      <div className="container">
        <div className="rail-heading">
          <div className="filters">
            <span className="rail-label">Live matches ({matches.length})</span>
          </div>
          {!listing && matches.length > 3 && (
            <div className="rail-controls">
              <button
                aria-label="Previous matches"
                onClick={() => rail.current?.scrollBy({ left: -320 })}
              >
                <ChevronLeft />
              </button>
              <button
                aria-label="Next matches"
                onClick={() => rail.current?.scrollBy({ left: 320 })}
              >
                <ChevronRight />
              </button>
            </div>
          )}
        </div>
        <div className={listing ? "fixture-grid" : "fixture-rail"} ref={rail}>
          {matches.map((match) => (
            <MatchCard
              key={match.id}
              match={match}
              transitioning={match.id === transitioningMatchId}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
