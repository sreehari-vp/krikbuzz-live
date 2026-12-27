import type { InningsAnalytics } from "@krikbuzz/shared";

export function WormChart({
  inningsList,
}: {
  inningsList: InningsAnalytics[];
}) {
  const withData = inningsList.filter((i) => i.overs.length > 0);
  if (withData.length === 0) {
    return (
      <section className="analytics-card" aria-label="Worm graph">
        <h4>Worm · Cumulative score progression</h4>
        <p className="analytics-empty">No score progression recorded yet.</p>
      </section>
    );
  }

  const width = 560;
  const height = 210;
  const pad = { top: 20, right: 16, bottom: 28, left: 36 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxOvers = Math.max(
    6,
    ...withData.flatMap((i) => i.overs.map((o) => o.cumulativeLegalBalls / 6)),
  );
  const xMax = Math.min(20, Math.ceil(maxOvers));
  const yMax = Math.max(
    20,
    ...withData.flatMap((i) => i.overs.map((o) => o.cumulativeRuns)),
  );
  const xFor = (balls: number) => pad.left + (balls / (xMax * 6)) * plotW;
  const yFor = (runs: number) => pad.top + plotH - (runs / yMax) * plotH;

  const yTicks = [0, Math.round(yMax / 2), yMax];
  const xTicks = Array.from(new Set([0, Math.round(xMax / 2), xMax]));

  return (
    <section className="analytics-card" aria-label="Worm graph">
      <div className="analytics-card-head">
        <h4>Worm · Cumulative score</h4>
        <span className="analytics-legend">
          {withData.map((inn) => (
            <span key={inn.number} className="legend-item">
              <i
                className="dot-team"
                style={{ background: inn.battingTeamColor }}
              />
              {inn.battingTeamShort} {inn.score.runs}/{inn.score.wickets}
            </span>
          ))}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="analytics-svg"
        role="img"
        aria-label={`Worm graph comparing cumulative runs: ${withData.map((i) => `${i.battingTeamName} ${i.score.runs} for ${i.score.wickets}`).join(" vs ")}`}
      >
        {yTicks.map((tick) => {
          const y = yFor(tick);
          return (
            <g key={tick}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y}
                y2={y}
                className="chart-grid"
              />
              <text
                x={pad.left - 6}
                y={y + 3}
                textAnchor="end"
                className="chart-axis"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {xTicks.map((tick) => (
          <text
            key={tick}
            x={xFor(tick * 6)}
            y={height - 10}
            textAnchor="middle"
            className="chart-axis"
          >
            {tick}
          </text>
        ))}

        {withData.map((inn) => {
          const points: Array<[number, number]> = [
            [0, 0],
            ...inn.overs.map((o): [number, number] => [
              o.cumulativeLegalBalls,
              o.cumulativeRuns,
            ]),
          ];
          const pathD = points
            .map(
              ([b, r], idx) =>
                `${idx === 0 ? "M" : "L"}${xFor(b).toFixed(1)},${yFor(r).toFixed(1)}`,
            )
            .join(" ");
          return (
            <g key={inn.number}>
              <path
                d={pathD}
                fill="none"
                stroke={inn.battingTeamColor}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {inn.overs
                .filter((o) => o.wickets > 0)
                .map((o) => (
                  <circle
                    key={o.over}
                    cx={xFor(o.cumulativeLegalBalls)}
                    cy={yFor(o.cumulativeRuns)}
                    r={3.5}
                    className="chart-wicket-dot"
                  >
                    <title>
                      {`${inn.battingTeamShort} Over ${o.displayOver}: ${o.cumulativeRuns}/${o.cumulativeWickets} (${o.wickets} wkt)`}
                    </title>
                  </circle>
                ))}
            </g>
          );
        })}
      </svg>

      <div className="chart-readout">
        <small>
          X-axis: completed legal overs · Red dots mark wicket-taking overs.
        </small>
      </div>
    </section>
  );
}
