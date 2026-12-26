// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { match, firstBall } from "../test/matchFixture";
import {
  applyBall,
  isTransitioning,
  reconcileSnapshot,
  useLiveMatch,
} from "./useLiveMatch";

class FakeSocket {
  static sockets: FakeSocket[] = [];
  readonly url: string;
  onopen: (() => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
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
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("live match state", () => {
  it("applies a ball immediately and rejects duplicates or another match", () => {
    const next = applyBall(match, firstBall);
    expect(next).toMatchObject({
      latestSeq: 1,
      score: { runs: 4, legalBalls: 1 },
      currentRunRate: 24,
    });
    expect(next.inningsScores[0]?.score.runs).toBe(4);
    expect(next.recentBalls).toHaveLength(1);
    expect(() => applyBall(next, firstBall)).toThrow(
      "Unexpected delivery sequence",
    );
    expect(() =>
      applyBall(match, { ...firstBall, matchId: "other" }),
    ).toThrow();
  });

  it("keeps legal-ball rates correct for wides and flags a new cycle until reconciliation", () => {
    const first = applyBall(match, firstBall);
    const wide = {
      ...firstBall,
      seq: 2,
      ball: 2,
      legal: false,
      batterRuns: 0,
      extras: 1,
      extraType: "wide" as const,
      runs: 1,
      score: { runs: 5, wickets: 0, legalBalls: 1, overs: "0.1" },
    };
    const second = applyBall(first, wide);
    expect(second.currentRunRate).toBe(30);
    expect(second.score.overs).toBe("0.1");
    const newCycle = applyBall(second, {
      ...firstBall,
      cycle: 2,
      seq: 3,
      score: { runs: 4, wickets: 0, legalBalls: 1, overs: "0.1" },
    });
    expect(isTransitioning(newCycle)).toBe(true);
    expect(newCycle.latestSeq).toBe(3);
  });

  it("rebases events received during a detail request without losing the applied cursor", () => {
    const one = applyBall(match, firstBall);
    const two = applyBall(one, {
      ...firstBall,
      seq: 2,
      ball: 2,
      score: { runs: 8, wickets: 0, legalBalls: 2, overs: "0.2" },
    });
    const rebased = reconcileSnapshot(one, two);
    expect(rebased?.latestSeq).toBe(2);
    expect(rebased?.score.runs).toBe(8);
    expect(rebased?.recentBalls.map((ball) => ball.seq)).toEqual([1, 2]);
    expect(reconcileSnapshot({ ...match, latestSeq: 3 }, two)).toBeNull();
  });

  it("starts from the REST cursor, updates on a ball, reconciles player figures and closes on unmount", async () => {
    let current = match;
    const fetcher = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ match: current }), { status: 200 }),
        ),
      );
    vi.stubGlobal("fetch", fetcher);
    const view = renderHook(() => useLiveMatch("demo"));
    await waitFor(() => expect(view.result.current.match?.latestSeq).toBe(0));
    expect(FakeSocket.sockets).toHaveLength(1);
    expect(FakeSocket.sockets[0]!.url).toContain("since=0");
    current = {
      ...applyBall(match, firstBall),
      inningsDetails: [
        {
          ...match.inningsDetails[0]!,
          score: firstBall.score,
          batting: [
            {
              ...match.inningsDetails[0]!.batting[0]!,
              runs: 4,
              balls: 1,
              fours: 1,
              strikeRate: 400,
            },
          ],
        },
      ],
    };
    act(() => {
      FakeSocket.sockets[0]!.open();
      FakeSocket.sockets[0]!.receive({
        type: "ready",
        matchId: "demo",
        seq: 0,
      });
      FakeSocket.sockets[0]!.receive(firstBall);
    });
    expect(view.result.current.match?.score.runs).toBe(4);
    expect(view.result.current.scorecardSyncing).toBe(true);
    await waitFor(() =>
      expect(
        view.result.current.match?.inningsDetails[0]?.batting[0]?.runs,
      ).toBe(4),
    );
    expect(view.result.current.scorecardSyncing).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(2);
    view.unmount();
    expect(FakeSocket.sockets[0]!.closed).toBe(true);
  });

  it("surfaces a failed snapshot and retries", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: "NOT_FOUND", message: "Match not found" },
          }),
          { status: 404 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ match }), { status: 200 }),
      );
    vi.stubGlobal("fetch", fetcher);
    const view = renderHook(() => useLiveMatch("demo"));
    await waitFor(() =>
      expect(view.result.current.error).toBe("Match not found"),
    );
    act(() => view.result.current.retry());
    await waitFor(() => expect(view.result.current.match?.id).toBe("demo"));
    view.unmount();
  });

  it("keeps the last score offline and replays from its applied cursor", async () => {
    let current = match;
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve(
            new Response(JSON.stringify({ match: current }), { status: 200 }),
          ),
        ),
    );
    const view = renderHook(() => useLiveMatch("demo"));
    await waitFor(() => expect(FakeSocket.sockets).toHaveLength(1));
    const secondBall = {
      ...firstBall,
      seq: 2,
      ball: 2,
      batterRuns: 1,
      runs: 1,
      score: { runs: 5, wickets: 0, legalBalls: 2, overs: "0.2" },
    };
    current = applyBall(match, firstBall);
    act(() => {
      FakeSocket.sockets[0]!.open();
      FakeSocket.sockets[0]!.receive({
        type: "ready",
        matchId: "demo",
        seq: 0,
      });
      FakeSocket.sockets[0]!.receive(firstBall);
    });
    await waitFor(() =>
      expect(view.result.current.scorecardSyncing).toBe(false),
    );
    act(() => window.dispatchEvent(new Event("offline")));
    expect(view.result.current.connection).toBe("disconnected");
    expect(view.result.current.match?.score.runs).toBe(4);
    act(() => window.dispatchEvent(new Event("online")));
    expect(FakeSocket.sockets[1]?.url).toContain("since=1");
    current = applyBall(current, secondBall);
    act(() => {
      FakeSocket.sockets[1]!.open();
      FakeSocket.sockets[1]!.receive(secondBall);
      FakeSocket.sockets[1]!.receive({
        type: "ready",
        matchId: "demo",
        seq: 2,
      });
    });
    await waitFor(() => expect(view.result.current.match?.score.runs).toBe(5));
    expect(
      view.result.current.match?.recentBalls.map((ball) => ball.seq),
    ).toEqual([1, 2]);
    view.unmount();
    expect(FakeSocket.sockets[1]!.closed).toBe(true);
  });

  it("replaces an old cycle only after the new authoritative snapshot arrives", async () => {
    let current = match;
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve(
            new Response(JSON.stringify({ match: current }), { status: 200 }),
          ),
        ),
    );
    const view = renderHook(() => useLiveMatch("demo"));
    await waitFor(() => expect(FakeSocket.sockets).toHaveLength(1));
    const cycleBall = {
      ...firstBall,
      cycle: 2,
      innings: 1,
      score: { runs: 4, wickets: 0, legalBalls: 1, overs: "0.1" },
    };
    current = {
      ...match,
      cycle: 2,
      latestSeq: 1,
      score: cycleBall.score,
      inningsScores: [
        { number: 1, battingTeamId: "away", score: cycleBall.score },
      ],
      battingTeamId: "away",
      recentBalls: [cycleBall],
      inningsDetails: [
        {
          ...match.inningsDetails[0]!,
          battingTeamId: "away",
          bowlingTeamId: "home",
          score: cycleBall.score,
        },
      ],
    };
    act(() => {
      FakeSocket.sockets[0]!.open();
      FakeSocket.sockets[0]!.receive(cycleBall);
    });
    expect(view.result.current.transitioning).toBe(true);
    await waitFor(() => expect(view.result.current.match?.cycle).toBe(2));
    expect(view.result.current.transitioning).toBe(false);
    expect(view.result.current.match?.inningsScores[0]?.battingTeamId).toBe(
      "away",
    );
    view.unmount();
  });
});
