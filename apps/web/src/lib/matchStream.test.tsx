// @vitest-environment jsdom
import type { BallEvent } from "@krikbuzz/shared";
import { renderHook } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMatchStream } from "../hooks/useMatchStream";
import {
  MatchStream,
  matchStreamUrl,
  parseStreamMessage,
  reconnectDelay,
  type StreamState,
} from "./matchStream";

const ball = (seq: number, matchId = "demo"): BallEvent => ({
  type: "ball",
  matchId,
  cycle: 1,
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

class FakeSocket {
  static sockets: FakeSocket[] = [];
  readonly url: string;
  onopen: (() => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(url: string) {
    this.url = url;
    FakeSocket.sockets.push(this);
  }
  open() {
    this.onopen?.();
  }
  receive(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
  close(code = 1000) {
    this.closed = true;
    this.onclose?.({ code });
  }
}

beforeEach(() => {
  FakeSocket.sockets = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ match: { latestSeq: 100 } }),
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("browser match transport", () => {
  it("constructs same-origin ws/wss URLs and validates messages", () => {
    expect(matchStreamUrl("demo", 12, "http://localhost:5173/match/demo")).toBe(
      "ws://localhost:5173/ws?matchId=demo&since=12",
    );
    expect(matchStreamUrl("demo", 12, "https://example.test/")).toBe(
      "wss://example.test/ws?matchId=demo&since=12",
    );
    const first = ball(1);
    expect(parseStreamMessage(JSON.stringify(first))).toEqual(first);
    expect(parseStreamMessage("{broken")).toBeNull();
    expect(
      parseStreamMessage(JSON.stringify({ type: "ball", seq: 1 })),
    ).toBeNull();
    expect(parseStreamMessage(JSON.stringify({ type: "ping" }))).toBeNull();
    expect(reconnectDelay(0, () => 0.5)).toBe(500);
    expect(reconnectDelay(10, () => 0.5)).toBe(10_000);
  });

  it("deduplicates, detects a gap and reconnects from the last applied sequence", async () => {
    vi.useFakeTimers();
    const states: StreamState[] = [];
    const stream = new MatchStream("demo", 4, (state) => states.push(state));
    stream.start();
    const first = FakeSocket.sockets[0]!;
    expect(first.url).toContain("since=4");
    first.open();
    first.receive({ type: "ready", matchId: "demo", seq: 4 });
    expect(stream.snapshot.status).toBe("connected");
    first.receive(ball(5));
    first.receive(ball(5));
    expect(stream.snapshot.latestSeq).toBe(5);
    first.receive(ball(7));
    expect(first.closed).toBe(true);
    await vi.waitFor(() => expect(stream.snapshot.status).toBe("reconnecting"));
    await vi.advanceTimersByTimeAsync(600);
    expect(FakeSocket.sockets[1]!.url).toContain("since=5");
    expect(states.some((state) => state.error?.includes("Sequence gap"))).toBe(
      true,
    );
    stream.stop();
  });

  it("does not advance its reconnect cursor when a consumer fails to apply a ball", () => {
    const stream = new MatchStream(
      "demo",
      0,
      () => {},
      () => {
        throw new Error("reducer failed");
      },
    );
    stream.start();
    const socket = FakeSocket.sockets[0]!;
    socket.open();
    socket.receive(ball(1));
    expect(stream.snapshot.latestSeq).toBe(0);
    expect(socket.closed).toBe(true);
    stream.stop();
  });

  it("stops retrying after a permanent unknown-match response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 404 }),
    );
    const stream = new MatchStream("absent", 0, () => {});
    stream.start();
    FakeSocket.sockets[0]!.close(1006);
    await vi.waitFor(() => expect(stream.snapshot.status).toBe("error"));
    expect(stream.snapshot.error).toContain("invalid");
    stream.stop();
  });

  it("cleans up on match changes and unmount, including StrictMode", () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <StrictMode>{children}</StrictMode>
    );
    const { rerender, unmount } = renderHook(
      ({ id }) => useMatchStream(id, 0),
      { initialProps: { id: "demo" }, wrapper },
    );
    expect(FakeSocket.sockets.length).toBeGreaterThanOrEqual(1);
    for (const previous of FakeSocket.sockets.slice(0, -1))
      expect(previous.closed).toBe(true);
    const active = FakeSocket.sockets.at(-1)!;
    rerender({ id: "other" });
    expect(active.closed).toBe(true);
    expect(FakeSocket.sockets.at(-1)!.url).toContain("matchId=other");
    unmount();
    expect(FakeSocket.sockets.at(-1)!.closed).toBe(true);
  });
});
