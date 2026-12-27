import type { InningsAnalytics } from "@krikbuzz/shared";

export function KeyInsightsRow({ innings }: { innings: InningsAnalytics }) {
  const { insights } = innings;
  const items = [
    {
      label: "Highest over",
      value: insights.highestScoringOver
        ? `${insights.highestScoringOver.runs} (Ov ${insights.highestScoringOver.displayOver})`
        : "—",
    },
    {
      label: "Best partnership",
      value: insights.bestPartnership
        ? `${insights.bestPartnership.runs} (${insights.bestPartnership.legalBalls}b)`
        : "—",
    },
    {
      label: "Boundary %",
      value:
        insights.boundaryPercentage !== null
          ? `${insights.boundaryPercentage.toFixed(1)}%`
          : "—",
      hint: `of ${insights.boundaryDenominatorRuns} runs`,
    },
    {
      label: "Dot-ball %",
      value:
        insights.dotBallPercentage !== null
          ? `${insights.dotBallPercentage.toFixed(1)}%`
          : "—",
      hint: `of ${insights.dotDenominatorBalls} legal balls`,
    },
  ];
  return (
    <div className="analytics-kpi-grid" aria-label="Key match insights">
      {items.map((item) => (
        <div key={item.label} className="analytics-kpi">
          <small>{item.label}</small>
          <strong>{item.value}</strong>
          {item.hint && <span className="kpi-hint">{item.hint}</span>}
        </div>
      ))}
    </div>
  );
}

