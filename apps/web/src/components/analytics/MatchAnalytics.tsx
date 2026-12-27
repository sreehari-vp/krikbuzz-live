import { useState } from "react";
import { BarChart3 } from "lucide-react";
import type { MatchDetail } from "@krikbuzz/shared";
import { useMatchAnalytics } from "../../hooks/useMatchAnalytics";
import type { StreamStatus } from "../../lib/matchStream";
import { EmptyState, ErrorState, LoadingState } from "../ui";
import {
  BattingLeaders,
  BowlingLeaders,
  KeyInsightsRow,
  PartnershipsAndWickets,
  PhaseBreakdown,
  ScoringDistributionCard,
} from "./BreakdownPanels";
import { ManhattanChart } from "./ManhattanChart";
import { RunRateChart } from "./RunRateChart";
import { WormChart } from "./WormChart";

export function MatchAnalytics({
  match,
  connection,
  active,
}: {
  match: MatchDetail;
  connection: StreamStatus;
  active: boolean;
}) {
  const { analytics, loading, error, stale, retry } = useMatchAnalytics({
    matchId: match.id,
    match,
    active,
    connection,
  });
  const [selectedInnings, setSelectedInnings] = useState<{
    cycle: number;
    number: number;
  } | null>(null);

  const chosenNumber =
    selectedInnings?.cycle === match.cycle
      ? selectedInnings.number
      : (analytics?.currentInnings ?? match.innings);
  const current =
    analytics?.innings.find((i) => i.number === chosenNumber) ??
    analytics?.innings.at(-1) ??
    null;

  return (
    <div className="analytics-wrap">
      <div className="analytics-head">
        <h3>
          <BarChart3 aria-hidden="true" /> Match analytics
        </h3>
        {stale && analytics && (
          <small className="pred-note">Offline · analytics may be stale</small>
        )}
      </div>

      {loading && !analytics ? (
        <LoadingState label="Loading match analytics" />
      ) : error && !analytics ? (
        <ErrorState message={error} retry={retry} />
      ) : !analytics || !current ? (
        <EmptyState
          title="No analytics yet"
          detail="Analytics will appear once deliveries are recorded."
        />
      ) : (
        <>
          {analytics.innings.length > 1 && (
            <div className="innings-selector" aria-label="Analytics innings">
              {analytics.innings.map((inn) => (
                <button
                  key={inn.number}
                  type="button"
                  aria-pressed={current.number === inn.number}
                  onClick={() =>
                    setSelectedInnings({
                      cycle: analytics.cycle,
                      number: inn.number,
                    })
                  }
                >
                  Innings {inn.number} · {inn.battingTeamShort}
                </button>
              ))}
            </div>
          )}

          {error && <ErrorState message={error} retry={retry} />}

          <KeyInsightsRow innings={current} />

          <div className="analytics-two-col">
            <ManhattanChart innings={current} />
            <WormChart inningsList={analytics.innings} />
          </div>

          <div className="analytics-two-col">
            <RunRateChart innings={current} />
            <ScoringDistributionCard innings={current} />
          </div>

          <PhaseBreakdown innings={current} />

          <div className="analytics-two-col">
            <BattingLeaders innings={current} />
            <BowlingLeaders innings={current} />
          </div>

          <PartnershipsAndWickets innings={current} />

          <p className="innings-note">
            Deterministic calculations from persisted deliveries · Cycle{" "}
            {analytics.cycle} · Ball #{analytics.latestSeq}
          </p>
        </>
      )}
    </div>
  );
}
