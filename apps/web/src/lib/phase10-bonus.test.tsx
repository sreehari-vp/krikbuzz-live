// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskMatchPanel } from "../components/cricket/AskMatchPanel";
import { AuthContext } from "../features/auth/authState";
import {
  clearMemoryOfflineCache,
  loadOfflineScorecard,
  saveOfflineScorecard,
} from "./offlineScorecard";
import { urlBase64ToUint8Array } from "./pushNotifications";
import { match } from "../test/matchFixture";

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
      {node}
    </AuthContext.Provider>,
  );
}

afterEach(() => {
  cleanup();
  clearMemoryOfflineCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 10B PWA, offline scorecard, and voice Ask", () => {
  it("validates manifest.webmanifest fields and icons", () => {
    const manifestPath = resolve(
      process.cwd(),
      "apps/web/public/manifest.webmanifest",
    );
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      name: string;
      short_name: string;
      display: string;
      start_url: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
    };
    expect(manifest.name).toBe("Krikbuzz Live");
    expect(manifest.short_name).toBe("Krikbuzz");
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/");
    expect(manifest.icons.some((i) => i.sizes === "192x192")).toBe(true);
    expect(
      manifest.icons.some(
        (i) => i.sizes === "512x512" && i.purpose === "maskable",
      ),
    ).toBe(true);
  });

  it("persists and loads public offline scorecards without tokens", async () => {
    await saveOfflineScorecard(match);
    const loaded = await loadOfflineScorecard(match.id);
    expect(loaded?.matchId).toBe(match.id);
    expect(loaded?.match.score).toEqual(match.score);
    expect(loaded?.savedAt).toBeTruthy();
    expect(await loadOfflineScorecard("non-existent")).toBeNull();
  });

  it("converts base64url VAPID public key to Uint8Array", () => {
    const bytes = urlBase64ToUint8Array("AQAB");
    expect([...bytes]).toEqual([1, 0, 1]);
  });

  it("keeps text input fallback when SpeechRecognition is unsupported", () => {
    renderWithAuth(<AskMatchPanel matchId="demo" match={match} />);
    const micBtn = screen.getByRole("button", {
      name: /Voice input not supported/i,
    });
    expect(micBtn).toBeDisabled();
    expect(
      screen.getByPlaceholderText(/Ask about score, batters, wickets/i),
    ).toBeEnabled();
  });

  it("populates transcript from SpeechRecognition, submits to Ask API, and handles spoken playback", async () => {
    const holder: {
      current: {
        onresult: ((e: unknown) => void) | null;
        onerror: ((e: unknown) => void) | null;
        onend: (() => void) | null;
        start: ReturnType<typeof vi.fn>;
        stop: ReturnType<typeof vi.fn>;
        abort: ReturnType<typeof vi.fn>;
      } | null;
    } = { current: null };
    function FakeRecognition(this: NonNullable<typeof holder.current>) {
      const api = {
        lang: "",
        interimResults: false,
        maxAlternatives: 1,
        continuous: false,
        onresult: null as ((e: unknown) => void) | null,
        onerror: null as ((e: unknown) => void) | null,
        onend: null as (() => void) | null,
        start: vi.fn(),
        stop: vi.fn(),
        abort: vi.fn(),
      };
      holder.current = api;
      return api;
    }
    const speakMock = vi.fn();
    const cancelMock = vi.fn();
    vi.stubGlobal("SpeechRecognition", FakeRecognition);
    vi.stubGlobal("speechSynthesis", { speak: speakMock, cancel: cancelMock });
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        lang = "";
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        constructor(public text: string) {}
      },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            answer: "Mumbai Mariners are 0/0.",
            source: "factual",
            matchId: "demo",
            cycle: 1,
            innings: 1,
            asOfSeq: 0,
            generatedAt: "2026-12-27T00:00:00.000Z",
            grounded: true,
            cached: false,
          }),
          { status: 200 },
        ),
      ),
    );

    renderWithAuth(<AskMatchPanel matchId="demo" match={match} />);
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: /Start voice input/i }),
    );
    expect(holder.current?.start).toHaveBeenCalledTimes(1);

    // Emit recognized speech transcript and verify input is populated for review.
    holder.current?.onresult?.({
      results: { 0: { 0: { transcript: "Who is batting now?" } } },
    });
    holder.current?.onend?.();
    await waitFor(() =>
      expect(screen.getByDisplayValue("Who is batting now?")).toBeVisible(),
    );

    // Submit via existing Ask button.
    await user.click(screen.getByRole("button", { name: /Ask question/i }));
    expect(await screen.findByText(/Mumbai Mariners are 0\/0/i)).toBeVisible();

    // Optional spoken playback control.
    await user.click(screen.getByRole("button", { name: /Play answer/i }));
    expect(speakMock).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: /Stop reading/i }));
    expect(cancelMock).toHaveBeenCalled();
  });
});
