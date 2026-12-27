// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MatchAnalyticsResponse } from "@krikbuzz/shared";
import { MatchAnalytics } from "../components/analytics/MatchAnalytics";
import { match } from "../test/matchFixture";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sampleAnalytics: MatchAnalyticsResponse = {
  matchId: "demo",
  cycle: 1,
  currentInnings: 2,
  latestSeq: 18,
  status: "live",
  result: null,
  generatedAt: "2026-12-26T12:00:00.000Z",
  innings: [
    {
      number: 1,
      battingTeamId: "t1",
      battingTeamName: "Mumbai Mariners",
      battingTeamShort: "MM",
      battingTeamColor: "#2652a4",
      bowlingTeamName: "Chennai Comets",
      score: { runs: 16, wickets: 1, legalBalls: 12, overs: "2.0" },
      target: null,
      complete: true,
      overs: [
        {
          over: 0,
          displayOver: 1,
          runs: 10,
          batterRuns: 10,
          extras: 0,
          wickets: 0,
          legalBalls: 6,
          complete: true,
          cumulativeRuns: 10,
          cumulativeWickets: 0,
          cumulativeLegalBalls: 6,
          runRate: 10,
          requiredRunRate: null,
        },
        {
          over: 1,
          displayOver: 2,
          runs: 6,
          batterRuns: 5,
          extras: 1,
          wickets: 1,
          legalBalls: 6,
          complete: true,
          cumulativeRuns: 16,
          cumulativeWickets: 1,
          cumulativeLegalBalls: 12,
          runRate: 8,
          requiredRunRate: null,
        },
      ],
      phases: [
        {
          id: "powerplay",
          label: "Powerplay (1–6)",
          startOver: 0,
          endOver: 5,
          runs: 16,
          wickets: 1,
          legalBalls: 12,
          overs: "2.0",
          runRate: 8,
          boundaries: 2,
          fours: 1,
          sixes: 1,
          dotBalls: 3,
          started: true,
          complete: true,
        },
      ],
      scoring: {
        singles: 3,
        twos: 2,
        threes: 0,
        fours: 4,
        sixes: 6,
        otherBatterRuns: 0,
        extras: 1,
        totalRuns: 16,
      },
      battingLeaders: [
        {
          playerId: "p1",
          name: "Arjun Rao",
          runs: 12,
          balls: 7,
          fours: 1,
          sixes: 1,
          strikeRate: 171.4,
          dismissed: false,
          dismissal: null,
        },
      ],
      bowlingLeaders: [
        {
          playerId: "p2",
          name: "Vikram Iyer",
          legalBalls: 6,
          overs: "1.0",
          runsConceded: 6,
          wickets: 1,
          economy: 6,
          dotBalls: 2,
        },
      ],
      partnerships: [
        {
          index: 1,
          batters: ["Arjun Rao", "Dev Patel"],
          runs: 16,
          legalBalls: 12,
          runRate: 8,
          current: false,
        },
      ],
      fallOfWickets: [
        {
          wicketNumber: 1,
          seq: 12,
          playerId: "p3",
          playerName: "Dev Patel",
          score: 16,
          over: "2.0",
          dismissal: "bowled",
        },
      ],
      insights: {
        highestScoringOver: { displayOver: 1, runs: 10, wickets: 0 },
        bestPartnership: {
          batters: "Arjun Rao & Dev Patel",
          runs: 16,
          legalBalls: 12,
        },
        leadingScorer: { name: "Arjun Rao", runs: 12, balls: 7 },
        leadingWicketTaker: {
          name: "Vikram Iyer",
          wickets: 1,
          runsConceded: 6,
          overs: "1.0",
        },
        boundaryPercentage: 62.5,
        dotBallPercentage: 25,
        boundaryDenominatorRuns: 16,
        dotDenominatorBalls: 12,
      },
    },
    {
      number: 2,
      battingTeamId: "t2",
      battingTeamName: "Chennai Comets",
      battingTeamShort: "CC",
      battingTeamColor: "#ebbc53",
      bowlingTeamName: "Mumbai Mariners",
      score: { runs: 8, wickets: 0, legalBalls: 6, overs: "1.0" },
      target: 17,
      complete: false,
      overs: [
        {
          over: 0,
          displayOver: 1,
          runs: 8,
          batterRuns: 8,
          extras: 0,
          wickets: 0,
          legalBalls: 6,
          complete: true,
          cumulativeRuns: 8,
          cumulativeWickets: 0,
          cumulativeLegalBalls: 6,
          runRate: 8,
          requiredRunRate: 0.47,
        },
      ],
      phases: [
        {
          id: "powerplay",
          label: "Powerplay (1–6)",
          startOver: 0,
          endOver: 5,
          runs: 8,
          wickets: 0,
          legalBalls: 6,
          overs: "1.0",
          runRate: 8,
          boundaries: 1,
          fours: 1,
          sixes: 0,
          dotBalls: 1,
          started: true,
          complete: false,
        },
      ],
      scoring: {
        singles: 2,
        twos: 2,
        threes: 0,
        fours: 4,
        sixes: 0,
        otherBatterRuns: 0,
        extras: 0,
        totalRuns: 8,
      },
      battingLeaders: [
        {
          playerId: "p4",
          name: "Karthik Nair",
          runs: 8,
          balls: 6,
          fours: 1,
          sixes: 0,
          strikeRate: 133.3,
          dismissed: false,
          dismissal: null,
        },
      ],
      bowlingLeaders: [],
      partnerships: [],
      fallOfWickets: [],
      insights: {
        highestScoringOver: { displayOver: 1, runs: 8, wickets: 0 },
        bestPartnership: null,
        leadingScorer: { name: "Karthik Nair", runs: 8, balls: 6 },
        leadingWicketTaker: null,
        boundaryPercentage: 50,
        dotBallPercentage: 16.7,
        boundaryDenominatorRuns: 8,
        dotDenominatorBalls: 6,
      },
    },
  ],
};