export function PhaseBreakdown({ innings }: { innings: InningsAnalytics }) {
  return (
    <section className="analytics-card" aria-label="Match phase breakdown">
      <h4>Phase breakdown</h4>
      <div className="score-tables">
        <table className="batting analytics-table">
          <thead>
            <tr>
              <th>Phase</th>
              <th>R/W</th>
              <th>Ov</th>
              <th>RR</th>
              <th>4s/6s</th>
              <th>Dots</th>
            </tr>
          </thead>
          <tbody>
            {innings.phases.map((phase) => (
              <tr key={phase.id}>
                <td>
                  {phase.label}
                  {phase.started && !phase.complete && <small> live</small>}
                </td>
                <td>
                  {phase.started ? `${phase.runs}/${phase.wickets}` : "—"}
                </td>
                <td>{phase.started ? phase.overs : "—"}</td>
                <td>
                  {phase.runRate !== null ? phase.runRate.toFixed(2) : "—"}
                </td>
                <td>{phase.started ? `${phase.fours}/${phase.sixes}` : "—"}</td>
                <td>{phase.started ? phase.dotBalls : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function ScoringDistributionCard({
  innings,
}: {
  innings: InningsAnalytics;
}) {
  const { scoring } = innings;
  const segments = [
    { key: "singles", label: "1s", value: scoring.singles, cls: "seg-1" },
    { key: "twos", label: "2s", value: scoring.twos, cls: "seg-2" },
    { key: "threes", label: "3s", value: scoring.threes, cls: "seg-3" },
    { key: "fours", label: "4s", value: scoring.fours, cls: "seg-4" },
    { key: "sixes", label: "6s", value: scoring.sixes, cls: "seg-6" },
    { key: "extras", label: "Extras", value: scoring.extras, cls: "seg-ext" },
    ...(scoring.otherBatterRuns > 0
      ? [
          {
            key: "other",
            label: "Other",
            value: scoring.otherBatterRuns,
            cls: "seg-ext",
          },
        ]
      : []),
  ];

  return (
    <section className="analytics-card" aria-label="Scoring distribution">
      <div className="analytics-card-head">
        <h4>Scoring distribution</h4>
        <small>Total {scoring.totalRuns} runs</small>
      </div>
      {scoring.totalRuns === 0 ? (
        <p className="analytics-empty">No runs scored yet.</p>
      ) : (
        <>
          <div className="dist-bar" role="img" aria-label="Run breakdown bar">
            {segments
              .filter((seg) => seg.value > 0)
              .map((seg) => (
                <span
                  key={seg.key}
                  className={`dist-seg ${seg.cls}`}
                  style={{ width: `${(seg.value / scoring.totalRuns) * 100}%` }}
                  title={`${seg.label}: ${seg.value} runs`}
                />
              ))}
          </div>
          <div className="dist-legend">
            {segments.map((seg) => (
              <div key={seg.key} className="dist-item">
                <i className={`dist-swatch ${seg.cls}`} />
                <span>{seg.label}</span>
                <strong>{seg.value}</strong>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function BattingLeaders({ innings }: { innings: InningsAnalytics }) {
  const leaders = innings.battingLeaders.slice(0, 5);
  const maxRuns = Math.max(1, ...leaders.map((p) => p.runs));
  return (
    <section className="analytics-card" aria-label="Batting leaders">
      <h4>Batting leaders</h4>
      {leaders.length === 0 ? (
        <p className="analytics-empty">No batting figures recorded yet.</p>
      ) : (
        <ul className="leader-bars">
          {leaders.map((batter) => (
            <li key={batter.playerId}>
              <div className="leader-top">
                <span>
                  {batter.name}
                  {!batter.dismissed && <small> *</small>}
                </span>
                <strong>
                  {batter.runs} ({batter.balls}) · SR{" "}
                  {batter.strikeRate !== null
                    ? batter.strikeRate.toFixed(1)
                    : "—"}
                </strong>
              </div>
              <div className="leader-track">
                <span style={{ width: `${(batter.runs / maxRuns) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function BowlingLeaders({ innings }: { innings: InningsAnalytics }) {
  const leaders = innings.bowlingLeaders.slice(0, 5);
  return (
    <section className="analytics-card" aria-label="Bowling leaders">
      <h4>Bowling figures</h4>
      {leaders.length === 0 ? (
        <p className="analytics-empty">No bowling figures recorded yet.</p>
      ) : (
        <div className="score-tables">
          <table className="batting analytics-table">
            <thead>
              <tr>
                <th>Bowler</th>
                <th>O</th>
                <th>R</th>
                <th>W</th>
                <th>Econ</th>
                <th>Dots</th>
              </tr>
            </thead>
            <tbody>
              {leaders.map((bowler) => (
                <tr key={bowler.playerId}>
                  <td>{bowler.name}</td>
                  <td>{bowler.overs}</td>
                  <td>{bowler.runsConceded}</td>
                  <td>{bowler.wickets}</td>
                  <td>
                    {bowler.economy !== null ? bowler.economy.toFixed(2) : "—"}
                  </td>
                  <td>{bowler.dotBalls}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function PartnershipsAndWickets({
  innings,
}: {
  innings: InningsAnalytics;
}) {
  return (
    <div className="analytics-two-col">
      <section className="analytics-card" aria-label="Partnerships">
        <h4>Partnerships</h4>
        {innings.partnerships.length === 0 ? (
          <p className="analytics-empty">No partnerships yet.</p>
        ) : (
          <ul className="partner-list">
            {innings.partnerships.map((p) => (
              <li key={p.index}>
                <span>
                  {p.batters[0]} &amp; {p.batters[1]}
                  {p.current && <small> (current)</small>}
                </span>
                <strong>
                  {p.runs} ({p.legalBalls}b)
                </strong>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="analytics-card" aria-label="Fall of wickets">
        <h4>Fall of wickets</h4>
        {innings.fallOfWickets.length === 0 ? (
          <p className="analytics-empty">No wickets fallen yet.</p>
        ) : (
          <ul className="partner-list">
            {innings.fallOfWickets.map((w) => (
              <li key={w.seq}>
                <span>
                  {w.wicketNumber}. {w.playerName}
                  {w.dismissal && (
                    <small> ({w.dismissal.replace("_", " ")})</small>
                  )}
                </span>
                <strong>
                  {w.score}/{w.wicketNumber} ({w.over})
                </strong>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
