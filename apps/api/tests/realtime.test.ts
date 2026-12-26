import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type {
  BallEvent,
  ChatEvent,
  LeaderboardUpdatedEvent,
} from "@krikbuzz/shared";
import WebSocket from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config/env.js";
import { RealtimeServer } from "../src/realtime/server.js";
import type { ReplayStore } from "../src/realtime/store.js";

const event = (seq: number, matchId = "demo", cycle = 1): BallEvent => ({
  type: "ball",
  matchId,
  cycle,
  seq,
  innings: 1,
  over: 0,
  ball: seq,
  legal: true,
  batterId: "a",
  nonStrikerId: "b",
  bowlerId: "c",
  batterRuns: 1,
  extras: 0,
  extraType: null,
  runs: 1,
  wicket: false,
  dismissal: null,
  dismissedPlayerId: null,
  freeHit: false,
  score: { runs: seq, wickets: 0, legalBalls: seq, overs: `0.${seq}` },
  overComplete: false,
  inningsComplete: false,
  matchComplete: false,
  createdAt: new Date().toISOString(),
});

class MemoryStore implements ReplayStore {
  data = new Map<string, BallEvent[]>([
    ["demo", []],
    ["other", []],
  ]);
  beforeBatch: (() => Promise<void>) | null = null;
  batchCalls = 0;
  async latest(matchId: string) {
    const balls = this.data.get(matchId);
    return balls ? (balls.at(-1)?.seq ?? 0) : null;
  }
  async batch(matchId: string, after: number, through: number, limit: number) {
    this.batchCalls++;
    if (this.beforeBatch) await this.beforeBatch();
    return (this.data.get(matchId) ?? [])
      .filter((ball) => ball.seq > after && ball.seq <= through)
      .slice(0, limit);
  }
  add(ball: BallEvent) {
    this.data.get(ball.matchId)!.push(ball);
  }
}

interface Harness {
  server: Server;
  realtime: RealtimeServer;
  store: MemoryStore;
  url: string;
  publish(ball: BallEvent): void;
  publishLeaderboard(notification: LeaderboardUpdatedEvent): void;
  publishChat(event: ChatEvent): void;
}
const running: Harness[] = [];
const clients: WebSocket[] = [];

async function harness(
  store = new MemoryStore(),
  overrides: Record<string, string> = {},
): Promise<Harness> {
  const config = parseConfig({
    NODE_ENV: "test",
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    CORS_ORIGIN: "http://localhost:5173",
    WS_REPLAY_BATCH_SIZE: "2",
    WS_HEARTBEAT_MS: "100",
    ...overrides,
  });
  let listener: ((ball: BallEvent) => void) | null = null;
  let lbListener: ((event: LeaderboardUpdatedEvent) => void) | null = null;
  let chatListener: ((event: ChatEvent) => void) | null = null;
  const server = createServer(createApp(config));
  const realtime = new RealtimeServer(
    server,
    config,
    store,
    (callback) => {
      listener = callback;
      return () => {
        listener = null;
      };
    },
    (callback) => {
      lbListener = callback;
      return () => {
        lbListener = null;
      };
    },
    (callback) => {
      chatListener = callback;
      return () => {
        chatListener = null;
      };
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const result: Harness = {
    server,
    realtime,
    store,
    url,
    publish(ball) {
      listener?.(ball);
    },
    publishLeaderboard(notification) {
      lbListener?.(notification);
    },
    publishChat(chatEvent) {
      chatListener?.(chatEvent);
    },
  };
  running.push(result);
  return result;
}

function client(url: string, origin?: string) {
  const socket = new WebSocket(url, origin ? { origin } : undefined);
  clients.push(socket);
  const messages: Array<Record<string, unknown>> = [];
  socket.on("message", (data) =>
    messages.push(JSON.parse(data.toString()) as Record<string, unknown>),
  );
  return { socket, messages };
}

async function until(condition: () => boolean, timeout = 3000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeout)
      throw new Error("Timed out waiting for WebSocket state");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function rejected(url: string, origin?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, origin ? { origin } : undefined);
    socket.on("unexpected-response", (_request, response) => {
      const status = response.statusCode ?? 0;
      response.resume();
      socket.terminate();
      resolve(status);
    });
    socket.on("error", reject);
  });
}

afterEach(async () => {
  for (const socket of clients.splice(0)) socket.terminate();
  for (const item of running.splice(0)) {
    await item.realtime.close();
    await new Promise<void>((resolve) => item.server.close(() => resolve()));
  }
});

