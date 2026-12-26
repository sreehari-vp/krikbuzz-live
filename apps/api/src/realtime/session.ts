import type { BallEvent, StreamReadyEvent } from "@krikbuzz/shared";
import WebSocket from "ws";
import type { RealtimeMetrics } from "./metrics.js";
import type { ReplayStore } from "./store.js";

export interface SessionLimits {
  batchSize: number;
  maxReplayBufferEvents: number;
  maxSocketQueueBytes: number;
}

export class ClientSession {
  readonly buffer = new Map<number, { event: BallEvent; payload: string }>();
  alive = true;
  private replaying = true;
  private drainTask: Promise<void> | null = null;
  private closed = false;

  constructor(
    readonly socket: WebSocket,
    readonly matchId: string,
    private cursor: number,
    private readonly store: ReplayStore,
    private readonly limits: SessionLimits,
    private readonly metrics: RealtimeMetrics,
  ) {}

  get lastSent(): number {
    return this.cursor;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  close(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.buffer.clear();
    if (this.socket.readyState === WebSocket.OPEN)
      this.socket.close(code, reason);
    else this.socket.terminate();
  }

  markClosed(): void {
    this.closed = true;
    this.buffer.clear();
  }

  enqueue(event: BallEvent, payload: string): void {
    if (this.closed || event.seq <= this.cursor) return;
    this.buffer.set(event.seq, { event, payload });
    if (this.buffer.size > this.limits.maxReplayBufferEvents) {
      this.metrics.slowClients++;
      this.close(
        1013,
        "Replay buffer limit; reconnect with last processed seq",
      );
      return;
    }
    if (!this.replaying) void this.drain().catch(() => this.fail());
  }

  /**
   * Sends a non-ball control notification (e.g. leaderboard invalidation) only
   * once initial replay has completed. Never touches the ball buffer or cursor.
   */
  sendNotification(payload: string): void {
    if (this.closed || this.replaying) return;
    this.send(payload, "control");
  }

  async start(): Promise<void> {
    const started = performance.now();
    try {
      // The session was registered before this read. All later publications are buffered.
      const highWater = await this.store.latest(this.matchId);
      if (highWater === null || highWater < this.cursor)
        throw new Error("Invalid replay boundary");
      await this.replayThrough(highWater);
      if (this.closed) return;
      this.replaying = false;
      await this.drain();
      if (this.closed) return;
      const ready: StreamReadyEvent = {
        type: "ready",
        matchId: this.matchId,
        seq: this.cursor,
      };
      this.send(JSON.stringify(ready), "control");
      this.metrics.replayDurationMsTotal += performance.now() - started;
    } catch {
      this.fail();
    }
  }

  private send(payload: string, kind: "replay" | "live" | "control"): boolean {
    if (this.closed || this.socket.readyState !== WebSocket.OPEN) return false;
    if (
      this.socket.bufferedAmount + Buffer.byteLength(payload) >
      this.limits.maxSocketQueueBytes
    ) {
      this.metrics.slowClients++;
      this.close(1013, "Slow client; reconnect with last processed seq");
      return false;
    }
    try {
      this.socket.send(payload, (error) => {
        if (error) {
          this.metrics.sendFailures++;
          this.close(1011, "Send failed");
        }
      });
      if (kind === "replay") this.metrics.replaySent++;
      if (kind === "live") this.metrics.liveSent++;
      return true;
    } catch {
      this.metrics.sendFailures++;
      this.close(1011, "Send failed");
      return false;
    }
  }

  private async replayThrough(through: number): Promise<void> {
    while (!this.closed && this.cursor < through) {
      const balls = await this.store.batch(
        this.matchId,
        this.cursor,
        through,
        this.limits.batchSize,
      );
      if (balls.length === 0) throw new Error("Persisted sequence gap");
      for (const ball of balls) {
        if (this.closed) return;
        if (ball.seq !== this.cursor + 1)
          throw new Error("Persisted sequence gap");
        if (!this.send(JSON.stringify(ball), "replay")) return;
        this.cursor = ball.seq;
        this.buffer.delete(ball.seq);
      }
    }
  }

  private async drain(): Promise<void> {
    if (this.closed) return;
    if (this.drainTask) return this.drainTask;
    const task = this.drainLoop();
    this.drainTask = task;
    void task.then(
      () => {
        this.drainTask = null;
        if (!this.closed && !this.replaying && this.buffer.size > 0)
          void this.drain().catch(() => this.fail());
      },
      () => {
        this.drainTask = null;
        this.fail();
      },
    );
    return task;
  }

  private async drainLoop(): Promise<void> {
    while (!this.closed && this.buffer.size > 0) {
      const nextSeq = Math.min(...this.buffer.keys());
      if (nextSeq <= this.cursor) {
        this.buffer.delete(nextSeq);
        continue;
      }
      if (nextSeq > this.cursor + 1) {
        this.metrics.gapRecoveries++;
        await this.replayThrough(nextSeq - 1);
        continue;
      }
      const next = this.buffer.get(nextSeq)!;
      this.buffer.delete(nextSeq);
      if (!this.send(next.payload, "live")) return;
      this.cursor = next.event.seq;
    }
  }

  private fail(): void {
    if (!this.closed) this.close(1011, "Replay unavailable; reconnect");
  }
}