describe("Phase 9 MatchAnalytics UI", () => {
  it("does not fetch when tab is inactive", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    render(
      <MatchAnalytics match={match} connection="connected" active={false} />,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("renders charts, insights, innings selector, and stale indicator", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        () =>
          new Response(JSON.stringify(sampleAnalytics), {
            status: 200,
          }),
      ),
    );

    render(
      <MatchAnalytics
        match={{ ...match, innings: 2 }}
        connection="reconnecting"
        active
      />,
    );

    expect(screen.getByText(/Loading match analytics/i)).toBeVisible();
    expect(
      await screen.findByText(/Offline · analytics may be stale/i),
    ).toBeVisible();
    expect(screen.getByText(/RRR 0\.47/)).toBeVisible();
    expect(screen.getByText(/Karthik Nair/)).toBeVisible();
    expect(
      screen.getByRole("img", { name: /Manhattan chart for innings 2/i }),
    ).toBeVisible();

    // Switch to Innings 1 and verify RRR is omitted and historical figures show.
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Innings 1 · MM/i }));
    await waitFor(() => expect(screen.getByText(/Vikram Iyer/)).toBeVisible());
    expect(screen.queryByText(/RRR/)).toBeNull();
    expect(screen.getByText(/62\.5%/)).toBeVisible();
    expect(screen.getByText(/Arjun Rao & Dev Patel/)).toBeVisible();
  });

  it("shows empty state when no overs exist and retries on fetch error", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { message: "Temporary failure" } }),
          {
            status: 503,
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ...sampleAnalytics,
            innings: [
              {
                ...sampleAnalytics.innings[0]!,
                overs: [],
                battingLeaders: [],
                bowlingLeaders: [],
                partnerships: [],
                fallOfWickets: [],
                scoring: {
                  singles: 0,
                  twos: 0,
                  threes: 0,
                  fours: 0,
                  sixes: 0,
                  otherBatterRuns: 0,
                  extras: 0,
                  totalRuns: 0,
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    render(<MatchAnalytics match={match} connection="connected" active />);
    expect(await screen.findByText(/Temporary failure/i)).toBeVisible();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /try again/i }));
    expect(
      await screen.findByText(/No deliveries recorded in this innings yet/i),
    ).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
