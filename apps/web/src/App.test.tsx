// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { match } from "./test/matchFixture";
import { App } from "./App";
import { FixtureList, MatchCard } from "./components/cricket/MatchCard";
import { ErrorState, LoadingState } from "./components/ui";
import { MatchCentre } from "./pages/Home";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, "", "/");
});

describe("web foundation", () => {
  it("renders the homepage and primary navigation", async () => {
    vi.stubGlobal(
      "WebSocket",
      class {
        close() {}
      },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((path: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              path === "/api/health"
                ? { status: "ok" }
                : path === "/api/matches"
                  ? { matches: [match] }
                  : path.includes("/predictions/eligibility")
                    ? {
                        eligibility: {
                          matchId: match.id,
                          cycle: 1,
                          innings: 1,
                          matchStatus: "live",
                          eligible: true,
                          over: 0,
                          displayOver: 1,
                          reason: "eligible",
                          currentOver: 0,
                          currentOverStarted: false,
                          existingPrediction: null,
                        },
                      }
                    : path.includes("/leaderboard")
                      ? {
                          matchId: match.id,
                          scope: "match_cumulative",
                          entries: [],
                          currentUserEntry: null,
                          updatedAt: "2026-12-26T00:00:00.000Z",
                        }
                      : path.includes("/chat")
                        ? {
                            matchId: match.id,
                            messages: [],
                            hasMore: false,
                            nextBefore: null,
                            latestSeq: 0,
                          }
                        : path.includes("/commentary")
                          ? {
                              matchId: match.id,
                              entries: [],
                              hasMore: false,
                              nextBefore: null,
                              latestBallSeq: 0,
                            }
                          : { match },
            ),
            { status: 200 },
          ),
        ),
      ),
    );
    render(<App />);
    expect(
      screen.getByRole("heading", { name: /featured match centre/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Main navigation" }),
    ).toHaveTextContent("Live Scores");
    expect(await screen.findByText("API connected")).toBeInTheDocument();
    expect(await screen.findAllByText("Mumbai Mariners")).not.toHaveLength(0);
  });

  it("toggles the theme", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const user = userEvent.setup();
    render(<App />);
    await user.click(
      screen.getByRole("button", { name: "Switch to dark theme" }),
    );
    expect(
      await screen.findByRole("button", { name: "Switch to light theme" }),
    ).toBeInTheDocument();
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("renders real match contract data in a card", () => {
    render(
      <MemoryRouter>
        <MatchCard match={match} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Mumbai Mariners")).toBeInTheDocument();
    expect(screen.getByText("0/0")).toBeInTheDocument();
    expect(screen.getByText("Live")).toBeInTheDocument();
  });

  it("lists only backend-provided matches and opens the demo scorecard", () => {
    render(
      <MemoryRouter>
        <FixtureList matches={[match]} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Live matches (1)")).toBeInTheDocument();
    expect(screen.getByText("Chennai Comets")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Scorecard" })).toHaveAttribute(
      "href",
      "/match/demo?view=scorecard",
    );
  });

  it("keeps the score table visible while fresh player figures are being fetched", () => {
    render(
      <MemoryRouter>
        <MatchCentre
          match={match}
          connection="connected"
          scorecardSyncing
          transitioning={false}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Updating player figures…")).toBeInTheDocument();
    expect(
      screen.getByRole("table", { name: "Batting · innings 1" }),
    ).toBeInTheDocument();
  });

  it("shows the backend result when a cycle completes", () => {
    const completed = {
      ...match,
      status: "completed" as const,
      result: "Mumbai Mariners won by 8 runs",
    };
    render(
      <MemoryRouter>
        <MatchCard match={completed} />
        <MatchCentre
          match={completed}
          connection="connected"
          scorecardSyncing={false}
          transitioning={false}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("Match complete")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Match centre" }),
    ).toHaveTextContent("Mumbai Mariners won by 8 runs");
  });

  it("shows API unavailable and offers retry", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    render(<App />);
    expect(await screen.findByText("API unavailable")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Retry API connection" }),
    ).toBeInTheDocument();
  });

  it("renders loading and error states accessibly", () => {
    render(
      <>
        <LoadingState label="Loading score" />
        <ErrorState message="Could not load." />
      </>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading score");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load.");
  });

  it("validates signup confirmation before sending credentials", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetcher);
    window.history.pushState({}, "", "/signup");
    render(<App />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Display name"), "Cricket Fan");
    await user.type(screen.getByLabelText("Email address"), "fan@example.com");
    await user.type(
      screen.getByLabelText("Password", { exact: true }),
      "a long passphrase",
    );
    await user.type(
      screen.getByLabelText("Confirm password"),
      "another passphrase",
    );
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Passwords do not match",
    );
    expect(fetcher).not.toHaveBeenCalledWith(
      "/api/auth/signup",
      expect.anything(),
    );
  });

  it("signs in, restores the session and logs out", async () => {
    window.history.pushState({}, "", "/login");
    const account = {
      id: "user-1",
      email: "fan@example.com",
      name: "Cricket Fan",
      role: "fan",
    };
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation((path: string) =>
          Promise.resolve(
            new Response(
              JSON.stringify(
                path === "/api/auth/login"
                  ? { token: "signed-token", user: account }
                  : path === "/api/auth/me"
                    ? { user: account }
                    : { status: "ok" },
              ),
              { status: 200 },
            ),
          ),
        ),
    );
    const user = userEvent.setup();
    const view = render(<App />);
    await user.type(screen.getByLabelText("Email address"), account.email);
    await user.type(screen.getByLabelText("Password"), "a long passphrase");
    await user.click(screen.getByRole("button", { name: "Log in" }));
    expect(
      await screen.findByText(account.name, { selector: "summary span" }),
    ).toBeInTheDocument();
    expect(sessionStorage.getItem("krikbuzz-session")).toBe("signed-token");
    view.unmount();
    render(<App />);
    expect(
      await screen.findByText(account.name, { selector: "summary span" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByText(account.name, { selector: "summary span" }),
    );
    await user.click(screen.getByRole("button", { name: "Log out" }));
    expect(sessionStorage.getItem("krikbuzz-session")).toBeNull();
  });

  it("shows server login errors without storing a session", async () => {
    window.history.pushState({}, "", "/login");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((path: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              path === "/api/auth/login"
                ? {
                    error: {
                      code: "INVALID_CREDENTIALS",
                      message: "Invalid email or password.",
                    },
                  }
                : { status: "ok" },
            ),
            { status: path === "/api/auth/login" ? 401 : 200 },
          ),
        ),
      ),
    );
    render(<App />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email address"), "fan@example.com");
    await user.type(screen.getByLabelText("Password"), "wrong password");
    await user.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Invalid email or password.",
    );
    expect(sessionStorage.getItem("krikbuzz-session")).toBeNull();
  });
});
