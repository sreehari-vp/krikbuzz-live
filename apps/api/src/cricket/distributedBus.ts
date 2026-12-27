import { randomUUID } from "node:crypto";
import type {
  BallEvent,
  ChatEvent,
  CommentaryEvent,
  InningsSummaryEvent,
  LeaderboardUpdatedEvent,
} from "@krikbuzz/shared";
import {
  publishChatMessage,
  publishCommittedBall,
  publishCommentaryUpdated,
  publishInningsSummary,
  publishLeaderboardUpdated,
  subscribeToBalls,
  subscribeToChatMessages,
  subscribeToCommentaryUpdates,
  subscribeToLeaderboardUpdates,
  subscribeToSummaryUpdates,
} from "../cricket/events.js";
import type { RedisClients } from "../lib/redis.js";

export type DistributedEventPayload =
  | BallEvent
  | ChatEvent
  | LeaderboardUpdatedEvent
  | CommentaryEvent
  | InningsSummaryEvent;

export interface DistributedEnvelope {
  eventId: string;
  origin: string;
  matchId: string;
  kind: "ball" | "chat" | "leaderboard" | "commentary" | "summary";
  seq?: number;
  emittedAt: string;
  payload: DistributedEventPayload;
}

const MAX_SEEN_IDS = 4_000;
const remoteObjects = new WeakSet<object>();

/**
 * Coordinates cross-instance post-commit event distribution using Redis Pub/Sub.
 * Local subscribers still run immediately in-process; remote instances receive
 * published envelopes over Redis, skip their own origin, and deduplicate by
 * eventId. PostgreSQL remains the durable replay source if Pub/Sub misses events.
 */
export class DistributedEventBus {
  readonly channel: string;
  private readonly seen = new Set<string>();
  private readonly unsubs: Array<() => void> = [];
  private readonly remoteBallListeners = new Set<(event: BallEvent) => void>();
  private started = false;

  constructor(
    private readonly redis: RedisClients,
    private readonly instanceId: string,
  ) {
    this.channel = redis.key("events");
  }

  onRemoteBall(listener: (event: BallEvent) => void): () => void {
    this.remoteBallListeners.add(listener);
    return () => this.remoteBallListeners.delete(listener);
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;

    this.redis.sub.on("message", this.onMessage);
    await this.redis.sub.subscribe(this.channel);

    this.unsubs.push(
      subscribeToBalls((event) =>
        this.publish("ball", event.matchId, event, event.seq),
      ),
      subscribeToLeaderboardUpdates((event) =>
        this.publish("leaderboard", event.matchId, event),
      ),
      subscribeToChatMessages((event) =>
        this.publish("chat", event.matchId, event, event.message.seq),
      ),
      subscribeToCommentaryUpdates((event) =>
        this.publish("commentary", event.matchId, event, event.ballSeq),
      ),
      subscribeToSummaryUpdates((event) =>
        this.publish("summary", event.matchId, event),
      ),
    );
  }

  private remember(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > MAX_SEEN_IDS) {
      const oldest = this.seen.values().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    return true;
  }

  private publish(
    kind: DistributedEnvelope["kind"],
    matchId: string,
    payload: DistributedEventPayload,
    seq?: number,
  ): void {
    // Do not re-publish events that originated from Redis (without mutating wire payload).
    if (remoteObjects.has(payload)) return;
    const envelope: DistributedEnvelope = {
      eventId: `${this.instanceId}:${randomUUID()}`,
      origin: this.instanceId,
      matchId,
      kind,
      ...(seq !== undefined ? { seq } : {}),
      emittedAt: new Date().toISOString(),
      payload,
    };
    this.remember(envelope.eventId);
    void this.redis.pub
      .publish(this.channel, JSON.stringify(envelope))
      .catch(() => {
        // Redis Pub/Sub failure never rolls back committed PostgreSQL state.
        process.stderr.write(`Redis event publish failed (${kind}).\n`);
      });
  }

  private readonly onMessage = (channel: string, raw: string): void => {
    if (channel !== this.channel) return;
    let envelope: DistributedEnvelope;
    try {
      envelope = JSON.parse(raw) as DistributedEnvelope;
    } catch {
      return;
    }
    if (
      !envelope ||
      typeof envelope.eventId !== "string" ||
      envelope.origin === this.instanceId ||
      !this.remember(envelope.eventId)
    ) {
      return;
    }

    // Track remote origin in a WeakSet so JSON wire payloads stay clean and canonical.
    const clean = envelope.payload;
    remoteObjects.add(clean);
    if (envelope.kind === "ball") {
      const ball = clean as BallEvent;
      publishCommittedBall(ball);
      for (const listener of this.remoteBallListeners) listener(ball);
    } else if (envelope.kind === "leaderboard") {
      publishLeaderboardUpdated(clean as LeaderboardUpdatedEvent);
    } else if (envelope.kind === "chat") {
      publishChatMessage(clean as ChatEvent);
    } else if (envelope.kind === "commentary") {
      publishCommentaryUpdated(clean as CommentaryEvent);
    } else if (envelope.kind === "summary") {
      publishInningsSummary(clean as InningsSummaryEvent);
    }
  };

  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    for (const unsub of this.unsubs) unsub();
    this.unsubs.length = 0;
    this.redis.sub.off("message", this.onMessage);
    await this.redis.sub.unsubscribe(this.channel).catch(() => {});
    this.remoteBallListeners.clear();
  }
}
