import { Link, useSearchParams } from "react-router-dom";
import {
  Activity,
  ArrowUpRight,
  ListOrdered,
  MessageCircle,
  Radio,
  Target,
  Trophy,
  Waves,
} from "lucide-react";
import {
  FixtureList,
  ScoreDisplay,
  TeamMark,
} from "../components/cricket/MatchCard";
import { ApiStatus } from "../components/layout/ApiStatus";
import { demo, type Fixture } from "../lib/fixtures";
const balls = ["1", "4", "0", "1", "6", "2"];
const tabs = ["Live", "Scorecard", "Commentary", "Analytics", "Chat"] as const;
export function MatchCentre({ match = demo }: { match?: Fixture }) {
  const [query, setQuery] = useSearchParams();
  const tab = tabs.find((t) => t.toLowerCase() === query.get("view")) ?? "Live";
  const [first, second] = match.teams;
  return (
    <section className="panel centre">
      <div className="score-photo">
        <div className="score-ink">
          <div className="kicker">
            <span className="onair">
              {match.id === demo.id ? "Demo preview" : "Fixture preview"}
            </span>{" "}
            {match.format} · {match.ground}
          </div>
          <h2>
            {first.name} <i>vs</i> {second.name}
          </h2>
          {match.teams.map((team) => (
            <div className="score-row" key={team.abbr}>
              <TeamMark team={team} />
              <strong>{team.abbr}</strong>
              <ScoreDisplay team={team} />
            </div>
          ))}
          <p>{match.summary}</p>
        </div>
      </div>
      <div className="match-tabs" aria-label="Match views">
        {tabs.map((t) => (
          <button
            key={t}
            aria-pressed={t === tab}
            onClick={() =>
              setQuery({ view: t.toLowerCase() }, { preventScrollReset: true })
            }
          >
            {t}
          </button>
        ))}
      </div>
      <div className="innings">
        {tab === "Live" && match.id === demo.id ? (
          <>
            <h3>
              <Activity /> Innings snapshot
            </h3>
            <div className="metrics">
              {[
                ["Target", "185"],
                ["Current run rate", "8.44"],
                ["Required rate", "11.29"],
                ["Balls remaining", "34"],
              ].map(([key, value]) => (
                <div key={key}>
                  <small>{key}</small>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
            <div className="deliveries">
              <b>Last 6 balls</b>
              {balls.map((ball, i) => (
                <span
                  className={ball === "4" || ball === "6" ? "boundary" : ""}
                  key={i}
                >
                  {ball}
                </span>
              ))}
            </div>
            <table className="batting">
              <caption>
                At the crease <small>Illustrative batting figures</small>
              </caption>
              <thead>
                <tr>
                  {["Batter", "R", "B", "4s", "6s", "SR"].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[
                  ["A. Nair", "48", "32", "5", "2", "150.00"],
                  ["R. Dev", "22", "16", "2", "1", "137.50"],
                ].map((row) => (
                  <tr key={row[0]}>
                    {row.map((v, i) => (
                      <td key={i}>{v}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : tab === "Scorecard" ? (
          <>
            <h3>
              <ListOrdered /> Innings scorecard
            </h3>
            {match.teams.map((t) => (
              <div key={t.abbr} className="team-row">
                <TeamMark team={t} />
                <strong>{t.name}</strong>
                <ScoreDisplay team={t} />
              </div>
            ))}
          </>
        ) : tab === "Commentary" && match.id === demo.id ? (
          <>
            <h3>
              <Radio /> Sample commentary
            </h3>
            <p>
              <b>14.2</b> · Two runs. The Comets turn the ball into the gap and
              come back for the second.
            </p>
          </>
        ) : (
          <>
            <h3>{tab === "Live" ? "Match situation" : tab}</h3>
            <p>
              {tab === "Live"
                ? match.summary
                : tab === "Chat"
                  ? "Fan chat opens in Phase 7."
                  : tab === "Analytics"
                    ? "Match analytics arrive in Phase 9."
                    : "Ball commentary is unavailable for this preview."}
            </p>
          </>
        )}
      </div>
    </section>
  );
}
function FanSidebar() {
  return (
    <aside className="fan-side">
      <section className="panel side-card">
        <h2>
          <Target /> Predict the next over
        </h2>
        <p>How many runs will the Comets score?</p>
        <div className="buckets">
          {["0–5", "6–10", "11+"].map((b) => (
            <b key={b}>{b}</b>
          ))}
        </div>
        <Link to="/predictions">
          Predictions open in Phase 6 <ArrowUpRight />
        </Link>
      </section>
      <section className="panel side-card">
        <h2>
          <MessageCircle /> Ask the Match
        </h2>
        <p>Example questions for the match assistant</p>
        <ul>
          {[
            "Who is the top scorer?",
            "What is the required run rate?",
            "How many wickets have fallen?",
          ].map((q) => (
            <li key={q}>{q}</li>
          ))}
        </ul>
        <small>AI answers arrive in Phase 8</small>
      </section>
      <section className="panel side-card">
        <h2>
          <Trophy /> Fan leaderboard
        </h2>
        <p>Rankings open with the first prediction contest.</p>
        <Link to="/leaderboard">
          View leaderboard <ArrowUpRight />
        </Link>
      </section>
    </aside>
  );
}
export function Home() {
  return (
    <>
      <FixtureList />
      <div className="container">
        <header className="desk-title">
          <div>
            <span className="desk-label">
              <Waves size={14} /> MATCH DESK
            </span>
            <h1>Featured match centre</h1>
          </div>
          <ApiStatus />
        </header>
        <div className="dashboard">
          <MatchCentre />
          <FanSidebar />
        </div>
      </div>
    </>
  );
}
