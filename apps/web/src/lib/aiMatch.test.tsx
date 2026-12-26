// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  BallCommentaryRecord,
  CommentaryEvent,
  InningsSummaryEvent,
} from "@krikbuzz/shared";
import { AskMatchPanel } from "../components/cricket/AskMatchPanel";
import { mergeCommentaryEntries } from "./aiMatchApi";
import { InningsSummaryCard } from "../components/cricket/InningsSummaryCard";
import { AuthContext } from "../features/auth/authState";
import { MatchStream, parseStreamMessage } from "../lib/matchStream";
import { match } from "../test/matchFixture";

class FakeSocket {
  static instances: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }
  close() {}
}

afterEach(() => {
  cleanup();
  FakeSocket.instances = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderWithAuth(node: React.ReactElement) {
  return render(
    <AuthContext.Provider
      value={{
        user: null,
        checking: false,
        login: vi.fn(),
        signup: vi.fn(),
        logout: vi.fn(),
        request: vi.fn(),
      }}
    >
      <MemoryRouter>{node}</MemoryRouter>
    </AuthContext.Provider>,
  );
}

describe("Phase 8 AI Match Intelligence UI and stream", () => {
  it("parses commentary and summary WS events without advancing ball seq", () => {
    const commentary: CommentaryEvent = {
      type: "commentary",
      matchId: "demo",
      ballSeq: 9,
      commentary: {
        id: "c-9",
        matchId: "demo",
        cycle: 1,
        innings: 1,
        ballSeq: 9,
        over: 1,
        ball: 3,
        runs: 4,
        wicket: false,
        extraType: null,
        text: "Four runs off Harsh Pillai!",
        source: "ai",
        model: "gemini-3.5-flash-lite",
        generatedAt: "2026-12-26T00:00:00.000Z",
      },
    };
    const summary: InningsSummaryEvent = {
      type: "summary",
      matchId: "demo",
      summary: {
        id: "s-1",
        matchId: "demo",
        cycle: 1,
        innings: 1,
        battingTeamName: "Mumbai Mariners",
        score: { runs: 150, wickets: 6, legalBalls: 120, overs: "20.0" },
        status: "ready",
        source: "ai",
        overview: "Solid total.",
        highlights: ["H1", "H2", "H3"],
        limitation: null,
        model: "gemini-3.5-flash-lite",
        generatedAt: "2026-12-26T00:00:00.000Z",
      },
    };
    expect(parseStreamMessage(JSON.stringify(commentary))).toEqual(commentary);
    expect(parseStreamMessage(JSON.stringify(summary))).toEqual(summary);

    vi.stubGlobal("WebSocket", FakeSocket);
    const onCommentary = vi.fn();
    const onSummary = vi.fn();
    const stream = new MatchStream(
      "demo",
      15,
      vi.fn(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      onCommentary,
      onSummary,
    );
    stream.start();
    const socket = FakeSocket.instances[0]!;
    socket.onopen?.();
    socket.onmessage?.({
      data: JSON.stringify({ type: "ready", matchId: "demo", seq: 15 }),
    });
    socket.onmessage?.({ data: JSON.stringify(commentary) });
    socket.onmessage?.({ data: JSON.stringify(summary) });

    expect(onCommentary).toHaveBeenCalledWith(commentary);
    expect(onSummary).toHaveBeenCalledWith(summary);
    expect(stream.snapshot.latestSeq).toBe(15);
    stream.stop();
  });

  it("adapts suggested questions by innings and displays grounded answers with source badge", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            answer: "Mumbai Mariners lead with 0/0 in 0.0 overs.",
            source: "factual",
            matchId: "demo",
            cycle: 1,
            innings: 1,
            asOfSeq: 0,
            generatedAt: "2026-12-26T00:00:00.000Z",
            grounded: true,
            cached: false,
          }),
          { status: 200 },
        ),
      ),
    );

    const { unmount } = renderWithAuth(
      <AskMatchPanel matchId="demo" match={match} />,
    );
    expect(
      screen.queryByRole("button", { name: /required run rate/i }),
    ).toBeNull();
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: /Who is the top scorer/i }),
    );
    await waitFor(() =>
      expect(screen.getByText("Factual fallback")).toBeVisible(),
    );
    expect(screen.getByText(/Mumbai Mariners lead with 0\/0/i)).toBeVisible();
    unmount();

    // Innings 2 offers required run rate suggestion.
    renderWithAuth(
      <AskMatchPanel matchId="demo" match={{ ...match, innings: 2 }} />,
    );
    expect(
      screen.getByRole("button", { name: /required run rate/i }),
    ).toBeVisible();
  });

  it("upgrades factual commentary to AI in place without duplicate rows", () => {
    const factual: BallCommentaryRecord = {
      id: "b-1",
      matchId: "demo",
      cycle: 1,
      innings: 1,
      ballSeq: 7,
      over: 1,
      ball: 1,
      runs: 6,
      wicket: false,
      extraType: null,
      text: "Factual six.",
      source: "factual",
      model: null,
      generatedAt: "2026-12-26T00:00:00.000Z",
    };
    const ai: BallCommentaryRecord = {
      ...factual,
      id: "c-7",
      text: "AI six description!",
      source: "ai",
      model: "gemini-3.5-flash-lite",
    };
    const merged = mergeCommentaryEntries([factual], [ai]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.source).toBe("ai");
    expect(merged[0]?.text).toBe("AI six description!");
    // Never downgrade AI back to factual.
    expect(mergeCommentaryEntries([ai], [factual])[0]?.source).toBe("ai");
  });

  it("renders completed innings summary with highlights scoped to cycle and innings", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            summary: {
              id: "sum-1",
              matchId: "demo",
              cycle: 1,
              innings: 1,
              battingTeamName: "Mumbai Mariners",
              score: { runs: 162, wickets: 7, legalBalls: 120, overs: "20.0" },
              status: "ready",
              source: "ai",
              overview: "Competitive total posted.",
              highlights: [
                "Top scorer: 58",
                "Top bowler: 3/22",
                "Best over: 19",
              ],
              limitation: null,
              model: "gemini-3.5-flash-lite",
              generatedAt: "2026-12-26T00:00:00.000Z",
            },
          }),
          { status: 200 },
        ),
      ),
    );
    render(
      <InningsSummaryCard
        matchId="demo"
        cycle={1}
        innings={1}
        liveSummary={null}
      />,
    );
    expect(await screen.findByText(/Competitive total posted/i)).toBeVisible();
    expect(screen.getByText(/AI summary/i)).toBeVisible();
    expect(screen.getByText(/Top scorer: 58/i)).toBeVisible();
    expect(screen.getByText(/Best over: 19/i)).toBeVisible();
  });
});
