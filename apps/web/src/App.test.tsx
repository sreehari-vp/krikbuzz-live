// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { demo } from "./lib/fixtures";
import { App } from "./App";
import { FixtureList, MatchCard } from "./components/cricket/MatchCard";
import { ErrorState, LoadingState } from "./components/ui";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("web foundation", () => {
  it("renders the homepage and primary navigation", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ status: "ok" }), { status: 200 }),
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

  it("renders illustrative match information", () => {
    render(
      <MemoryRouter>
        <MatchCard match={demo} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Mumbai Mariners")).toBeInTheDocument();
    expect(screen.getByText("184/6")).toBeInTheDocument();
    expect(screen.getByText("Live preview")).toBeInTheDocument();
  });

  it("filters fixtures by status and opens the demo scorecard", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <FixtureList />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole("button", { name: "Completed" }));
    expect(screen.getByText("Delhi Falcons")).toBeInTheDocument();
    expect(screen.queryByText("Chennai Comets")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Live" }));
    expect(screen.getByRole("link", { name: "Scorecard" })).toHaveAttribute(
      "href",
      "/match/demo?view=scorecard",
    );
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
});
