import { describe, expect, it, vi } from "vitest";
import { GeminiClient } from "../src/ai/gemini.js";
import {
  GeminiModerationProvider,
  ModerationUnavailableError,
} from "../src/ai/moderation.js";
import { RollingWindowRateLimiter } from "../src/chat/rateLimit.js";

function geminiJson(text: string, status = 200) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] } }],
    }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

describe("Gemini free-tier moderation provider", () => {
  it("parses safe and abusive moderation verdicts and sends only delimited message data", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(geminiJson('{"allowed":true,"reason":"safe"}'))
      .mockResolvedValueOnce(
        geminiJson('{"allowed":false,"reason":"harassment"}'),
      );
    const provider = new GeminiModerationProvider(
      new GeminiClient({
        apiKey: "test-key-never-real",
        model: "gemini-3.5-flash-lite",
        timeoutMs: 2000,
        fetchImpl: fetchMock,
      }),
    );

    expect(await provider.moderate("What a fantastic six!")).toEqual({
      allowed: true,
      reason: "safe",
    });
    expect(await provider.moderate("You are terrible, get out")).toEqual({
      allowed: false,
      reason: "harassment",
    });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain("gemini-3.5-flash-lite:generateContent");
    expect(String(url)).not.toContain("test-key-never-real");
    expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe(
      "test-key-never-real",
    );
    const sentBody = JSON.parse(String(init?.body));
    expect(sentBody.contents[0].parts[0].text).toBe(
      JSON.stringify({ message: "What a fantastic six!" }),
    );
  });

  it("fails closed on missing key, 429 quota, timeout, 500, and invalid JSON", async () => {
    const cases: Array<() => GeminiClient> = [
      () =>
        new GeminiClient({
          apiKey: undefined,
          model: "gemini-3.5-flash-lite",
          timeoutMs: 1000,
        }),
      () =>
        new GeminiClient({
          apiKey: "k",
          model: "gemini-3.5-flash-lite",
          timeoutMs: 1000,
          fetchImpl: vi
            .fn<typeof fetch>()
            .mockResolvedValue(new Response("quota", { status: 429 })),
        }),
      () =>
        new GeminiClient({
          apiKey: "k",
          model: "gemini-3.5-flash-lite",
          timeoutMs: 1000,
          fetchImpl: vi
            .fn<typeof fetch>()
            .mockRejectedValue(new DOMException("aborted", "AbortError")),
        }),
      () =>
        new GeminiClient({
          apiKey: "k",
          model: "gemini-3.5-flash-lite",
          timeoutMs: 1000,
          fetchImpl: vi
            .fn<typeof fetch>()
            .mockResolvedValue(new Response("err", { status: 500 })),
        }),
      () =>
        new GeminiClient({
          apiKey: "k",
          model: "gemini-3.5-flash-lite",
          timeoutMs: 1000,
          fetchImpl: vi
            .fn<typeof fetch>()
            .mockResolvedValue(geminiJson('{"allowed":true,"reason":"abuse"}')),
        }),
      () =>
        new GeminiClient({
          apiKey: "k",
          model: "gemini-3.5-flash-lite",
          timeoutMs: 1000,
          fetchImpl: vi
            .fn<typeof fetch>()
            .mockResolvedValue(geminiJson("not json")),
        }),
    ];

    for (const makeClient of cases) {
      const provider = new GeminiModerationProvider(makeClient());
      await expect(provider.moderate("hello")).rejects.toThrow(
        ModerationUnavailableError,
      );
    }
  });
});

describe("rolling-window chat rate limiter", () => {
  it("allows 5 attempts per 10 seconds, blocks the 6th, expires cleanly, and isolates users", () => {
    let now = 1_000_000;
    const limiter = new RollingWindowRateLimiter({
      limit: 5,
      windowMs: 10_000,
      maxEntries: 2,
      now: () => now,
    });

    for (let i = 0; i < 5; i++) {
      const decision = limiter.consume("user-a");
      expect(decision.allowed).toBe(true);
      now += 1000;
    }

    const sixth = limiter.consume("user-a");
    expect(sixth.allowed).toBe(false);
    expect(sixth.retryAfterSeconds).toBe(5);

    // Independent user limit is unaffected.
    expect(limiter.consume("user-b").allowed).toBe(true);

    // Oldest attempt expires at t = 1_010_000.
    now = 1_010_000;
    expect(limiter.consume("user-a").allowed).toBe(true);

    // Bounded memory eviction keeps new users working without unbounded growth.
    expect(limiter.consume("user-c").allowed).toBe(true);
  });
});
