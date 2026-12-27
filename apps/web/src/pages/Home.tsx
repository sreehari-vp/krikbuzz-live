import { useCallback, useEffect, useRef, useState } from "react";
import { MatchAnalytics } from "../components/analytics/MatchAnalytics";
import { AskMatchPanel } from "../components/cricket/AskMatchPanel";
import { ChatPanel } from "../components/cricket/ChatPanel";
import { CommentaryPanel } from "../components/cricket/CommentaryPanel";
import { InningsSummaryCard } from "../components/cricket/InningsSummaryCard";
import {
  FixtureList,
  ScoreDisplay,
  TeamMark,
} from "../components/cricket/MatchCard";
import { LeaderboardSidebarCard } from "../components/cricket/LeaderboardCard";
import { PredictionPanel } from "../components/cricket/PredictionPanel";
import { WicketAlertButton } from "../components/cricket/WicketAlertButton";
import { ApiStatus } from "../components/layout/ApiStatus";
import { EmptyState, ErrorState, LoadingState } from "../components/ui";
import { useLiveMatch, useMatchDirectory } from "../hooks/useLiveMatch";
import { useMatchChat } from "../hooks/useMatchChat";
import { usePredictions } from "../hooks/usePredictions";
import { Activity, ListOrdered, Waves } from "lucide-react";
import type {
  ChatEvent,
  CommentaryEvent,
  InningsDetail,
  InningsSummaryRecord,
  MatchDetail,
  MatchTeam,
} from "@krikbuzz/shared";
import { DEMO_MATCH_ID } from "@krikbuzz/shared";
import { useSearchParams } from "react-router-dom";
import {
  ballDescription,
  ballLabel,
  matchSituation,
  teamScore,
} from "../lib/cricketDisplay";
import type { StreamStatus } from "../lib/matchStream";

const tabs = ["Live", "Scorecard", "Commentary", "Analytics", "Chat"] as const;

