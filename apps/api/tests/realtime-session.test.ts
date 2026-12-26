import type { BallEvent } from "@krikbuzz/shared";
import WebSocket from "ws";
import { describe, expect, it, vi } from "vitest";
import { createMetrics } from "../src/realtime/metrics.js";
import { ClientSession } from "../src/realtime/session.js";

describe("socket output backpressure", () => {
  it("closes one slow client without blocking the broadcaster", async () => {
    const close = vi.fn();
    const socket = {
      readyState: WebSocket.OPEN,
      bufferedAmount: 0,
      send: vi.fn((_payload: string, callback: (error?: Error) => void) =>
        callback(),
      ),
      close,
      terminate: vi.fn(),
    } as unknown as WebSocket;
    const metrics = createMetrics();
    const session = new ClientSession(
      socket,
      "demo",
      0,
      { latest: async () => 0, batch: async () => [] },
      { batchSize: 2, maxReplayBufferEvents: 2, maxSocketQueueBytes: 1024 },
      metrics,
    );
    await session.start();
    Object.defineProperty(socket, "bufferedAmount", { value: 1024 });
    const ball = { type: "ball", matchId: "demo", seq: 1 } as BallEvent;
    session.enqueue(ball, JSON.stringify(ball));
    await vi.waitFor(() =>
      expect(close).toHaveBeenCalledWith(1013, expect.any(String)),
    );
    expect(metrics.slowClients).toBe(1);
    expect(metrics.liveSent).toBe(0);
  });
});
