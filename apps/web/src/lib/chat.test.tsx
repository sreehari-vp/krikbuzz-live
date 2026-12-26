// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent, ChatMessageRecord } from "@krikbuzz/shared";
import { ChatPanel } from "../components/cricket/ChatPanel";
import { AuthContext } from "../features/auth/authState";
import { mergeChatMessages } from "../hooks/useMatchChat";
import { MatchStream, parseStreamMessage } from "../lib/matchStream";

const fanUser = {
  id: "fan-1",
  name: "Alice Fan",
  email: "alice@example.test",
  role: "fan" as const,
};

const sampleMsg = (
  seq: number,
  text: string,
  userId = "fan-2",
): ChatMessageRecord => ({
  id: `msg-${seq}`,
  matchId: "demo",
  seq,
  cycle: 1,
  userId,
  name: userId === "fan-1" ? "Alice Fan" : "Bob Fan",
  text,
  createdAt: "2026-12-26T00:00:00.000Z",
});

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
  cleanup();
  FakeSocket.instances = [];
  vi.unstubAllGlobals();
});

describe("Phase 7 realtime chat stream and UI", () => {
  it("parses chat WS events without advancing ball replay cursor", () => {
    const event: ChatEvent = {
      type: "chat",
      matchId: "demo",
      message: sampleMsg(5, "Great shot!"),
    };
    expect(parseStreamMessage(JSON.stringify(event))).toEqual(event);

    vi.stubGlobal("WebSocket", FakeSocket);
    const onChat = vi.fn();
    const stream = new MatchStream(
      "demo",
      10,
      vi.fn(),
      vi.fn(),
      vi.fn(),
      onChat,
    );
    stream.start();
    const socket = FakeSocket.instances[0]!;
    socket.onopen?.();
    socket.onmessage?.({
      data: JSON.stringify({ type: "ready", matchId: "demo", seq: 10 }),
    });
    socket.onmessage?.({ data: JSON.stringify(event) });

    expect(onChat).toHaveBeenCalledWith(event);
    expect(stream.snapshot.latestSeq).toBe(10);
    stream.stop();
  });

  it("merges and deduplicates chat messages chronologically", () => {
    const merged = mergeChatMessages(
      [sampleMsg(2, "Two"), sampleMsg(1, "One")],
      [sampleMsg(2, "Two"), sampleMsg(3, "Three")],
      "demo",
    );
    expect(merged.map((m) => m.seq)).toEqual([1, 2, 3]);
  });

  it("renders empty state, anonymous CTA, and safe plain-text HTML escaping", () => {
    const { unmount } = renderWithAuth(
      <ChatPanel
        messages={[]}
        hasMore={false}
        loading={false}
        loadingOlder={false}
        sending={false}
        historyError={null}
        sendError={null}
        connection="connected"
        onLoadOlder={vi.fn().mockResolvedValue(false)}
        onSend={vi.fn().mockResolvedValue(true)}
        onRetry={vi.fn()}
        onClearError={vi.fn()}
      />,
      null,
    );
    expect(
      screen.getByText("No messages yet. Start the match discussion."),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Log in to chat" })).toBeVisible();
    unmount();

    const { container } = renderWithAuth(
      <ChatPanel
        messages={[
          sampleMsg(1, "<script>alert(1)</script><img src=x onerror=1>"),
        ]}
        hasMore={false}
        loading={false}
        loadingOlder={false}
        sending={false}
        historyError={null}
        sendError={null}
        connection="connected"
        onLoadOlder={vi.fn().mockResolvedValue(false)}
        onSend={vi.fn().mockResolvedValue(true)}
        onRetry={vi.fn()}
        onClearError={vi.fn()}
      />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(
      screen.getByText("<script>alert(1)</script><img src=x onerror=1>"),
    ).toBeVisible();
  });

  it("submits messages, disables empty send, and preserves draft on moderation rejection", async () => {
    const user = userEvent.setup();
    const onSend = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const { rerender } = renderWithAuth(
      <ChatPanel
        messages={[]}
        hasMore={false}
        loading={false}
        loadingOlder={false}
        sending={false}
        historyError={null}
        sendError={{
          code: "MESSAGE_REJECTED",
          message: "Your message was blocked by moderation.",
        }}
        connection="connected"
        onLoadOlder={vi.fn().mockResolvedValue(false)}
        onSend={onSend}
        onRetry={vi.fn()}
        onClearError={vi.fn()}
      />,
    );
    const input = screen.getByLabelText("Send a chat message");
    const button = screen.getByRole("button", { name: /Send/i });
    expect(button).toBeDisabled();
    await user.type(input, "Rough message");
    await user.click(button);
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("Rough message"));
    // Draft stays intact on rejected send.
    expect(input).toHaveValue("Rough message");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your message was blocked by moderation.",
    );

    rerender(
      <AuthContext.Provider
        value={{
          user: fanUser,
          checking: false,
          login: vi.fn(),
          signup: vi.fn(),
          logout: vi.fn(),
          request: vi.fn(),
        }}
      >
        <MemoryRouter>
          <ChatPanel
            messages={[]}
            hasMore={false}
            loading={false}
            loadingOlder={false}
            sending={false}
            historyError={null}
            sendError={null}
            connection="connected"
            onLoadOlder={vi.fn().mockResolvedValue(false)}
            onSend={onSend}
            onRetry={vi.fn()}
            onClearError={vi.fn()}
          />
        </MemoryRouter>
      </AuthContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: /Send/i }));
    await waitFor(() => expect(input).toHaveValue(""));
  });
});
