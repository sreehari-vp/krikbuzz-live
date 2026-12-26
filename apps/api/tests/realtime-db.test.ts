import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config/env.js";
import {
  createDemoCycle,
  demoTeams,
  ensureDemoMatch,
} from "../src/cricket/demo.js";
import { simulateOne } from "../src/cricket/service.js";
import { db } from "../src/lib/db.js";
import { RealtimeServer } from "../src/realtime/server.js";

const id = `ws-${randomUUID().slice(0, 28)}`;
const config = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: process.env.TEST_DATABASE_URL,
});

beforeAll(async () => {
  if (
    !process.env.TEST_DATABASE_URL ||
    process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL
  )
    throw new Error(
      "Realtime integration requires the dedicated test database",
    );
  await ensureDemoMatch();
  await db.$transaction(async (tx) => {
    await tx.match.create({
      data: {
        id,
        homeTeamId: demoTeams[0].id,
        awayTeamId: demoTeams[1].id,
        venue: "Test Ground",
        format: "T20",
      },
    });
    await createDemoCycle(tx, id, 1, demoTeams[0].id, demoTeams[1].id);
  });
});

afterAll(async () => {
  const cycles = await db.matchCycle.findMany({
    where: { matchId: id },
    select: { id: true },
  });
  const cycleIds = cycles.map((cycle) => cycle.id);
  const innings = await db.innings.findMany({
    where: { cycleId: { in: cycleIds } },
    select: { id: true },
  });
  const inningsIds = innings.map((entry) => entry.id);
  await db.ball.deleteMany({ where: { matchId: id } });
  await db.batterInningsStats.deleteMany({
    where: { inningsId: { in: inningsIds } },
  });
  await db.bowlerInningsStats.deleteMany({
    where: { inningsId: { in: inningsIds } },
  });
  await db.innings.deleteMany({ where: { id: { in: inningsIds } } });
  await db.matchCycle.deleteMany({ where: { id: { in: cycleIds } } });
  await db.match.delete({ where: { id } });
  await db.$disconnect();
});

describe("PostgreSQL committed event integration", () => {
  it("broadcasts the committed canonical event and nothing for a rolled-back transaction", async () => {
    const server = createServer(createApp(config));
    const realtime = new RealtimeServer(server, config);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const port = (server.address() as AddressInfo).port;
    const socket = new WebSocket(
      `ws://127.0.0.1:${port}/ws?matchId=${id}&since=0`,
    );
    const messages: Array<Record<string, unknown>> = [];
    socket.on("message", (data) =>
      messages.push(JSON.parse(data.toString()) as Record<string, unknown>),
    );
    const until = async (predicate: () => boolean) => {
      const started = Date.now();
      while (!predicate()) {
        if (Date.now() - started > 3000)
          throw new Error("Timed out waiting for a WebSocket event");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    try {
      await until(() => messages.some((message) => message.type === "ready"));
      const committed = await simulateOne(id, {
        outcome: { batterRuns: 1, extraType: null, dismissal: null },
      });
      await until(() => messages.some((message) => message.type === "ball"));
      expect(messages.find((message) => message.type === "ball")).toEqual(
        committed,
      );
      await expect(
        simulateOne(id, {
          outcome: { batterRuns: 4, extraType: null, dismissal: null },
          beforeCommit: () => {
            throw new Error("forced rollback");
          },
        }),
      ).rejects.toThrow("forced rollback");
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(
        messages.filter((message) => message.type === "ball"),
      ).toHaveLength(1);
      expect(
        (await db.match.findUniqueOrThrow({ where: { id } })).latestSeq,
      ).toBe(1);
    } finally {
      socket.terminate();
      await realtime.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