function ScoreTable({ innings }: { innings: InningsDetail }) {
  return (
    <div className="score-tables">
      <table className="batting">
        <caption>Batting · innings {innings.number}</caption>
        <thead>
          <tr>
            {["Batter", "R", "B", "4s", "6s", "SR"].map((head) => (
              <th key={head}>{head}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {innings.batting.map((player) => (
            <tr key={player.playerId}>
              <td>
                {player.name}
                {!innings.complete &&
                (player.playerId === innings.strikerId ||
                  player.playerId === innings.nonStrikerId)
                  ? " *"
                  : ""}
                {!innings.complete && player.playerId === innings.strikerId && (
                  <small> striker</small>
                )}
                {!innings.complete &&
                  player.playerId === innings.nonStrikerId && (
                    <small> non-striker</small>
                  )}
                {player.dismissed && (
                  <small> {player.dismissal?.replace("_", " ") ?? "out"}</small>
                )}
              </td>
              <td>{player.runs}</td>
              <td>{player.balls}</td>
              <td>{player.fours}</td>
              <td>{player.sixes}</td>
              <td>{player.strikeRate?.toFixed(2) ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="batting">
        <caption>Bowling</caption>
        <thead>
          <tr>
            {["Bowler", "O", "R", "W", "Econ"].map((head) => (
              <th key={head}>{head}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {innings.bowling.map((player) => (
            <tr key={player.playerId}>
              <td>
                {player.name}
                {!innings.complete && player.playerId === innings.bowlerId
                  ? " *"
                  : ""}
              </td>
              <td>{player.overs}</td>
              <td>{player.runsConceded}</td>
              <td>{player.wickets}</td>
              <td>{player.economy?.toFixed(2) ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="innings-note">
        Extras {innings.extras} · Partnership {innings.partnership.runs} (
        {innings.partnership.balls} balls)
      </p>
      {innings.fallOfWickets.length > 0 && (
        <p className="innings-note">
          Fall of wickets:{" "}
          {innings.fallOfWickets
            .map(
              (wicket) => `${wicket.score}/${wicket.wickets} (${wicket.over})`,
            )
            .join(", ")}
        </p>
      )}
    </div>
  );
}

function ScoreRow({
  match,
  team,
  transitioning,
}: {
  match: MatchDetail;
  team: MatchTeam;
  transitioning: boolean;
}) {
  return (
    <div className="score-row">
      <TeamMark team={team} />
      <strong>{team.shortName}</strong>
      <ScoreDisplay score={transitioning ? null : teamScore(match, team)} />
    </div>
  );
}

export function MatchCentre({
  match,
  connection,
  scorecardSyncing,
  transitioning,
  error,
  retry,
  chat,
  liveCommentary = [],
  liveSummary = null,
  offlineSavedAt = null,
}: {
  match: MatchDetail;
  connection: StreamStatus;
  scorecardSyncing: boolean;
  transitioning: boolean;
  error?: string | null;
  retry?: () => void;
  chat?: ReturnType<typeof useMatchChat>;
  liveCommentary?: CommentaryEvent[];
  liveSummary?: InningsSummaryRecord | null;
  offlineSavedAt?: string | null;
}) {
  const [query, setQuery] = useSearchParams();
  const [selectedInnings, setSelectedInnings] = useState<{
    cycle: number;
    number: number;
  } | null>(null);
  const tab =
    tabs.find((item) => item.toLowerCase() === query.get("view")) ?? "Live";
  const currentInnings = match.inningsDetails.find(
    (inning) => inning.number === match.innings,
  );
  const recent = transitioning
    ? []
    : match.recentBalls.filter((ball) => ball.cycle === match.cycle);
  const shownInnings =
    selectedInnings?.cycle === match.cycle
      ? selectedInnings.number
      : match.innings;
  const selectedScorecard = match.inningsDetails.find(
    (inning) => inning.number === shownInnings,
  );
  const battingTeam =
    match.battingTeamId === match.homeTeam.id ? match.homeTeam : match.awayTeam;
  return (
    <section className="panel centre" aria-label="Match centre">
      <div className="score-photo">
        <div className="score-ink">
          <div className="kicker">
            <span className="onair">
              {transitioning
                ? "Synchronizing"
                : match.status === "live"
                  ? "Live match"
                  : "Match complete"}
            </span>
            {match.format} · {match.venue}
          </div>
          <h2>
            {match.homeTeam.name} <i>vs</i> {match.awayTeam.name}
          </h2>
          <ScoreRow
            match={match}
            team={match.homeTeam}
            transitioning={transitioning}
          />
          <ScoreRow
            match={match}
            team={match.awayTeam}
            transitioning={transitioning}
          />
          <p>
            {transitioning
              ? "Synchronizing the new innings…"
              : `${matchSituation(match)} · ${battingTeam.name} batting`}
            {!transitioning && match.lastResult
              ? ` · Previous result: ${match.lastResult}`
              : ""}
          </p>
        </div>
      </div>
      <div className="stream-state" role="status" aria-live="polite">
        <span
          className={
            offlineSavedAt
              ? "stream-dot"
              : connection === "connected"
                ? "stream-dot connected"
                : "stream-dot"
          }
        />
        {offlineSavedAt
          ? `Offline snapshot · cached ${new Date(offlineSavedAt).toLocaleTimeString()} (not live)`
          : connection === "connected"
            ? "Live updates connected"
            : connection === "reconnecting"
              ? "Reconnecting · score may be stale"
              : connection === "synchronizing"
                ? "Replaying missed balls"
                : connection === "connecting"
                  ? "Connecting to live updates"
                  : connection === "error"
                    ? "Unable to connect to live updates"
                    : "Offline · score may be stale"}
        <small> · Ball #{match.latestSeq}</small>
        <WicketAlertButton
          matchId={match.id}
          disabled={Boolean(offlineSavedAt)}
        />
      </div>
      {error && <ErrorState message={error} {...(retry ? { retry } : {})} />}
      <div className="match-tabs" aria-label="Match views">
        {tabs.map((item) => (
          <button
            key={item}
            aria-pressed={item === tab}
            onClick={() =>
              setQuery(
                { view: item.toLowerCase() },
                { preventScrollReset: true },
              )
            }
          >
            {item}
          </button>
        ))}
      </div>
      <div className="innings">
        {tab === "Live" &&
          (transitioning ? (
            <LoadingState label="Synchronizing new innings" />
          ) : (
            <>
              <h3>
                <Activity /> Innings {match.innings} snapshot
              </h3>
              <div className="metrics">
                {[
                  ["Target", match.target ?? "—"],
                  ["Current run rate", match.currentRunRate?.toFixed(2) ?? "—"],
                  ["Required rate", match.requiredRunRate?.toFixed(2) ?? "—"],
                  ["Balls remaining", match.legalBallsRemaining],
                ].map(([key, value]) => (
                  <div key={key}>
                    <small>{key}</small>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>
              <div className="deliveries">
                <b>Recent balls</b>
                {recent.slice(-6).map((ball) => (
                  <span
                    title={ballDescription(ball, match)}
                    className={
                      ball.wicket ? "wicket" : ball.runs >= 4 ? "boundary" : ""
                    }
                    key={ball.seq}
                  >
                    {ballLabel(ball)}
                  </span>
                ))}
                {recent.length === 0 && <small>No balls yet</small>}
              </div>
              {scorecardSyncing && (
                <p className="innings-note" role="status">
                  Updating player figures…
                </p>
              )}
              {currentInnings && <ScoreTable innings={currentInnings} />}
            </>
          ))}
        {tab === "Scorecard" && (
          <>
            <h3>
              <ListOrdered /> Innings scorecard
            </h3>
            {!transitioning && (
              <div className="innings-selector" aria-label="Choose innings">
                {match.inningsDetails.map((inning) => (
                  <button
                    key={inning.number}
                    aria-pressed={shownInnings === inning.number}
                    onClick={() =>
                      setSelectedInnings({
                        cycle: match.cycle,
                        number: inning.number,
                      })
                    }
                  >
                    Innings {inning.number}
                    {inning.number === match.innings ? " · Current" : ""}
                  </button>
                ))}
              </div>
            )}
            {transitioning ? (
              <LoadingState label="Synchronizing new innings" />
            ) : (
              scorecardSyncing &&
              shownInnings === match.innings && (
                <p className="innings-note" role="status">
                  Updating scorecard…
                </p>
              )
            )}
            {!transitioning &&
              selectedScorecard &&
              [selectedScorecard].map((inning) => (
                <div className="scorecard-innings" key={inning.number}>
                  <div className="team-row">
                    <TeamMark
                      team={
                        inning.battingTeamId === match.homeTeam.id
                          ? match.homeTeam
                          : match.awayTeam
                      }
                    />
                    <strong>
                      {inning.battingTeamId === match.homeTeam.id
                        ? match.homeTeam.name
                        : match.awayTeam.name}
                    </strong>
                    <ScoreDisplay score={inning.score} />
                  </div>
                  <ScoreTable innings={inning} />
                  {inning.complete && (
                    <InningsSummaryCard
                      matchId={match.id}
                      cycle={match.cycle}
                      innings={inning.number}
                      liveSummary={liveSummary}
                    />
                  )}
                </div>
              ))}
          </>
        )}
        {tab === "Commentary" && (
          <CommentaryPanel match={match} liveEvents={liveCommentary} />
        )}
        {tab === "Analytics" && (
          <MatchAnalytics
            match={match}
            connection={connection}
            active={tab === "Analytics"}
          />
        )}
        {tab === "Chat" &&
          (chat ? (
            <ChatPanel
              messages={chat.messages}
              hasMore={chat.hasMore}
              loading={chat.loading}
              loadingOlder={chat.loadingOlder}
              sending={chat.sending}
              historyError={chat.historyError}
              sendError={chat.sendError}
              connection={connection}
              onLoadOlder={chat.loadOlder}
              onSend={chat.send}
              onRetry={chat.retry}
              onClearError={chat.clearSendError}
            />
          ) : (
            <>
              <h3>Fan chat</h3>
              <p>Loading chat…</p>
            </>
          ))}
      </div>
    </section>
  );
}

function FanSidebar({
  matchId,
  match,
  connection,
  leaderboardVersion,
}: {
  matchId: string | null;
  match: MatchDetail | null;
  connection: StreamStatus;
  leaderboardVersion: number;
}) {
  const predictions = usePredictions({
    matchId,
    match,
    leaderboardVersion,
    leaderboardLimit: 5,
    historyLimit: 5,
    includeHistory: true,
  });
  const latestSettled =
    predictions.history.find((item) => item.status === "settled") ?? null;
  return (
    <aside className="fan-side">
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
        compact
      />
      <AskMatchPanel matchId={matchId} match={match} />
      <LeaderboardSidebarCard
        leaderboard={predictions.leaderboard}
        loading={predictions.leaderboardLoading}
        error={predictions.leaderboardError}
        connection={connection}
        onRetry={predictions.refresh}
      />
    </aside>
  );
}

export function Home() {
  const directory = useMatchDirectory();
  const selected =
    directory.matches.find((match) => match.id === DEMO_MATCH_ID) ??
    directory.matches[0];
  const [liveCommentary, setLiveCommentary] = useState<CommentaryEvent[]>([]);
  const [liveSummary, setLiveSummary] = useState<InningsSummaryRecord | null>(
    null,
  );
  const chatHandlerRef = useRef<(event: ChatEvent) => void>(() => {});
  const onChat = useCallback((event: ChatEvent) => {
    chatHandlerRef.current(event);
  }, []);
  const onCommentary = useCallback((event: CommentaryEvent) => {
    setLiveCommentary((prev) =>
      [...prev.filter((item) => item.ballSeq !== event.ballSeq), event].slice(
        -40,
      ),
    );
  }, []);
  const onSummary = useCallback(
    (event: {
      type: "summary";
      matchId: string;
      summary: InningsSummaryRecord;
    }) => {
      setLiveSummary(event.summary);
    },
    [],
  );
  const live = useLiveMatch(selected?.id ?? null, {
    onChat,
    onCommentary,
    onSummary,
  });
  const chat = useMatchChat(selected?.id ?? null, live.chatReconnectVersion);
  useEffect(() => {
    chatHandlerRef.current = chat.receiveLiveMessage;
  }, [chat.receiveLiveMessage]);
  const matches = directory.matches.map((match) =>
    live.match?.id === match.id ? live.match : match,
  );
  return (
    <>
      {directory.loading ? (
        <LoadingState label="Loading matches" />
      ) : directory.error ? (
        <ErrorState message={directory.error} retry={directory.retry} />
      ) : directory.matches.length === 0 ? (
        <EmptyState
          title="No matches available"
          detail="The match directory is empty."
        />
      ) : (
        <FixtureList
          matches={matches}
          {...(live.transitioning && live.match
            ? { transitioningMatchId: live.match.id }
            : {})}
        />
      )}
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
          <div>
            {live.loading ? (
              <LoadingState label="Loading match centre" />
            ) : live.match ? (
              <MatchCentre
                match={live.match}
                connection={live.connection}
                scorecardSyncing={live.scorecardSyncing}
                transitioning={live.transitioning}
                error={live.error}
                retry={live.retry}
                chat={chat}
                liveCommentary={liveCommentary}
                liveSummary={liveSummary}
                offlineSavedAt={live.offlineSavedAt}
              />
            ) : live.error ? (
              <ErrorState message={live.error} retry={live.retry} />
            ) : (
              <EmptyState
                title="Match centre unavailable"
                detail="Select a match when one is available."
              />
            )}
          </div>
          <FanSidebar
            matchId={selected?.id ?? null}
            match={live.match}
            connection={live.connection}
            leaderboardVersion={live.leaderboardVersion}
          />
        </div>
      </div>
    </>
  );
}
