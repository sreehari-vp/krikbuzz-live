import type { InningsAnalytics } from "@krikbuzz/shared";

export function RunRateChart({ innings }: { innings: InningsAnalytics }) {
  const pts = innings.overs.filter((o) => o.runRate !== null);
  if (pts.length === 0) {
    return (
      <section className="analytics-card" aria-label="Run-rate progression">
        <h4>Run-rate progression</h4>
        <p className="analytics-empty">
          Waiting for the first legal delivery to calculate run rates.
        </p>
      </section>
    );
  }

  const showRrr =
    innings.target !== null && pts.some((o) => o.requiredRunRate !== null);
  const width = 560;
  const height = 190;
  const pad = { top: 20, right: 16, bottom: 28, left: 36 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const allRates = pts.flatMap((o) => [
    o.runRate ?? 0,
    ...(showRrr && o.requiredRunRate !== null ? [o.requiredRunRate] : []),
  ]);
  const maxRate = Math.max(8, Math.ceil(Math.max(...allRates) / 2) * 2);
  const xMax = Math.max(pts.length, 6);
  const xFor = (idx: number) =>
    pad.left + (pts.length === 1 ? plotW / 2 : (idx / (xMax - 1)) * plotW);
  const yFor = (rate: number) =>
    pad.top + plotH - (Math.min(rate, maxRate) / maxRate) * plotH;

  const crrPath = pts
    .map(
      (o, idx) =>
        `${idx === 0 ? "M" : "L"}${xFor(idx).toFixed(1)},${yFor(o.runRate ?? 0).toFixed(1)}`,
    )
    .join(" ");

  const rrrPts = showRrr
    ? pts
        .map((o, idx) => ({ idx, rate: o.requiredRunRate }))
        .filter((p): p is { idx: number; rate: number } => p.rate !== null)
    : [];
  const rrrPath = rrrPts
    .map(
      (p, i) =>
        `${i === 0 ? "M" : "L"}${xFor(p.idx).toFixed(1)},${yFor(p.rate).toFixed(1)}`,
    )
    .join(" ");

  const yTicks = [0, maxRate / 2, maxRate];

  const latestCrr = pts[pts.length - 1]?.runRate ?? 0;
  const latestRrr =
    showRrr && rrrPts.length > 0
      ? (rrrPts[rrrPts.length - 1]?.rate ?? null)
      : null;

  return (
    <section className="analytics-card" aria-label="Run-rate progression">
      <div className="analytics-card-head">
        <h4>Run-rate progression</h4>
        <span className="analytics-legend">
          <i className="dot-brand" /> CRR
          {showRrr && (
            <>
              <i className="dot-rrr" /> RRR
            </>
          )}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="analytics-svg"
        role="img"
        aria-label={`Run-rate progression for innings ${innings.number}. Latest CRR ${latestCrr.toFixed(2)}${latestRrr !== null ? `, latest RRR ${latestRrr.toFixed(2)}` : ""}`}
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
                {tick.toFixed(0)}
              </text>
            </g>
          );
        })}

        <path
          d={crrPath}
          fill="none"
          className="chart-line-crr"
          strokeWidth={2.5}
          strokeLinecap="round"
        />
        {rrrPath && (
          <path
            d={rrrPath}
            fill="none"
            className="chart-line-rrr"
            strokeWidth={2}
            strokeDasharray="5 4"
            strokeLinecap="round"
          />
        )}

        {pts.map((o, idx) => (
          <text
            key={o.over}
            x={xFor(idx)}
            y={height - 10}
            textAnchor="middle"
            className="chart-axis"
          >
            {o.displayOver}
          </text>
        ))}
      </svg>

      <div className="chart-readout">
        <strong>CRR {latestCrr.toFixed(2)}</strong>
        {latestRrr !== null && <span> · RRR {latestRrr.toFixed(2)}</span>}
      </div>
    </section>
  );
}
