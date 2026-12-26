// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { firstBall, match } from "../test/matchFixture";
import { getBalls, getMatch, getMatches } from "./matchApi";

afterEach(() => vi.unstubAllGlobals());

describe("match API", () => {
  it("parses the directory and detail using same-origin paths", async () => {
    const fetcher = vi
      .fn()
      .mockImplementation((path: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              path === "/api/matches" ? { matches: [match] } : { match },
            ),
            { status: 200 },
          ),
        ),
      );
    vi.stubGlobal("fetch", fetcher);
    expect((await getMatches())[0]?.id).toBe("demo");
    expect((await getMatch("demo")).inningsDetails).toHaveLength(1);
    expect(fetcher.mock.calls[1]?.[0]).toBe("/api/matches/demo");
  });

  it("rejects malformed or mismatched responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ matches: [{ id: "demo" }] }), {
          status: 200,
        }),
      ),
    );
    await expect(getMatches()).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ match: { ...match, id: "different" } }),
            { status: 200 },
          ),
        ),
    );
    await expect(getMatch("demo")).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });

  it("requests only balls after a cursor and rejects invalid cursors", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ balls: [firstBall] }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetcher);
    expect((await getBalls("demo", 0))[0]?.seq).toBe(1);
    expect(fetcher.mock.calls[0]?.[0]).toBe("/api/matches/demo/balls?since=0");
    await expect(getBalls("demo", -1)).rejects.toMatchObject({
      code: "INVALID_CURSOR",
    });
  });

  it("distinguishes caller cancellation from a network error", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn().mockImplementation(
      (_url: string, options: RequestInit) =>
        new Promise((_resolve, reject) => {
          options.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    vi.stubGlobal("fetch", fetcher);
    const request = getMatches(controller.signal);
    controller.abort();
    await expect(request).rejects.toMatchObject({ code: "ABORTED" });
  });
});
