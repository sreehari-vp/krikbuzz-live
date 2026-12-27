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
/** Non-ball notification indicating settled/voided predictions changed the leaderboard. */
export interface LeaderboardUpdatedEvent {
  type: "leaderboard";
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  settledCount: number;
  voidedCount: number;
  updatedAt: string;
}
/** Approved persistent fan chat event. Non-ball: never advances ball seq cursor. */
export interface ChatMessageRecord {
  id: string;
  matchId: string;
  seq: number;
  cycle: number | null;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}
export interface ChatEvent {
  type: "chat";
  matchId: string;
  message: ChatMessageRecord;
}
export type AiContentSource = "ai" | "factual" | "pending";
export type AskMatchSource = "ai" | "factual" | "refusal";

export const ASK_MAX_LENGTH = 400;

export interface AskMatchRequest {
  question: string;
}
export interface AskMatchResponse {
  answer: string;
  source: AskMatchSource;
  matchId: string;
  cycle: number;
  innings: number;
  asOfSeq: number;
  generatedAt: string;
  grounded: boolean;
  cached: boolean;
  referencedFactIds?: string[];
}

export interface BallCommentaryRecord {
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  ballSeq: number;
  over: number;
  ball: number;
  runs: number;
  wicket: boolean;
  extraType: CricketExtraType;
  text: string;
  source: AiContentSource;
  model: string | null;
  generatedAt: string | null;
}
export interface CommentaryHistoryResponse {
  matchId: string;
  entries: BallCommentaryRecord[];
  hasMore: boolean;
  nextBefore: number | null;
  latestBallSeq: number;
}
/** Non-ball WS event carrying persisted commentary updates; never advances ball seq. */
export interface CommentaryEvent {
  type: "commentary";
  matchId: string;
  ballSeq: number;
  commentary: BallCommentaryRecord;
}

export interface InningsSummaryRecord {
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  battingTeamName: string;
  score: ScoreSnapshot;
  status: "pending" | "ready" | "fallback";
  source: AiContentSource;
  overview: string;
  highlights: string[];
  limitation: string | null;
  model: string | null;
  generatedAt: string | null;
}
export interface InningsSummaryResponse {
  summary: InningsSummaryRecord;
}
/** Non-ball WS event announcing a persisted completed-innings summary update. */
export interface InningsSummaryEvent {
  type: "summary";
  matchId: string;
  summary: InningsSummaryRecord;
}

export type MatchStreamMessage =
  | BallEvent
  | StreamReadyEvent
  | LeaderboardUpdatedEvent
  | ChatEvent
  | CommentaryEvent
  | InningsSummaryEvent;

export const CHAT_MAX_LENGTH = 500;
export const CHAT_RATE_LIMIT_MAX = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;
export const CHAT_DEFAULT_LIMIT = 50;
export const CHAT_MAX_LIMIT = 100;

export interface CreateChatRequest {
  text: string;
}
export interface CreateChatResponse {
  message: ChatMessageRecord;
}
export interface ChatHistoryResponse {
  matchId: string;
  messages: ChatMessageRecord[];
  hasMore: boolean;
  nextBefore: number | null;
  latestSeq: number;
}

export const PREDICTION_BUCKETS = ["0-5", "6-10", "11+"] as const;
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];
export type PredictionStatus = "pending" | "settled" | "void";
export type PredictionDisplayStatus = "pending" | "locked" | "settled" | "void";
export type PredictionEligibilityReason =
  | "eligible"
  | "match_completed"
  | "innings_completed"
  | "no_eligible_over"
  | "already_predicted"
  | "over_locked";

/** Convert zero-based backend over index (0..19) to fan-facing over number (1..20). */
export function displayOverNumber(over: number): number {
  return over + 1;
}

