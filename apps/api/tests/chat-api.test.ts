import { randomUUID } from "node:crypto";
import { Role } from "@prisma/client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChatEvent } from "@krikbuzz/shared";
import { createApp } from "../src/app.js";
import {
  ModerationUnavailableError,
  type ModerationProvider,
} from "../src/ai/moderation.js";
import { RollingWindowRateLimiter } from "../src/chat/rateLimit.js";
import { persistApprovedChatMessage } from "../src/chat/service.js";
import { parseConfig } from "../src/config/env.js";
import { createDemoCycle, demoTeams } from "../src/cricket/demo.js";
import { subscribeToChatMessages } from "../src/cricket/events.js";
import { db } from "../src/lib/db.js";
import { hashPassword } from "../src/lib/password.js";
import { issueToken } from "../src/lib/token.js";

const secret = "test-only-chat-signing-secret-over-32-characters";

function makeTestApp(
  moderation: ModerationProvider,
  rateLimiter = new RollingWindowRateLimiter(),
) {
  return createApp(
    parseConfig({
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      JWT_SECRET: secret,
    }),
    { chat: { moderation, rateLimiter } },
  );
}

const deterministicModeration: ModerationProvider = {
  async moderate(text: string) {
    if (text.includes("__ABUSE__")) {
      return { allowed: false, reason: "harassment" };
    }
    if (text.includes("__OUTAGE__")) {
      throw new ModerationUnavailableError("Simulated provider outage.");
    }
    return { allowed: true, reason: "safe" };
  },
};

const matchIds: string[] = [];
const userIds: string[] = [];

async function makeMatch(): Promise<string> {
  const id = `c-${randomUUID().slice(0, 28)}`;
  matchIds.push(id);
  await db.$transaction(async (tx) => {
    await tx.match.create({
      data: {
        id,
        homeTeamId: demoTeams[0].id,
        awayTeamId: demoTeams[1].id,
        venue: "Chat Oval",
        format: "T20",
      },
    });
    await createDemoCycle(tx, id, 1, demoTeams[0].id, demoTeams[1].id);
  });
  return id;
}

async function makeUser(role: Role, name: string) {
  const passwordHash = await hashPassword("test-only-chat-passphrase");
  const user = await db.user.create({
    data: {
      email: `chat-${randomUUID()}@example.test`,
      name,
      role,
      passwordHash,
    },
  });
  userIds.push(user.id);
  return { user, token: await issueToken(user.id, secret) };
}

async function removeMatch(id: string) {
  const cycles = await db.matchCycle.findMany({
    where: { matchId: id },
    select: { id: true },
  });
  const cycleIds = cycles.map((c) => c.id);
  const innings = await db.innings.findMany({
    where: { cycleId: { in: cycleIds } },
    select: { id: true },
  });
  const inningsIds = innings.map((i) => i.id);
  await db.chatMessage.deleteMany({ where: { matchId: id } });
  await db.prediction.deleteMany({ where: { matchId: id } });
  await db.ball.deleteMany({ where: { matchId: id } });
  await db.batterInningsStats.deleteMany({
    where: { inningsId: { in: inningsIds } },
  });
  await db.bowlerInningsStats.deleteMany({
    where: { inningsId: { in: inningsIds } },
  });
  await db.innings.deleteMany({ where: { id: { in: inningsIds } } });
  await db.matchCycle.deleteMany({ where: { id: { in: cycleIds } } });
  await db.match.deleteMany({ where: { id } });
}

let fanA: Awaited<ReturnType<typeof makeUser>>;
let fanB: Awaited<ReturnType<typeof makeUser>>;
let admin: Awaited<ReturnType<typeof makeUser>>;

beforeAll(async () => {
  if (
    !process.env.TEST_DATABASE_URL ||
    process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL
  )
    throw new Error("Chat tests require the dedicated test database.");
  for (const team of demoTeams) {
    await db.team.upsert({
      where: { id: team.id },
      create: {
        id: team.id,
        name: team.name,
        shortName: team.shortName,
        brandColor: team.brandColor,
      },
      update: {},
    });
    for (const [index, player] of team.players.entries()) {
      await db.player.upsert({
        where: { id: player.id },
        create: { ...player, teamId: team.id, battingOrder: index + 1 },
        update: {},
      });
    }
  }
  fanA = await makeUser(Role.FAN, "Chat Fan A");
  fanB = await makeUser(Role.FAN, "Chat Fan B");
  admin = await makeUser(Role.ADMIN, "Chat Admin");
}, 30_000);

