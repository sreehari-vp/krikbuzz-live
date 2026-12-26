import type {
  BallEvent,
  ChatEvent,
  CommentaryEvent,
  InningsSummaryEvent,
  LeaderboardUpdatedEvent,
  MatchStreamMessage,
  StreamReadyEvent,
} from "@krikbuzz/shared";

export type StreamStatus =
  | "connecting"
  | "synchronizing"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "error";

export interface StreamState {
  status: StreamStatus;
  latestSeq: number;
  latestBall: BallEvent | null;
  reconnects: number;
  error: string | null;
}

export function matchStreamUrl(
  matchId: string,
  since: number,
  pageUrl = window.location.href,
): string {
  const url = new URL("/ws", pageUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("matchId", matchId);
  url.searchParams.set("since", String(since));
  return url.toString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseStreamMessage(raw: string): MatchStreamMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  if (
    value.type === "ready" &&
    typeof value.matchId === "string" &&
    Number.isSafeInteger(value.seq) &&
    Number(value.seq) >= 0
  )
    return value as unknown as StreamReadyEvent;
  if (
    value.type === "leaderboard" &&
    typeof value.matchId === "string" &&
    Number.isSafeInteger(value.cycle) &&
    Number(value.cycle) >= 1 &&
    Number.isSafeInteger(value.innings) &&
    (Number(value.innings) === 1 || Number(value.innings) === 2) &&
    Number.isSafeInteger(value.over) &&
    Number(value.over) >= 0 &&
    Number(value.over) <= 19 &&
    Number.isSafeInteger(value.settledCount) &&
    Number(value.settledCount) >= 0 &&
    Number.isSafeInteger(value.voidedCount) &&
    Number(value.voidedCount) >= 0 &&
    typeof value.updatedAt === "string"
  )
    return value as unknown as LeaderboardUpdatedEvent;
  if (
    value.type === "chat" &&
    typeof value.matchId === "string" &&
    isRecord(value.message) &&
    typeof value.message.id === "string" &&
    value.message.matchId === value.matchId &&
    Number.isSafeInteger(value.message.seq) &&
    Number(value.message.seq) >= 1 &&
    (value.message.cycle === null ||
      Number.isSafeInteger(value.message.cycle)) &&
    typeof value.message.userId === "string" &&
    typeof value.message.name === "string" &&
    typeof value.message.text === "string" &&
    typeof value.message.createdAt === "string"
  )
    return value as unknown as ChatEvent;
  if (
    value.type === "commentary" &&
    typeof value.matchId === "string" &&
    Number.isSafeInteger(value.ballSeq) &&
    Number(value.ballSeq) >= 1 &&
    isRecord(value.commentary) &&
    typeof value.commentary.text === "string" &&
    (value.commentary.source === "ai" ||
      value.commentary.source === "factual" ||
      value.commentary.source === "pending")
  )
    return value as unknown as CommentaryEvent;
  if (
    value.type === "summary" &&
    typeof value.matchId === "string" &&
    isRecord(value.summary) &&
    Number.isSafeInteger(value.summary.cycle) &&
    Number.isSafeInteger(value.summary.innings) &&
    typeof value.summary.overview === "string" &&
    Array.isArray(value.summary.highlights)
  )
    return value as unknown as InningsSummaryEvent;
  if (value.type !== "ball" || !isRecord(value.score)) return null;
  const strings = [
    "matchId",
    "batterId",
    "nonStrikerId",
    "bowlerId",
    "createdAt",
  ];
  const numbers = [
    "cycle",
    "seq",
    "innings",
    "over",
    "ball",
    "batterRuns",
    "extras",
    "runs",
  ];
  const booleans = [
    "legal",
    "wicket",
    "freeHit",
    "overComplete",
    "inningsComplete",
    "matchComplete",
  ];
  if (
    strings.some((key) => typeof value[key] !== "string") ||
    numbers.some(
      (key) => !Number.isSafeInteger(value[key]) || Number(value[key]) < 0,
    ) ||
    booleans.some((key) => typeof value[key] !== "boolean") ||
    !Number.isSafeInteger(value.score.runs) ||
    !Number.isSafeInteger(value.score.wickets) ||
    !Number.isSafeInteger(value.score.legalBalls) ||
    typeof value.score.overs !== "string" ||
    ![null, "wide", "no_ball"].includes(value.extraType as string | null) ||
    ![null, "bowled", "caught", "lbw", "run_out"].includes(
      value.dismissal as string | null,
    ) ||
    !(
      value.dismissedPlayerId === null ||
      typeof value.dismissedPlayerId === "string"
    ) ||
    Number(value.seq) < 1
  )
    return null;
  return value as unknown as BallEvent;
}

export function reconnectDelay(attempt: number, random = Math.random): number {
  const base = Math.min(10_000, 500 * 2 ** Math.min(attempt, 5));
  return Math.round(base * (0.8 + random() * 0.4));
}

export class MatchStream {
  private socket: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stableTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private attempts = 0;
  private stopped = true;
  private state: StreamState;

  constructor(
    private readonly matchId: string,
    initialSequence: number,
    private readonly onUpdate: (state: StreamState) => void,
    private readonly onBall?: (ball: BallEvent) => void,
    private readonly onLeaderboard?: (event: LeaderboardUpdatedEvent) => void,
    private readonly onChat?: (event: ChatEvent) => void,
    private readonly onCommentary?: (event: CommentaryEvent) => void,
    private readonly onSummary?: (event: InningsSummaryEvent) => void,
  ) {
    if (
      !/^[A-Za-z0-9_-]{1,32}$/.test(matchId) ||
      !Number.isSafeInteger(initialSequence) ||
      initialSequence < 0
    )
      throw new Error("Invalid match subscription");
    this.state = {
      status: "disconnected",
      latestSeq: initialSequence,
      latestBall: null,
      reconnects: 0,
      error: null,
    };
  }

  get snapshot(): StreamState {
    return this.state;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    window.addEventListener("offline", this.offline);
    window.addEventListener("online", this.online);
    this.connect();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.generation++;
    window.removeEventListener("offline", this.offline);
    window.removeEventListener("online", this.online);
    this.clearTimers();
    this.socket?.close(1000, "Subscription stopped");
    this.socket = null;
    this.update({ status: "disconnected" });
  }

  private update(change: Partial<StreamState>): void {
    this.state = { ...this.state, ...change };
    this.onUpdate(this.state);
  }

  private clearTimers(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.timer = null;
    this.stableTimer = null;
  }

  private readonly offline = (): void => {
    this.clearTimers();
    this.generation++;
    this.socket?.close();
    this.socket = null;
    this.update({ status: "disconnected", error: "Browser is offline" });
  };

  private readonly online = (): void => {
    if (!this.stopped && !this.socket) this.connect();
  };

  private connect(): void {
    if (this.stopped || !navigator.onLine) return;
    const generation = ++this.generation;
    this.update({
      status: this.attempts ? "reconnecting" : "connecting",
      error: null,
    });
    const socket = new WebSocket(
      matchStreamUrl(this.matchId, this.state.latestSeq),
    );
    this.socket = socket;
    socket.onopen = () => {
      if (generation !== this.generation) return;
      this.update({ status: "synchronizing" });
      this.stableTimer = setTimeout(() => {
        this.attempts = 0;
      }, 5000);
    };
    socket.onmessage = (message) => {
      if (generation !== this.generation) return;
      const parsed = parseStreamMessage(String(message.data));
      if (!parsed || parsed.matchId !== this.matchId) return;
      if (parsed.type === "ready") {
        this.update({ status: "connected" });
        return;
      }
      if (parsed.type === "leaderboard") {
        // Non-ball notifications must never advance the ball replay cursor.
        this.onLeaderboard?.(parsed);
        return;
      }
      if (parsed.type === "chat") {
        // Chat events use their own durable cursor and never advance ball seq.
        this.onChat?.(parsed);
        return;
      }
      if (parsed.type === "commentary") {
        this.onCommentary?.(parsed);
        return;
      }
      if (parsed.type === "summary") {
        this.onSummary?.(parsed);
        return;
      }
      if (parsed.seq <= this.state.latestSeq) return;
      if (parsed.seq !== this.state.latestSeq + 1) {
        this.update({ error: "Sequence gap; replaying missed balls" });
        socket.close(4000, "Sequence gap");
        return;
      }
      try {
        this.onBall?.(parsed);
      } catch {
        this.update({
          error:
            "Ball application failed; replaying from the last applied sequence",
        });
        socket.close(4000, "Ball application failed");
        return;
      }
      this.update({ latestSeq: parsed.seq, latestBall: parsed });
    };
    socket.onclose = (event) => {
      if (generation !== this.generation || this.stopped) return;
      this.socket = null;
      this.clearTimers();
      if (event.code === 1008) {
        this.update({ status: "error", error: "Subscription rejected" });
        return;
      }
      if (navigator.onLine) void this.checkAndReconnect(generation);
      else this.update({ status: "disconnected", error: "Browser is offline" });
    };
    socket.onerror = () => {
      if (generation === this.generation)
        this.update({ error: "WebSocket connection failed" });
    };
  }

  private async checkAndReconnect(generation: number): Promise<void> {
    // Browser WebSocket APIs hide the HTTP rejection status. REST distinguishes
    // permanent unknown-match/future-cursor errors from transient outages.
    try {
      const response = await fetch(
        `/api/matches/${encodeURIComponent(this.matchId)}`,
      );
      if (generation !== this.generation || this.stopped) return;
      if (response.status === 404 || response.status === 400) {
        this.update({
          status: "error",
          error: "Match subscription is invalid",
        });
        return;
      }
      if (response.ok) {
        const body: unknown = await response.json();
        if (generation !== this.generation || this.stopped) return;
        if (
          isRecord(body) &&
          isRecord(body.match) &&
          typeof body.match.latestSeq === "number" &&
          this.state.latestSeq > body.match.latestSeq
        ) {
          this.update({
            status: "error",
            error: "Sequence cursor is ahead of the match",
          });
          return;
        }
      }
    } catch {
      /* Network outage: retry with backoff. */
    }
    if (generation !== this.generation || this.stopped || !navigator.onLine)
      return;
    if (this.attempts >= 12) {
      this.update({ status: "error", error: "Reconnect limit reached" });
      return;
    }
    const delay = reconnectDelay(this.attempts++);
    this.update({
      status: "reconnecting",
      reconnects: this.state.reconnects + 1,
    });
    this.timer = setTimeout(() => {
      this.timer = null;
      this.connect();
    }, delay);
  }
}