describe("ordinary WebSocket match subscriptions", () => {
  it("accepts /ws without auth and sends the canonical ball after ready", async () => {
    const h = await harness();
    const c = client(`${h.url}/ws?matchId=demo`);
    await until(() => c.messages.some((message) => message.type === "ready"));
    const ball = event(1);
    h.store.add(ball);
    h.publish(ball);
    await until(() => c.messages.some((message) => message.type === "ball"));
    expect(c.messages.find((message) => message.type === "ball")).toEqual(ball);
    expect(h.realtime.metrics.byMatch.demo).toBe(1);
  });

  it("accepts the production page origin on the same host without a development CORS entry", async () => {
    const h = await harness();
    const c = client(`${h.url}/ws?matchId=demo`, h.url.replace("ws:", "http:"));
    await until(() => c.messages.some((message) => message.type === "ready"));
    expect(h.realtime.metrics.active).toBe(1);
  });

  it("rejects bad paths, missing/unknown matches, bad or future cursors and bad origins", async () => {
    const h = await harness();
    expect(await rejected(`${h.url}/bad?matchId=demo`)).toBe(404);
    expect(await rejected(`${h.url}/ws`)).toBe(400);
    expect(await rejected(`${h.url}/ws?matchId=absent`)).toBe(404);
    expect(await rejected(`${h.url}/ws?matchId=demo&since=-1`)).toBe(400);
    expect(await rejected(`${h.url}/ws?matchId=demo&since=1`)).toBe(409);
    expect(await rejected(`${h.url}/ws?matchId=demo&since=0&since=0`)).toBe(
      400,
    );
    expect(
      await rejected(`${h.url}/ws?matchId=demo`, "https://evil.test"),
    ).toBe(403);
    expect(h.realtime.metrics.invalid).toBe(7);
  });

  it("isolates matches and removes empty subscription groups", async () => {
    const h = await harness();
    const a = client(`${h.url}/ws?matchId=demo`);
    const b = client(`${h.url}/ws?matchId=other`);
    await until(() => h.realtime.metrics.active === 2);
    const ball = event(1);
    h.store.add(ball);
    h.publish(ball);
    await until(() => a.messages.some((message) => message.type === "ball"));
    expect(
      b.messages.filter((message) => message.type === "ball"),
    ).toHaveLength(0);
    a.socket.close();
    b.socket.close();
    await until(() => h.realtime.metrics.active === 0);
    expect(h.realtime.metrics.byMatch).toEqual({});
  });

  it("replays persisted history in bounded ordered batches across cycles and then live", async () => {
    const store = new MemoryStore();
    for (let seq = 1; seq <= 5; seq++)
      store.add(event(seq, "demo", seq < 4 ? 1 : 2));
    const h = await harness(store);
    const c = client(`${h.url}/ws?matchId=demo&since=1`);
    await until(() => c.messages.some((message) => message.type === "ready"));
    expect(
      c.messages
        .filter((message) => message.type === "ball")
        .map((message) => message.seq),
    ).toEqual([2, 3, 4, 5]);
    expect(store.batchCalls).toBeGreaterThanOrEqual(2);
    const sixth = event(6, "demo", 2);
    store.add(sixth);
    h.publish(sixth);
    await until(
      () =>
        c.messages.filter((message) => message.type === "ball").length === 5,
    );
    h.publish(event(5));
    expect(
      c.messages
        .filter((message) => message.type === "ball")
        .map((message) => message.seq),
    ).toEqual([2, 3, 4, 5, 6]);
  });

  it("buffers a delivery during replay and deduplicates delayed publication", async () => {
    const store = new MemoryStore();
    store.add(event(1));
    store.add(event(2));
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    store.beforeBatch = () => barrier;
    const h = await harness(store);
    const c = client(`${h.url}/ws?matchId=demo&since=0`);
    await until(() => store.batchCalls > 0);
    const third = event(3);
    store.add(third);
    h.publish(third);
    release();
    await until(() => c.messages.some((message) => message.type === "ready"));
    expect(
      c.messages
        .filter((message) => message.type === "ball")
        .map((message) => message.seq),
    ).toEqual([1, 2, 3]);
    h.publish(event(2));
    expect(
      c.messages.filter((message) => message.type === "ball"),
    ).toHaveLength(3);
  });

  it("closes an overfilled replay buffer so the client can reconnect", async () => {
    const store = new MemoryStore();
    store.add(event(1));
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    store.beforeBatch = () => barrier;
    const h = await harness(store, { WS_MAX_REPLAY_BUFFER_EVENTS: "1" });
    const c = client(`${h.url}/ws?matchId=demo`);
    let closeCode = 0;
    c.socket.on("close", (code) => {
      closeCode = code;
    });
    await until(() => store.batchCalls > 0);
    for (const seq of [2, 3]) {
      const next = event(seq);
      store.add(next);
      h.publish(next);
    }
    await until(() => closeCode !== 0);
    release();
    expect(closeCode).toBe(1013);
    expect(h.realtime.metrics.slowClients).toBe(1);
  });

  it("stops replay safely if a client disconnects during a database read", async () => {
    const store = new MemoryStore();
    store.add(event(1));
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    store.beforeBatch = () => barrier;
    const h = await harness(store);
    const c = client(`${h.url}/ws?matchId=demo`);
    await until(() => store.batchCalls > 0);
    c.socket.close();
    await until(() => h.realtime.metrics.active === 0);
    release();
    expect(h.realtime.metrics.byMatch).toEqual({});
  });

  it("recovers a missing sequence from PostgreSQL before a later publication", async () => {
    const h = await harness();
    const c = client(`${h.url}/ws?matchId=demo`);
    await until(() => c.messages.some((message) => message.type === "ready"));
    const first = event(1),
      second = event(2);
    h.store.add(first);
    h.store.add(second);
    h.publish(second);
    await until(
      () =>
        c.messages.filter((message) => message.type === "ball").length === 2,
    );
    expect(
      c.messages
        .filter((message) => message.type === "ball")
        .map((message) => message.seq),
    ).toEqual([1, 2]);
    h.publish(first);
    expect(h.realtime.metrics.gapRecoveries).toBe(1);
  });

  it("replays after a server restart using the last processed sequence", async () => {
    const store = new MemoryStore();
    store.add(event(1));
    const first = await harness(store);
    const c = client(`${first.url}/ws?matchId=demo&since=0`);
    await until(() => c.messages.some((message) => message.type === "ready"));
    c.socket.close();
    await until(() => first.realtime.metrics.active === 0);
    await first.realtime.close();
    await new Promise<void>((resolve) => first.server.close(() => resolve()));
    running.splice(running.indexOf(first), 1);
    store.add(event(2));
    store.add(event(3));
    const second = await harness(store);
    const resumed = client(`${second.url}/ws?matchId=demo&since=1`);
    await until(() =>
      resumed.messages.some((message) => message.type === "ready"),
    );
    expect(
      resumed.messages
        .filter((message) => message.type === "ball")
        .map((message) => message.seq),
    ).toEqual([2, 3]);
  });

  it("cleans up an unresponsive heartbeat client and closes on shutdown", async () => {
    const h = await harness();
    const socket = new WebSocket(`${h.url}/ws?matchId=demo`, {
      autoPong: false,
    });
    clients.push(socket);
    await until(() => h.realtime.metrics.active === 1);
    await until(() => h.realtime.metrics.active === 0, 1000);
    const c = client(`${h.url}/ws?matchId=demo`);
    await until(() => h.realtime.metrics.active === 1);
    await h.realtime.close();
    await until(() => h.realtime.metrics.active === 0);
    expect(h.realtime.metrics.disconnected).toBe(2);
    expect(c.socket.readyState).not.toBe(WebSocket.OPEN);
  });

  it("broadcasts leaderboard notifications only to live matching clients without advancing ball seq", async () => {
    const store = new MemoryStore();
    store.add(event(1));
    const h = await harness(store);
    const demoClient = client(`${h.url}/ws?matchId=demo&since=0`);
    const otherClient = client(`${h.url}/ws?matchId=other&since=0`);
    await until(
      () =>
        demoClient.messages.some((m) => m.type === "ready") &&
        otherClient.messages.some((m) => m.type === "ready"),
    );

    const notification: LeaderboardUpdatedEvent = {
      type: "leaderboard",
      matchId: "demo",
      cycle: 1,
      innings: 1,
      over: 0,
      settledCount: 2,
      voidedCount: 0,
      updatedAt: new Date().toISOString(),
    };
    h.publishLeaderboard(notification);
    await until(() =>
      demoClient.messages.some((m) => m.type === "leaderboard"),
    );
    expect(otherClient.messages.some((m) => m.type === "leaderboard")).toBe(
      false,
    );

    // Subsequent live ball must remain seq 2 in order right after seq 1.
    h.publish(event(2));
    await until(() =>
      demoClient.messages.some((m) => m.type === "ball" && m.seq === 2),
    );
    expect(
      demoClient.messages.filter((m) => m.type === "ball").map((m) => m.seq),
    ).toEqual([1, 2]);
  });

  it("broadcasts approved chat events only to matching live clients without advancing ball seq", async () => {
    const store = new MemoryStore();
    store.add(event(1));
    const h = await harness(store);
    const demoClient = client(`${h.url}/ws?matchId=demo&since=0`);
    const otherClient = client(`${h.url}/ws?matchId=other&since=0`);
    await until(
      () =>
        demoClient.messages.some((m) => m.type === "ready") &&
        otherClient.messages.some((m) => m.type === "ready"),
    );

    const chatEvent: ChatEvent = {
      type: "chat",
      matchId: "demo",
      message: {
        id: "chat-1",
        matchId: "demo",
        seq: 1,
        cycle: 1,
        userId: "u-1",
        name: "Cricket Fan",
        text: "What a six!",
        createdAt: new Date().toISOString(),
      },
    };
    h.publishChat(chatEvent);
    await until(() => demoClient.messages.some((m) => m.type === "chat"));
    expect(otherClient.messages.some((m) => m.type === "chat")).toBe(false);

    h.publish(event(2));
    await until(() =>
      demoClient.messages.some((m) => m.type === "ball" && m.seq === 2),
    );
    expect(
      demoClient.messages.filter((m) => m.type === "ball").map((m) => m.seq),
    ).toEqual([1, 2]);
  });
});
