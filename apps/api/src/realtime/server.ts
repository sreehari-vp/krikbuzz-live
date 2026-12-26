import type {
  BallEvent,
  ChatEvent,
  CommentaryEvent,
  InningsSummaryEvent,
  LeaderboardUpdatedEvent,
} from "@krikbuzz/shared";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import pino from "pino";
import WebSocket, { WebSocketServer } from "ws";
import type { AppConfig } from "../config/env.js";
import {
  subscribeToBalls,
  subscribeToChatMessages,
  subscribeToCommentaryUpdates,
  subscribeToLeaderboardUpdates,
  subscribeToSummaryUpdates,
} from "../cricket/events.js";
import { createMetrics } from "./metrics.js";
import { ClientSession } from "./session.js";
import { postgresReplayStore, type ReplayStore } from "./store.js";

type Subscribe = (listener: (event: BallEvent) => void) => () => void;
type SubscribeLeaderboard = (
  listener: (event: LeaderboardUpdatedEvent) => void,
) => () => void;
type SubscribeChat = (listener: (event: ChatEvent) => void) => () => void;
type SubscribeCommentary = (
  listener: (event: CommentaryEvent) => void,
) => () => void;
type SubscribeSummary = (
  listener: (event: InningsSummaryEvent) => void,
) => () => void;