afterAll(async () => {
  for (const id of matchIds) await removeMatch(id);
  await db.user.deleteMany({ where: { id: { in: userIds } } });
  await db.$disconnect();
}, 30_000);

describe("fan chat API, moderation, rate limit and history", () => {
  it("enforces auth, input validation, unicode support and match existence", async () => {
    const app = makeTestApp(deterministicModeration);
    const matchId = await makeMatch();

    expect(
      (
        await request(app)
          .post(`/api/matches/${matchId}/chat`)
          .send({ text: "Hi" })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post(`/api/matches/${matchId}/chat`)
          .set("Authorization", "Bearer invalid.jwt.token")
          .send({ text: "Hi" })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post("/api/matches/unknown-match/chat")
          .set("Authorization", `Bearer ${fanA.token}`)
          .send({ text: "Hi" })
      ).status,
    ).toBe(404);

    for (const badBody of [
      { text: "" },
      { text: "   " },
      { text: "a".repeat(501) },
      { text: "Hi", userId: fanB.user.id },
      { text: "Hi", name: "Spoofed" },
    ]) {
      expect(
        (
          await request(app)
            .post(`/api/matches/${matchId}/chat`)
            .set("Authorization", `Bearer ${fanA.token}`)
            .send(badBody)
        ).status,
      ).toBe(400);
    }

    const unicode = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ text: "What a six! शानदार शॉट 🏏🔥" });
    expect(unicode.status).toBe(201);
    expect(unicode.body.message).toMatchObject({
      matchId,
      seq: 1,
      userId: fanA.user.id,
      name: "Chat Fan A",
      text: "What a six! शानदार शॉट 🏏🔥",
    });

    const asAdmin = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ text: "Great bowling change!" });
    expect(asAdmin.status).toBe(201);
    expect(asAdmin.body.message.seq).toBe(2);
  });

  it("rejects abusive messages with 422 and fails closed with 503 without persisting or broadcasting", async () => {
    const app = makeTestApp(deterministicModeration);
    const matchId = await makeMatch();
    const events: ChatEvent[] = [];
    const unsub = subscribeToChatMessages((event) => {
      if (event.matchId === matchId) events.push(event);
    });

    try {
      const abusive = await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set("Authorization", `Bearer ${fanA.token}`)
        .send({ text: "__ABUSE__ message" });
      expect(abusive.status).toBe(422);
      expect(abusive.body.error.code).toBe("MESSAGE_REJECTED");

      const outage = await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set("Authorization", `Bearer ${fanA.token}`)
        .send({ text: "__OUTAGE__ message" });
      expect(outage.status).toBe(503);
      expect(outage.body.error.code).toBe("MODERATION_UNAVAILABLE");

      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(await db.chatMessage.count({ where: { matchId } })).toBe(0);
      expect(events).toHaveLength(0);

      // Approved message persists and broadcasts ONLY after commit.
      await expect(
        persistApprovedChatMessage({
          matchId,
          userId: fanA.user.id,
          text: "Should roll back",
          moderationReason: "safe",
          beforeCommit: () => {
            throw new Error("Simulated rollback");
          },
        }),
      ).rejects.toThrow("Simulated rollback");
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(await db.chatMessage.count({ where: { matchId } })).toBe(0);
      expect(events).toHaveLength(0);

      const ok = await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set("Authorization", `Bearer ${fanA.token}`)
        .send({ text: "Clean boundary!" });
      expect(ok.status).toBe(201);
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(events).toHaveLength(1);
      expect(events[0]?.message.text).toBe("Clean boundary!");
    } finally {
      unsub();
    }
  });

  it("enforces exactly 5 attempts per 10s concurrently (including rejected attempts) with 429 and Retry-After", async () => {
    const app = makeTestApp(deterministicModeration);
    const matchId = await makeMatch();

    // First attempt is rejected by moderation (422) and must still count toward the 5/10s limit.
    const rejected = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${fanA.token}`)
      .send({ text: "__ABUSE__ blocked" });
    expect(rejected.status).toBe(422);

    // Next 6 concurrent safe attempts -> exactly 4 pass (201) and 2 are rate limited (429).
    const burst = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        request(app)
          .post(`/api/matches/${matchId}/chat`)
          .set("Authorization", `Bearer ${fanA.token}`)
          .send({ text: `Msg ${index}` }),
      ),
    );
    expect(burst.filter((r) => r.status === 429)).toHaveLength(2);
    expect(burst.filter((r) => r.status === 201)).toHaveLength(4);
    expect(
      burst.find((r) => r.status === 429)?.headers["retry-after"],
    ).toBeDefined();

    // Independent user can still post immediately.
    const other = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${fanB.token}`)
      .send({ text: "Fan B message" });
    expect(other.status).toBe(201);
  });

  it("serves bounded chronological public history with before/since cursors, match isolation and privacy", async () => {
    const app = makeTestApp(deterministicModeration);
    const matchA = await makeMatch();
    const matchB = await makeMatch();

    for (let i = 1; i <= 4; i++) {
      await persistApprovedChatMessage({
        matchId: matchA,
        userId: fanA.user.id,
        text: `Match A #${i}`,
        moderationReason: "safe",
      });
    }
    await persistApprovedChatMessage({
      matchId: matchB,
      userId: fanB.user.id,
      text: "Match B only",
      moderationReason: "safe",
    });

    const latest = await request(app).get(
      `/api/matches/${matchA}/chat?limit=2`,
    );
    expect(latest.status).toBe(200);
    expect(latest.body.hasMore).toBe(true);
    expect(latest.body.messages.map((m: { text: string }) => m.text)).toEqual([
      "Match A #3",
      "Match A #4",
    ]);
    expect(latest.body.nextBefore).toBe(3);
    expect(JSON.stringify(latest.body)).not.toContain("@example.test");
    expect(JSON.stringify(latest.body)).not.toContain("passwordHash");

    const older = await request(app).get(
      `/api/matches/${matchA}/chat?limit=2&before=${latest.body.nextBefore}`,
    );
    expect(older.body.hasMore).toBe(false);
    expect(older.body.messages.map((m: { text: string }) => m.text)).toEqual([
      "Match A #1",
      "Match A #2",
    ]);

    const missed = await request(app).get(
      `/api/matches/${matchA}/chat?since=2`,
    );
    expect(missed.body.messages.map((m: { seq: number }) => m.seq)).toEqual([
      3, 4,
    ]);

    const bad = await request(app).get(
      `/api/matches/${matchA}/chat?before=3&since=1`,
    );
    expect(bad.status).toBe(400);
  });

  it("enforces provider-wide moderation RPM guard across different users before calling AI", async () => {
    let calls = 0;
    const countingModeration: ModerationProvider = {
      async moderate() {
        calls++;
        return { allowed: true, reason: "safe" };
      },
    };
    const app = createApp(
      parseConfig({
        NODE_ENV: "test",
        DATABASE_URL: process.env.TEST_DATABASE_URL,
        JWT_SECRET: secret,
        AI_MODERATION_RPM: "2",
      }),
      { chat: { moderation: countingModeration } },
    );
    const matchId = await makeMatch();

    expect(
      (
        await request(app)
          .post(`/api/matches/${matchId}/chat`)
          .set("Authorization", `Bearer ${fanA.token}`)
          .send({ text: "First fan message" })
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post(`/api/matches/${matchId}/chat`)
          .set("Authorization", `Bearer ${fanB.token}`)
          .send({ text: "Second fan message" })
      ).status,
    ).toBe(201);

    const blocked = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ text: "Third fan message" });
    expect(blocked.status).toBe(503);
    expect(blocked.body.error.code).toBe("MODERATION_UNAVAILABLE");
    expect(blocked.headers["retry-after"]).toBeDefined();
    expect(calls).toBe(2);
  });
});
