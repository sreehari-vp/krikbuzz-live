import { useState } from "react";
import type { AnalyticsOverPoint, InningsAnalytics } from "@krikbuzz/shared";

export function ManhattanChart({ innings }: { innings: InningsAnalytics }) {
  const [selected, setSelected] = useState<AnalyticsOverPoint | null>(null);
  const overs = innings.overs;

  if (overs.length === 0) {
    return (
      <section className="analytics-card" aria-label="Manhattan chart">
        <h4>Manhattan · Runs per over</h4>
        <p className="analytics-empty">
          No deliveries recorded in this innings yet.
        </p>
      </section>
    );
  }

  const maxRuns = Math.max(10, ...overs.map((o) => o.runs));
  const width = 560;
  const height = 210;
  const pad = { top: 24, right: 14, bottom: 28, left: 32 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const slots = Math.max(overs.length, 6);
  const step = plotW / slots;
  const barW = Math.max(10, Math.min(24, step * 0.68));
  const yTicks = [0, Math.round(maxRuns / 2), maxRuns];
  const fallbackPoint = overs[overs.length - 1];
  const activePoint =
    (selected && overs.find((o) => o.over === selected.over)) ?? fallbackPoint;
  if (!activePoint) return null;

  return (
    <section className="analytics-card" aria-label="Manhattan chart">
      <div className="analytics-card-head">
        <h4>Manhattan · Runs per over</h4>
        <span className="analytics-legend">
          <i className="dot-brand" /> Runs
          <i className="dot-wicket" /> Wicket
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="analytics-svg"
        role="img"
        aria-label={`Manhattan chart for innings ${innings.number}: ${overs.length} overs played, highest over ${Math.max(...overs.map((o) => o.runs))} runs`}
      >
        {yTicks.map((tick) => {
          const y = pad.top + plotH - (tick / maxRuns) * plotH;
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

        {overs.map((point, idx) => {
          const barH = Math.max(2, (point.runs / maxRuns) * plotH);
          const x = pad.left + idx * step + (step - barW) / 2;
          const y = pad.top + plotH - barH;
          const isActive = activePoint.over === point.over;
          return (
            <g
              key={point.over}
              tabIndex={0}
              role="button"
              aria-label={`Over ${point.displayOver}: ${point.runs} runs, ${point.wickets} wickets, ${point.extras} extras${point.complete ? "" : " (in progress)"}`}
              className="chart-bar-group"
              onMouseEnter={() => setSelected(point)}
              onFocus={() => setSelected(point)}
              onClick={() => setSelected(point)}
            >
              <rect
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx={3}
                className={
                  !point.complete
                    ? "chart-bar chart-bar-partial"
                    : isActive
                      ? "chart-bar chart-bar-active"
                      : "chart-bar"
                }
              />
              {point.wickets > 0 &&
                Array.from({ length: Math.min(point.wickets, 3) }).map(
                  (_, w) => (
                    <circle
                      key={w}
                      cx={x + barW / 2}
                      cy={Math.max(8, y - 6 - w * 8)}
                      r={3.2}
                      className="chart-wicket-dot"
                    />
                  ),
                )}
              <text
                x={x + barW / 2}
                y={height - 10}
                textAnchor="middle"
                className="chart-axis"
              >
                {point.displayOver}
              </text>
              <title>
                {`Over ${point.displayOver}: ${point.runs} runs, ${point.wickets} wkt, ${point.extras} ext`}
              </title>
            </g>
          );
        })}
      </svg>

      <div className="chart-readout" aria-live="polite">
        <strong>Over {activePoint.displayOver}</strong>
        <span>
          {activePoint.runs} run{activePoint.runs === 1 ? "" : "s"} ·{" "}
          {activePoint.wickets} wkt · {activePoint.extras} ext
          {!activePoint.complete ? " · In progress" : ""}
        </span>
      </div>
    </section>
  );
}