function reject(socket: Duplex, status: number, reason: string): void {
  if (!socket.writable) return;
  socket.end(
    `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
}

function sameOriginHost(origin: string, host: string | undefined): boolean {
  if (!host) return false;
  try {
    const url = new URL(origin);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.host === host
    );
  } catch {
    return false;
  }
}

export class RealtimeServer {
  readonly metrics = createMetrics();
  private readonly wss: WebSocketServer;
  private readonly subscriptions = new Map<string, Set<ClientSession>>();
  private readonly sourceCounts = new Map<string, number>();
  private readonly pendingCounts = new Map<string, number>();
  private readonly upgradeRates = new Map<
    string,
    { start: number; count: number }
  >();
  private readonly unsubscribe: () => void;
  private readonly unsubscribeLeaderboard: () => void;
  private readonly unsubscribeChat: () => void;
  private readonly unsubscribeCommentary: () => void;
  private readonly unsubscribeSummary: () => void;
  private readonly heartbeat: ReturnType<typeof setInterval>;
  private readonly log: ReturnType<typeof pino>;
  private accepting = true;
  private closed = false;

  constructor(
    private readonly httpServer: Server,
    private readonly config: AppConfig,
    private readonly store: ReplayStore = postgresReplayStore,
    subscribe: Subscribe = subscribeToBalls,
    subscribeLeaderboard: SubscribeLeaderboard = subscribeToLeaderboardUpdates,
    subscribeChat: SubscribeChat = subscribeToChatMessages,
    subscribeCommentary: SubscribeCommentary = subscribeToCommentaryUpdates,
    subscribeSummary: SubscribeSummary = subscribeToSummaryUpdates,
  ) {
    this.log = pino({
      name: "realtime",
      level: config.NODE_ENV === "test" ? "silent" : "info",
    });
    this.wss = new WebSocketServer({
      noServer: true,
      clientTracking: false,
      perMessageDeflate: false,
      maxPayload: 1024,
    });
    httpServer.on("upgrade", this.onUpgrade);
    this.unsubscribe = subscribe((event) => this.broadcast(event));
    this.unsubscribeLeaderboard = subscribeLeaderboard((event) =>
      this.broadcastLeaderboard(event),
    );
    this.unsubscribeChat = subscribeChat((event) => this.broadcastChat(event));
    this.unsubscribeCommentary = subscribeCommentary((event) =>
      this.broadcastNotification(event),
    );
    this.unsubscribeSummary = subscribeSummary((event) =>
      this.broadcastNotification(event),
    );
    this.heartbeat = setInterval(
      () => this.pingClients(),
      config.WS_HEARTBEAT_MS,
    );
    this.heartbeat.unref();
  }

  private readonly onUpgrade = (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): void => {
    void this.accept(request, socket, head);
  };

  private async accept(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): Promise<void> {
    if (!this.accepting) {
      reject(socket, 503, "Service Unavailable");
      return;
    }
    const source = request.socket.remoteAddress ?? "unknown";
    const now = Date.now();
    const rate = this.upgradeRates.get(source);
    const current =
      rate && now - rate.start < 60_000 ? rate : { start: now, count: 0 };
    current.count++;
    this.upgradeRates.set(source, current);
    if (current.count > this.config.WS_UPGRADES_PER_MINUTE) {
      this.invalid(429, "Too Many Requests", socket);
      return;
    }
    let url: URL;
    try {
      url = new URL(request.url ?? "", "http://localhost");
    } catch {
      this.invalid(400, "Bad Request", socket);
      return;
    }
    if (url.pathname !== "/ws") {
      this.invalid(404, "Not Found", socket);
      return;
    }
    const keys = [...url.searchParams.keys()];
    if (
      keys.some((key) => !["matchId", "since"].includes(key)) ||
      url.searchParams.getAll("matchId").length !== 1 ||
      url.searchParams.getAll("since").length > 1
    ) {
      this.invalid(400, "Bad Request", socket);
      return;
    }
    const matchId = url.searchParams.get("matchId") ?? "";
    const rawSince = url.searchParams.get("since") ?? "0";
    const since = Number(rawSince);
    if (
      !/^[A-Za-z0-9_-]{1,32}$/.test(matchId) ||
      !/^(0|[1-9]\d*)$/.test(rawSince) ||
      !Number.isSafeInteger(since)
    ) {
      this.invalid(400, "Bad Request", socket);
      return;
    }
    const origin = request.headers.origin;
    if (
      origin &&
      !this.config.CORS_ORIGIN.includes(origin) &&
      !sameOriginHost(origin, request.headers.host)
    ) {
      this.invalid(403, "Forbidden", socket);
      return;
    }
    const pending = this.pendingCounts.get(source) ?? 0;
    if (
      this.metrics.active +
        [...this.pendingCounts.values()].reduce((a, b) => a + b, 0) >=
        this.config.WS_MAX_CONNECTIONS ||
      (this.sourceCounts.get(source) ?? 0) + pending >=
        this.config.WS_MAX_CONNECTIONS_PER_SOURCE
    ) {
      this.invalid(503, "Service Unavailable", socket);
      return;
    }
    this.pendingCounts.set(source, pending + 1);
    try {
      const latest = await this.store.latest(matchId);
      if (latest === null) {
        this.invalid(404, "Not Found", socket);
        return;
      }
      if (since > latest) {
        this.invalid(409, "Conflict", socket);
        return;
      }
      if (!this.accepting || socket.destroyed) {
        reject(socket, 503, "Service Unavailable");
        return;
      }
      this.wss.handleUpgrade(request, socket, head, (ws) => {
        const session = new ClientSession(
          ws,
          matchId,
          since,
          this.store,
          {
            batchSize: this.config.WS_REPLAY_BATCH_SIZE,
            maxReplayBufferEvents: this.config.WS_MAX_REPLAY_BUFFER_EVENTS,
            maxSocketQueueBytes: this.config.WS_MAX_SOCKET_QUEUE_BYTES,
          },
          this.metrics,
        );
        let group = this.subscriptions.get(matchId);
        if (!group) {
          group = new Set();
          this.subscriptions.set(matchId, group);
        }
        group.add(session);
        this.metrics.accepted++;
        this.metrics.active++;
        this.metrics.byMatch[matchId] = group.size;
        this.sourceCounts.set(source, (this.sourceCounts.get(source) ?? 0) + 1);
        ws.on("pong", () => (session.alive = true));
        ws.on("message", () => session.close(1008, "Read-only stream"));
        ws.on("error", () => session.close(1011, "Socket error"));
        ws.on("close", () => {
          session.markClosed();
          group.delete(session);
          if (group.size === 0) {
            this.subscriptions.delete(matchId);
            delete this.metrics.byMatch[matchId];
          } else this.metrics.byMatch[matchId] = group.size;
          this.metrics.active--;
          this.metrics.disconnected++;
          const remaining = (this.sourceCounts.get(source) ?? 1) - 1;
          if (remaining) this.sourceCounts.set(source, remaining);
          else this.sourceCounts.delete(source);
        });
        this.log.info(
          { matchId, active: this.metrics.active },
          "Stream connected",
        );
        void session.start();
      });
    } catch {
      this.invalid(503, "Service Unavailable", socket);
    } finally {
      const remaining = (this.pendingCounts.get(source) ?? 1) - 1;
      if (remaining) this.pendingCounts.set(source, remaining);
      else this.pendingCounts.delete(source);
    }
  }

  private invalid(status: number, reason: string, socket: Duplex): void {
    this.metrics.invalid++;
    reject(socket, status, reason);
  }

  private broadcast(event: BallEvent): void {
    const group = this.subscriptions.get(event.matchId);
    if (!group) return;
    const started = performance.now();
    const payload = JSON.stringify(event);
    for (const session of group) session.enqueue(event, payload);
    this.metrics.broadcastEnqueueMsTotal += performance.now() - started;
  }

  private broadcastLeaderboard(event: LeaderboardUpdatedEvent): void {
    const group = this.subscriptions.get(event.matchId);
    if (!group) return;
    const payload = JSON.stringify(event);
    for (const session of group) session.sendNotification(payload);
  }

  private broadcastChat(event: ChatEvent): void {
    this.broadcastNotification(event);
  }

  private broadcastNotification(event: { matchId: string }): void {
    const group = this.subscriptions.get(event.matchId);
    if (!group) return;
    const payload = JSON.stringify(event);
    for (const session of group) session.sendNotification(payload);
  }

  private pingClients(): void {
    for (const group of this.subscriptions.values()) {
      for (const session of group) {
        if (!session.alive) {
          session.socket.terminate();
          continue;
        }
        session.alive = false;
        if (session.socket.readyState === WebSocket.OPEN)
          session.socket.ping(undefined, undefined, (error) => {
            if (error) session.socket.terminate();
          });
      }
    }
    for (const [source, rate] of this.upgradeRates)
      if (Date.now() - rate.start >= 60_000) this.upgradeRates.delete(source);
  }

  stopAccepting(): void {
    this.accepting = false;
    this.httpServer.off("upgrade", this.onUpgrade);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.stopAccepting();
    clearInterval(this.heartbeat);
    this.unsubscribe();
    this.unsubscribeLeaderboard();
    this.unsubscribeChat();
    this.unsubscribeCommentary();
    this.unsubscribeSummary();
    for (const group of this.subscriptions.values())
      for (const session of group) session.close(1001, "Server restarting");
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timeout);
        clearInterval(poll);
        resolve();
      };
      const timeout = setTimeout(() => {
        for (const group of this.subscriptions.values())
          for (const session of group) session.socket.terminate();
        finish();
      }, 2000);
      const poll = setInterval(() => {
        if (this.metrics.active === 0) finish();
      }, 10);
      if (this.metrics.active === 0) finish();
    });
    this.wss.close();
    this.log.info({ metrics: this.metrics }, "Realtime server stopped");
  }
}
