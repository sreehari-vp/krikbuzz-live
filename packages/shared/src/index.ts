export const APP_NAME = "Krikbuzz Live";
export const DEMO_MATCH_ID = "demo";

export interface HealthResponse {
  status: "ok";
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
  };
}

export type UserRole = "fan" | "admin";
export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}
export interface SignupRequest {
  email: string;
  password: string;
  name: string;
}
export interface LoginRequest {
  email: string;
  password: string;
}
export interface AuthResponse {
  token: string;
  user: PublicUser;
}
export interface CurrentUserResponse {
  user: PublicUser;
}

export type CricketExtraType = "wide" | "no_ball" | null;
export type CricketDismissal = "bowled" | "caught" | "lbw" | "run_out" | null;
export interface ScoreSnapshot {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
}
export interface BallEvent {
  type: "ball";
  matchId: string;
  cycle: number;
  seq: number;
  innings: number;
  over: number;
  ball: number;
  legal: boolean;
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  batterRuns: number;
  extras: number;
  extraType: CricketExtraType;
  runs: number;
  wicket: boolean;
  dismissal: CricketDismissal;
  dismissedPlayerId: string | null;
  freeHit: boolean;
  score: ScoreSnapshot;
  overComplete: boolean;
  inningsComplete: boolean;
  matchComplete: boolean;
  createdAt: string;
}
/** Sent after initial persisted replay and buffered live events have drained. */
export interface StreamReadyEvent {
  type: "ready";
  matchId: string;
  seq: number;
}
export type MatchStreamMessage = BallEvent | StreamReadyEvent;
export interface MatchTeam {
  id: string;
  name: string;
  shortName: string;
  brandColor: string;
}
export interface MatchSummary {
  id: string;
  homeTeam: MatchTeam;
  awayTeam: MatchTeam;
  venue: string;
  format: "T20";
  status: "live" | "completed";
  cycle: number;
  innings: number;
  latestSeq: number;
  battingTeamId: string;
  score: ScoreSnapshot;
  inningsScores: {
    number: number;
    battingTeamId: string;
    score: ScoreSnapshot;
  }[];
  target: number | null;
  runsRemaining: number | null;
  legalBallsRemaining: number;
  currentRunRate: number | null;
  requiredRunRate: number | null;
  lastResult: string | null;
  result: string | null;
}
export interface BattingLine {
  playerId: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number | null;
  dismissed: boolean;
  dismissal: CricketDismissal;
}
export interface BowlingLine {
  playerId: string;
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number | null;
}
export interface FallOfWicket {
  seq: number;
  playerId: string;
  score: number;
  wickets: number;
  over: string;
}
export interface InningsDetail {
  number: number;
  battingTeamId: string;
  bowlingTeamId: string;
  score: ScoreSnapshot;
  extras: number;
  target: number | null;
  complete: boolean;
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
  freeHit: boolean;
  partnership: { runs: number; balls: number };
  batting: BattingLine[];
  bowling: BowlingLine[];
  fallOfWickets: FallOfWicket[];
}
export interface MatchDetail extends MatchSummary {
  inningsDetails: InningsDetail[];
  recentBalls: BallEvent[];
}
export interface MatchesResponse {
  matches: MatchSummary[];
}
export interface MatchDetailResponse {
  match: MatchDetail;
}
export interface BallHistoryResponse {
  balls: BallEvent[];
}
