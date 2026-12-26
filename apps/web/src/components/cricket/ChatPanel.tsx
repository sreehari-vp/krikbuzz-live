import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, MessageCircle, Send } from "lucide-react";
import { CHAT_MAX_LENGTH, type ChatMessageRecord } from "@krikbuzz/shared";
import { useAuth } from "../../features/auth/useAuth";
import type { StreamStatus } from "../../lib/matchStream";
import { Button, ErrorState, LoadingState } from "../ui";

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "F") + (parts.length > 1 ? (parts[1]?.[0] ?? "") : "")
  ).toUpperCase();
}

export function ChatMessageList({
  messages,
  currentUserId,
  hasMore,
  loadingOlder,
  onLoadOlder,
}: {
  messages: ChatMessageRecord[];
  currentUserId: string | null;
  hasMore: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => Promise<boolean>;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const prevCountRef = useRef(0);
  const [seenCount, setSeenCount] = useState(0);
  const [isScrolledUp, setIsScrolledUp] = useState(false);

  const hasUnread = isScrolledUp && messages.length > seenCount;

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < 48;
    nearBottomRef.current = nearBottom;
    setIsScrolledUp(!nearBottom);
    if (nearBottom) setSeenCount(messages.length);
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const grew = messages.length > prevCountRef.current;
    prevCountRef.current = messages.length;
    if (grew && nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  const jumpToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    nearBottomRef.current = true;
    setIsScrolledUp(false);
    setSeenCount(messages.length);
  };

  const handleLoadOlder = async () => {
    const el = scrollRef.current;
    const prevHeight = el?.scrollHeight ?? 0;
    const prevTop = el?.scrollTop ?? 0;
    const ok = await onLoadOlder();
    if (ok && el) {
      requestAnimationFrame(() => {
        el.scrollTop = prevTop + (el.scrollHeight - prevHeight);
      });
    }
  };

  if (messages.length === 0) {
    return (
      <div className="chat-empty">
        <p>No messages yet. Start the match discussion.</p>
      </div>
    );
  }

  return (
    <div className="chat-list-wrap">
      <div
        className="chat-list"
        ref={scrollRef}
        onScroll={handleScroll}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Fan chat messages"
      >
        {hasMore && (
          <button
            type="button"
            className="chat-older-btn"
            disabled={loadingOlder}
            onClick={() => void handleLoadOlder()}
          >
            {loadingOlder ? "Loading older messages…" : "Load older messages"}
          </button>
        )}
        <ol className="chat-messages">
          {messages.map((message) => {
            const isMe = currentUserId === message.userId;
            return (
              <li
                key={message.id}
                className={isMe ? "chat-msg chat-msg-me" : "chat-msg"}
              >
                <span className="chat-avatar" aria-hidden="true">
                  {initials(message.name)}
                </span>
                <div className="chat-msg-body">
                  <div className="chat-msg-meta">
                    <strong>
                      {message.name}
                      {isMe && <small> (you)</small>}
                    </strong>
                    <time dateTime={message.createdAt}>
                      {formatTime(message.createdAt)}
                    </time>
                  </div>
                  <p>{message.text}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      {hasUnread && (
        <button type="button" className="chat-new-btn" onClick={jumpToBottom}>
          <ArrowDown size={13} aria-hidden="true" /> New messages
        </button>
      )}
    </div>
  );
}

export function ChatComposer({
  sending,
  error,
  onSend,
  onClearError,
}: {
  sending: boolean;
  error: { code: string; message: string } | null;
  onSend: (text: string) => Promise<boolean>;
  onClearError: () => void;
}) {
  const { user, checking } = useAuth();
  const [draft, setDraft] = useState("");
  const remaining = CHAT_MAX_LENGTH - draft.length;
  const trimmed = draft.trim();

  if (!checking && !user) {
    return (
      <div className="chat-auth-bar">
        <span>Sign in to join the match discussion.</span>
        <Link className="button button-secondary" to="/login">
          Log in to chat
        </Link>
      </div>
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!trimmed || sending || remaining < 0) return;
    const ok = await onSend(draft);
    // Preserve draft on rejection, rate limit or transient failure.
    if (ok) setDraft("");
  }

  return (
    <form className="chat-composer" onSubmit={(e) => void handleSubmit(e)}>
      <div className="chat-input-row">
        <label htmlFor="match-chat-input" className="sr-only">
          Send a chat message
        </label>
        <input
          id="match-chat-input"
          type="text"
          className="input"
          maxLength={CHAT_MAX_LENGTH}
          value={draft}
          disabled={sending}
          placeholder="Share your thoughts on the match…"
          onChange={(event) => {
            setDraft(event.target.value);
            if (error) onClearError();
          }}
        />
        <Button
          type="submit"
          loading={sending}
          disabled={!trimmed || sending || remaining < 0}
        >
          <Send size={15} aria-hidden="true" />
          {sending ? "Sending" : "Send"}
        </Button>
      </div>
      <div className="chat-composer-meta">
        <small>
          {remaining} characters left · Max 5 messages per 10 seconds · AI
          moderated
        </small>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error.message}
        </p>
      )}
    </form>
  );
}

export function ChatPanel({
  messages,
  hasMore,
  loading,
  loadingOlder,
  sending,
  historyError,
  sendError,
  connection,
  onLoadOlder,
  onSend,
  onRetry,
  onClearError,
}: {
  messages: ChatMessageRecord[];
  hasMore: boolean;
  loading: boolean;
  loadingOlder: boolean;
  sending: boolean;
  historyError: string | null;
  sendError: { code: string; message: string } | null;
  connection: StreamStatus;
  onLoadOlder: () => Promise<boolean>;
  onSend: (text: string) => Promise<boolean>;
  onRetry: () => void;
  onClearError: () => void;
}) {
  const { user } = useAuth();
  const stale =
    connection === "reconnecting" ||
    connection === "disconnected" ||
    connection === "error";

  return (
    <div className="chat-panel">
      <div className="chat-header">
        <h3>
          <MessageCircle aria-hidden="true" /> Fan chat
        </h3>
        <small className="chat-status">
          {connection === "connected"
            ? "Live"
            : stale
              ? "Offline · chat may be stale"
              : "Connecting…"}
        </small>
      </div>

      {loading && messages.length === 0 ? (
        <LoadingState label="Loading match discussion" />
      ) : historyError && messages.length === 0 ? (
        <ErrorState message={historyError} retry={onRetry} />
      ) : (
        <>
          {historyError && (
            <ErrorState message={historyError} retry={onRetry} />
          )}
          <ChatMessageList
            messages={messages}
            currentUserId={user?.id ?? null}
            hasMore={hasMore}
            loadingOlder={loadingOlder}
            onLoadOlder={onLoadOlder}
          />
        </>
      )}

      <ChatComposer
        sending={sending}
        error={sendError}
        onSend={onSend}
        onClearError={onClearError}
      />
    </div>
  );
}
