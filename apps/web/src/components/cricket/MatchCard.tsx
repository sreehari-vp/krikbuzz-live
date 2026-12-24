import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import {
  fixtures,
  type Fixture,
  type Side,
  type MatchStatus,
} from "../../lib/fixtures";
export function TeamMark({ team }: { team: Side }) {
  return (
    <span aria-hidden="true" className={`crest ${team.color}`}>
      {team.abbr}
    </span>
  );
}
export function ScoreDisplay({ team }: { team: Side }) {
  return (
    <span className="figures">
      <b>{team.score ?? "—"}</b> {team.overs && <small>({team.overs})</small>}
    </span>
  );
}
export function MatchCard({ match }: { match: Fixture }) {
  return (
    <article className="fixture">
      <div className="match-meta">
        <b className={match.status.toLowerCase()}>{match.status} preview</b>
        <span>
          {match.format} · {match.ground}
        </span>
      </div>
      {match.teams.map((team) => (
        <div className="team-row" key={team.abbr}>
          <TeamMark team={team} />
          <strong>{team.name}</strong>
          <ScoreDisplay team={team} />
        </div>
      ))}
      <p>{match.summary}</p>
      <div className="fixture-links">
        {["Scorecard", "Commentary"].map((tab) => (
          <Link key={tab} to={`/match/${match.id}?view=${tab.toLowerCase()}`}>
            {tab}
            <ChevronRight size={12} />
          </Link>
        ))}
      </div>
    </article>
  );
}
export function FixtureList({ listing = false }: { listing?: boolean }) {
  const [filter, setFilter] = useState<MatchStatus | "Featured matches">(
    "Featured matches",
  );
  const rail = useRef<HTMLDivElement>(null);
  const visible = fixtures.filter(
    (f) => filter === "Featured matches" || f.status === filter,
  );
  return (
    <section
      className={listing ? "listing" : "strip"}
      aria-label="Illustrative fixtures"
    >
      <div className="container">
        <div className="rail-heading">
          <div className="filters">
            {(
              ["Featured matches", "Live", "Completed", "Upcoming"] as const
            ).map((label) => (
              <button
                key={label}
                aria-pressed={filter === label}
                onClick={() => {
                  setFilter(label);
                  if (rail.current) rail.current.scrollLeft = 0;
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {!listing && visible.length > 3 && (
            <div className="rail-controls">
              {[-1, 1].map((dir) => (
                <button
                  key={dir}
                  aria-label={dir < 0 ? "Previous fixtures" : "Next fixtures"}
                  onClick={() => rail.current?.scrollBy({ left: dir * 320 })}
                >
                  {dir < 0 ? <ChevronLeft /> : <ChevronRight />}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className={listing ? "fixture-grid" : "fixture-rail"} ref={rail}>
          {visible.map((match) => (
            <MatchCard key={match.id} match={match} />
          ))}
        </div>
      </div>
    </section>
  );
}