export interface CreatePredictionRequest {
  innings: number;
  over: number;
  bucket: PredictionBucket;
  cycle?: number;
}
export interface PredictionRecord {
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  displayOver: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  locked: boolean;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
  createdAt: string;
  settledAt: string | null;
}
export interface PredictionEligibility {
  matchId: string;
  cycle: number;
  innings: number;
  matchStatus: "live" | "completed";
  eligible: boolean;
  over: number | null;
  displayOver: number | null;
  reason: PredictionEligibilityReason;
  currentOver: number;
  currentOverStarted: boolean;
  existingPrediction: PredictionRecord | null;
}
export interface CreatePredictionResponse {
  prediction: PredictionRecord;
}
export interface PredictionHistoryResponse {
  predictions: PredictionRecord[];
}
export interface PredictionEligibilityResponse {
  eligibility: PredictionEligibility;
}
export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  adjacentPredictions: number;
  settledPredictions: number;
}
export interface LeaderboardResponse {
  matchId: string;
  scope: "match_cumulative";
  entries: LeaderboardEntry[];
  currentUserEntry: LeaderboardEntry | null;
  updatedAt: string;
}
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

export interface AnalyticsOverPoint {
  over: number;
  displayOver: number;
  runs: number;
  batterRuns: number;
  extras: number;
  wickets: number;
  legalBalls: number;
  complete: boolean;
  cumulativeRuns: number;
  cumulativeWickets: number;
  cumulativeLegalBalls: number;
  runRate: number | null;
  requiredRunRate: number | null;
}

export interface AnalyticsPhase {
  id: "powerplay" | "middle" | "death";
  label: string;
  startOver: number;
  endOver: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number | null;
  boundaries: number;
  fours: number;
  sixes: number;
  dotBalls: number;
  started: boolean;
  complete: boolean;
}

export interface ScoringDistribution {
  singles: number;
  twos: number;
  threes: number;
  fours: number;
  sixes: number;
  otherBatterRuns: number;
  extras: number;
  totalRuns: number;
}

export interface AnalyticsBattingLeader {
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

export interface AnalyticsBowlingLeader {
  playerId: string;
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number | null;
  dotBalls: number;
}

export interface AnalyticsPartnership {
  index: number;
  batters: [string, string];
  runs: number;
  legalBalls: number;
  runRate: number | null;
  current: boolean;
}

export interface AnalyticsFallOfWicket {
  wicketNumber: number;
  seq: number;
  playerId: string;
  playerName: string;
  score: number;
  over: string;
  dismissal: CricketDismissal;
}

export interface AnalyticsInsights {
  highestScoringOver: {
    displayOver: number;
    runs: number;
    wickets: number;
  } | null;
  bestPartnership: {
    batters: string;
    runs: number;
    legalBalls: number;
  } | null;
  leadingScorer: { name: string; runs: number; balls: number } | null;
  leadingWicketTaker: {
    name: string;
    wickets: number;
    runsConceded: number;
    overs: string;
  } | null;
  boundaryPercentage: number | null;
  dotBallPercentage: number | null;
  boundaryDenominatorRuns: number;
  dotDenominatorBalls: number;
}

export interface InningsAnalytics {
  number: number;
  battingTeamId: string;
  battingTeamName: string;
  battingTeamShort: string;
  battingTeamColor: string;
  bowlingTeamName: string;
  score: ScoreSnapshot;
  target: number | null;
  complete: boolean;
  overs: AnalyticsOverPoint[];
  phases: AnalyticsPhase[];
  scoring: ScoringDistribution;
  battingLeaders: AnalyticsBattingLeader[];
  bowlingLeaders: AnalyticsBowlingLeader[];
  partnerships: AnalyticsPartnership[];
  fallOfWickets: AnalyticsFallOfWicket[];
  insights: AnalyticsInsights;
}

export interface MatchAnalyticsResponse {
  matchId: string;
  cycle: number;
  currentInnings: number;
  latestSeq: number;
  status: "live" | "completed";
  result: string | null;
  generatedAt: string;
  innings: InningsAnalytics[];
}
