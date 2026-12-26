import { Link, useParams } from "react-router-dom";
import { FixtureList } from "../components/cricket/MatchCard";
import { MatchCentre } from "./Home";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  ResponsiveContainer,
} from "../components/ui";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AuthForm } from "../features/auth/AuthForm";
import { useLiveMatch, useMatchDirectory } from "../hooks/useLiveMatch";
import { useMatchChat } from "../hooks/useMatchChat";
import {
  DEMO_MATCH_ID,
  type ChatEvent,
  type CommentaryEvent,
  type InningsSummaryRecord,
} from "@krikbuzz/shared";

export function MatchesPage() {
  const directory = useMatchDirectory();
  const selected =
    directory.matches.find((match) => match.id === DEMO_MATCH_ID) ??
    directory.matches[0];
  const live = useLiveMatch(selected?.id ?? null);
  const matches = directory.matches.map((match) =>
    live.match?.id === match.id ? live.match : match,
  );
  return (
    <div className="list-page">
      <div className="container">
        <h1>Matches</h1>
        <p>Live scores from the match engine</p>
      </div>
      {directory.loading ? (
        <LoadingState label="Loading matches" />
      ) : directory.error ? (
        <ErrorState message={directory.error} retry={directory.retry} />
      ) : matches.length === 0 ? (
        <EmptyState
          title="No matches available"
          detail="The match directory is empty."
        />
      ) : (
        <FixtureList
          matches={matches}
          listing
          {...(live.transitioning && live.match
            ? { transitioningMatchId: live.match.id }
            : {})}
        />
      )}
    </div>
  );
}
export function MatchPage() {
  const { id } = useParams();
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
  const live = useLiveMatch(id ?? null, { onChat, onCommentary, onSummary });
  const chat = useMatchChat(id ?? null, live.chatReconnectVersion);
  useEffect(() => {
    chatHandlerRef.current = chat.receiveLiveMessage;
  }, [chat.receiveLiveMessage]);
  return live.match ? (
    <div className="container detail">
      <h1>Match centre</h1>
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
      />
    </div>
  ) : live.loading ? (
    <div className="container detail">
      <LoadingState label="Loading match centre" />
    </div>
  ) : (
    <PageFrame
      eyebrow="Match centre"
      title="Match unavailable"
      description={live.error ?? "No match was selected."}
    >
      {live.error && (
        <button className="button button-secondary" onClick={live.retry}>
          Try again
        </button>
      )}
      <Link to="/matches">Browse matches</Link>
    </PageFrame>
  );
}
export function LoginPage() {
  return <AuthForm mode="login" />;
}
export function SignupPage() {
  return <AuthForm mode="signup" />;
}
export function NotFoundPage() {
  return (
    <PageFrame
      eyebrow="404"
      title="This over is out of play."
      description="We couldn't find the page you were looking for."
    >
      <Link className="button button-primary" to="/">
        Back to home
      </Link>
    </PageFrame>
  );
}

function PageFrame({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <ResponsiveContainer className="route-page">
      <PageHeader eyebrow={eyebrow} title={title} description={description} />
      <div className="route-content">{children}</div>
    </ResponsiveContainer>
  );
}
