// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  LeaderboardResponse,
  LeaderboardUpdatedEvent,
  PredictionEligibility,
  PredictionRecord,
} from "@krikbuzz/shared";
import {
  LeaderboardSidebarCard,
  LeaderboardTable,
} from "../components/cricket/LeaderboardCard";
import { PredictionPanel } from "../components/cricket/PredictionPanel";
import { AuthContext } from "../features/auth/authState";
import { MatchStream, parseStreamMessage } from "../lib/matchStream";

const fanUser = {
  id: "fan-1",
  name: "Alice Fan",
  email: "alice@example.test",
  role: "fan" as const,
};

const baseEligibility: PredictionEligibility = {
  matchId: "demo",
  cycle: 1,
  innings: 1,
  matchStatus: "live",
  eligible: true,
  over: 3,
  displayOver: 4,
  reason: "eligible",
  currentOver: 2,
  currentOverStarted: true,
  existingPrediction: null,
};

const settledPrediction: PredictionRecord = {
  id: "pred-1",
  matchId: "demo",
  cycle: 1,
  innings: 1,
  over: 2,
  displayOver: 3,
  bucket: "6-10",
  status: "settled",
  locked: true,
  actualRuns: 8,
  actualBucket: "6-10",
  points: 10,
  createdAt: "2026-12-26T00:00:00.000Z",
  settledAt: "2026-12-26T00:00:12.000Z",
};

const populatedLeaderboard: LeaderboardResponse = {
  matchId: "demo",
  scope: "match_cumulative",
  entries: [
    {
      rank: 1,
      userId: "fan-2",
      name: "Bob Fan",
      totalPoints: 20,
      correctPredictions: 2,
      adjacentPredictions: 0,
      settledPredictions: 2,
    },
    {
      rank: 2,
      userId: "fan-1",
      name: "Alice Fan",
      totalPoints: 10,
      correctPredictions: 1,
      adjacentPredictions: 0,
      settledPredictions: 1,
    },
  ],
  currentUserEntry: null,
  updatedAt: "2026-12-26T00:00:12.000Z",
};

function renderWithAuth(
  node: React.ReactElement,
  user: typeof fanUser | null = fanUser,
) {
  return render(
    <AuthContext.Provider
      value={{
        user,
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
  FakeSocket.instances = [];
  vi.unstubAllGlobals();
});

describe("Phase 6 realtime leaderboard and prediction UI", () => {
  it("parses leaderboard notifications without advancing the ball replay cursor", () => {
    const event: LeaderboardUpdatedEvent = {
      type: "leaderboard",
      matchId: "demo",
      cycle: 1,
      innings: 1,
      over: 2,
      settledCount: 3,
      voidedCount: 0,
      updatedAt: "2026-12-26T00:00:12.000Z",
    };
    expect(parseStreamMessage(JSON.stringify(event))).toEqual(event);

    vi.stubGlobal("WebSocket", FakeSocket);
    const updates: number[] = [];
    const onLeaderboard = vi.fn();
    const stream = new MatchStream(
      "demo",
      12,
      (state) => updates.push(state.latestSeq),
      vi.fn(),
      onLeaderboard,
    );
    stream.start();
    const socket = FakeSocket.instances[0]!;
    socket.onopen?.();
    socket.onmessage?.({
      data: JSON.stringify({ type: "ready", matchId: "demo", seq: 12 }),
    });
    socket.onmessage?.({ data: JSON.stringify(event) });

    expect(onLeaderboard).toHaveBeenCalledWith(event);
    expect(stream.snapshot.latestSeq).toBe(12);
    expect(updates.every((seq) => seq === 12)).toBe(true);
    stream.stop();
  });

  it("prompts anonymous viewers to log in and allows fans to pick and submit a bucket", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const { unmount } = renderWithAuth(
      <PredictionPanel
        eligibility={baseEligibility}
        loading={false}
        error={null}
        submitting={false}
        submitError={null}
        submitNotice={null}
        onSubmit={onSubmit}
        onRetry={vi.fn()}
      />,
      null,
    );
    expect(
      screen.getByRole("link", { name: /Log in to predict/i }),
    ).toBeVisible();
    unmount();

    const user = userEvent.setup();
    renderWithAuth(
      <PredictionPanel
        eligibility={baseEligibility}
        loading={false}
        error={null}
        submitting={false}
        submitError={null}
        submitNotice={null}
        onSubmit={onSubmit}
        onRetry={vi.fn()}
      />,
      fanUser,
    );
    expect(screen.getByText(/Over 4/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "6-10" }));
    await user.click(screen.getByRole("button", { name: /Submit 6-10 runs/i }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("6-10"));
  });

  it("displays confirmed, settled points and locked-over errors clearly", () => {
    renderWithAuth(
      <PredictionPanel
        eligibility={{
          ...baseEligibility,
          eligible: false,
          reason: "already_predicted",
          existingPrediction: settledPrediction,
        }}
        loading={false}
        error={null}
        submitting={false}
        submitError="Over 4 is locked."
        submitNotice={null}
        onSubmit={vi.fn()}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByText(/Settled · \+10 pts/i)).toBeVisible();
    expect(screen.getByText(/Actual: 8 runs \(6-10\)/i)).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Over 4 is locked.");
  });

  it("renders empty and populated leaderboards with current-user highlighting and outside rank row", () => {
    const { unmount } = renderWithAuth(
      <LeaderboardSidebarCard
        leaderboard={{
          matchId: "demo",
          scope: "match_cumulative",
          entries: [],
          currentUserEntry: null,
          updatedAt: "2026-12-26T00:00:00.000Z",
        }}
        loading={false}
        error={null}
        connection="connected"
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByText(/No settled predictions yet/i)).toBeVisible();
    unmount();

    renderWithAuth(
      <LeaderboardTable
        leaderboard={{
          ...populatedLeaderboard,
          entries: [populatedLeaderboard.entries[0]!],
          currentUserEntry: {
            ...populatedLeaderboard.entries[1]!,
            rank: 12,
          },
        }}
        currentUserId="fan-1"
      />,
    );
    expect(screen.getByText("Bob Fan")).toBeVisible();
    expect(screen.getByText("#12")).toBeVisible();
    expect(screen.getByText(/your rank/i)).toBeVisible();
  });
});
