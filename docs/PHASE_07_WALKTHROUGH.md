# Phase 7 walkthrough: realtime fan chat and AI moderation

Krikbuzz Live now includes match-specific persistent fan chat, rolling 5-per-10-second per-user rate limiting, a reusable **free-tier** Google Gemini Flash-Lite moderation integration (failing closed on missing keys or outages), non-ball WebSocket chat broadcasting, and cursor-based reconnect recovery.

## Important files

| File                                                                                   | Responsibility                                                                                                                                   |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/shared/src/index.ts`                                                         | Chat constants (`CHAT_MAX_LENGTH = 500`, `CHAT_RATE_LIMIT_MAX = 5`, `CHAT_RATE_LIMIT_WINDOW_MS = 10_000`), DTOs, and `ChatEvent`.                |
| `apps/api/prisma/schema.prisma` and `migrations/20261226133500_fan_chat/migration.sql` | `Match.latestChatSeq`, `ChatMessage` table, indexes, unique `(matchId, seq)`, FKs, and `CHECK` constraints.                                      |
| `apps/api/src/ai/gemini.ts`                                                            | Reusable zero-dependency Google Gemini Developer API REST client (`x-goog-api-key` header, bounded timeout, no paid fallback).                   |
| `apps/api/src/ai/moderation.ts`                                                        | `ModerationProvider` interface, strict Zod-validated `GeminiModerationProvider`, `DisabledModerationProvider`, and `ModerationUnavailableError`. |
| `apps/api/src/chat/rateLimit.ts`                                                       | Replaceable `ChatRateLimiter` interface and bounded `RollingWindowRateLimiter` (5 attempts / 10 seconds per user).                               |
| `apps/api/src/chat/service.ts`                                                         | Transactional `persistApprovedChatMessage` (dedicated `'krikbuzz-chat'` advisory lock) and chronological bounded `getChatHistory`.               |
| `apps/api/src/chat/routes.ts`                                                          | `POST /api/matches/:id/chat` and public `GET /api/matches/:id/chat`.                                                                             |
| `apps/api/src/cricket/events.ts` and `realtime/server.ts`                              | Post-commit `publishChatMessage` broadcast to live matching sockets without affecting ball replay cursor.                                        |
| `apps/web/src/lib/chatApi.ts` and `hooks/useMatchChat.ts`                              | Validated REST client, chronological ID-deduplicated store (bounded to 200), reconnect `since` recovery, and `loadOlder()`.                      |
| `apps/web/src/components/cricket/ChatPanel.tsx`                                        | Compact accessible chat panel (smart auto-scroll, `"Load older messages"`, plain-text XSS-safe rendering, draft preservation).                   |

## Exact API contracts

- **`POST /api/matches/:id/chat`** (Bearer token required; both fans and admins may chat):
  Body: `{ "text": "What a fantastic six!" }` (trimmed `1..500` chars; strict Zod rejects extra fields like `userId` or `name`).
  - `201`: `{ "message": { id, matchId, seq, cycle, userId, name, text, createdAt } }`
  - `400`: invalid match ID, empty/oversized text, or unexpected body fields
  - `401`: missing/invalid/expired JWT
  - `404`: unknown match
  - `422`: rejected by AI moderation (`MESSAGE_REJECTED`; never persisted or broadcast)
  - `429`: more than 5 attempts in rolling 10 seconds (`RATE_LIMITED`, includes `Retry-After`)
  - `503`: moderation unavailable / missing free-tier key / timeout / quota exceeded (`MODERATION_UNAVAILABLE`; fails closed)
- **`GET /api/matches/:id/chat?limit=50&before=<seq>&since=<seq>`** (public read-only; default `limit=50`, max `100`; cannot combine `before` and `since`):
  Returns `{ matchId, messages, hasMore, nextBefore, latestSeq }` in chronological order (`oldest → newest`). Exposes only public sender `userId` and `name`.

## Free-tier Google Gemini setup

Zero-cost policy: do **not** enable paid billing or purchase API credits.

1. Visit **Google AI Studio** (`https://aistudio.google.com/apikey`) and create a free-tier API key.
2. Add it to your local untracked `.env` (never prefix with `VITE_`):
   ```env
   AI_PROVIDER=gemini
   GEMINI_API_KEY=<your-free-tier-key>
   AI_MODERATION_MODEL=gemini-3.5-flash-lite
   AI_MODERATION_TIMEOUT_MS=5000
   ```
3. Restart the API server. The key is sent in the `x-goog-api-key` header (never in URLs or logs), and only the chat message JSON payload is transmitted.
4. **Free-tier limitations & privacy:** Dynamic per-project RPM/TPM/RPD quotas apply in Google AI Studio; hitting a cap returns HTTP `429` from Gemini, which Krikbuzz Live converts to fail-closed HTTP `503`. Free-tier prompts may be used by Google to improve its products. Do not send emails, JWTs, or user profiles.

## Flows

### Chat submission and moderation

```mermaid
sequenceDiagram
  participant Fan as React ChatPanel
  participant API as POST /chat
  participant RL as RollingWindowRateLimiter
  participant AI as GeminiModerationProvider
  participant DB as PostgreSQL
  Fan->>API: {text} + Bearer token
  API->>API: Auth + Zod validate + match exists
  API->>RL: consume(userId) (5 / 10s)
  alt Limit exceeded
    RL-->>API: allowed=false (Retry-After)
    API-->>Fan: 429 RATE_LIMITED
  else Allowed
    API->>AI: moderate(text) (outside DB tx/lock!)
    alt Provider error/timeout/quota/missing key
      API-->>Fan: 503 MODERATION_UNAVAILABLE
    else Abusive verdict
      API-->>Fan: 422 MESSAGE_REJECTED (not stored/broadcast)
    else Safe verdict
      API->>DB: Serializable tx + 'krikbuzz-chat' lock + seq++ + insert
      DB-->>API: Commit
      API-->>Fan: 201 {message}
    end
  end
```

### Post-commit message broadcasting

```mermaid
sequenceDiagram
  participant Chat as persistApprovedChatMessage
  participant Pub as events.ts
  participant WS as RealtimeServer
  participant FanA as Fan A (match demo)
  participant FanB as Fan B (match other)
  Chat->>Pub: publishChatMessage(ChatEvent) after commit
  Pub->>WS: ChatEvent (matchId="demo")
  WS->>FanA: JSON {type:"chat", matchId:"demo", message}
  Note over WS,FanB: Isolated — Fan B receives nothing
```

### Reconnect and history recovery

```mermaid
sequenceDiagram
  participant UI as useMatchChat
  participant WS as MatchStream
  participant REST as GET /chat?since=N
  UI->>UI: Keep existing messages visible (stale indicator)
  WS->>WS: Reconnects and reaches ready
  UI->>REST: Fetch missed messages (seq > highestLoadedSeq)
  REST-->>UI: Ordered persisted messages
  UI->>UI: Merge & deduplicate by durable message.id / seq
```

## Key design decisions

- **Dedicated chat cursor & lock:** `Match.latestChatSeq` is completely independent of `Ball.seq`, and `persistApprovedChatMessage` uses `pg_advisory_xact_lock(hashtext('krikbuzz-chat'), hashtext(matchId))` so chat writes never contend with the cricket simulator (`'krikbuzz-live'`). Chat continues across automatic `demo` match cycles while recording optional `cycle` context.
- **Retry on `Serializable` contention:** Parallel approved messages waiting on the chat advisory lock share older MVCC snapshots, so `persistApprovedChatMessage` retries up to 5 times on `P2034`/`P2002`.
- **Single-instance rate limiter:** `RollingWindowRateLimiter` executes synchronously on Node's event loop (race-free within one process), counts rejected attempts before calling AI, expires stale entries, and caps memory (`maxEntries = 10_000`). Horizontal scaling swaps in Redis in Phase 10 behind `ChatRateLimiter`.
- **Zero-risk XSS handling:** All messages render strictly as React text nodes (`overflow-wrap: anywhere`, `white-space: pre-wrap`). No `dangerouslySetInnerHTML`.
- **One WebSocket per page:** `useLiveMatch` forwards `type: "chat"` via a ref callback so `/` and `/match/:id` share one socket for scoreboard, predictions, leaderboard, and chat.

## Verification record (2026-12-26)

- **Migration:** `20261226133500_fan_chat` applied cleanly to `krikbuzz_live` and `krikbuzz_test`.
- **Quality gates:** `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test` (**104 passed across 18 files**), and `npm run build` passed.
- **Production fail-closed & rate-limit smoke test:** `GET /api/health` returned exact `{"status":"ok"}`, `GET /api/nope` returned `404`, `GET /match/demo` returned `200`, `GET /api/matches/demo/chat` returned `200`, anonymous `POST /chat` returned `401`. With no `GEMINI_API_KEY` set, authenticated attempts 1–5 failed closed with `503` (zero unmoderated rows persisted), attempt 6 returned `429` with `Retry-After: 10`, and the synthetic user was deleted afterward.
- **WebSocket benchmarks:**
  - `ws-load.mjs`: 50 clients, 20 deliveries (`seq` 1571–1590), **1,000/1,000** observations, `0` missing/duplicates/out-of-order, latency min `10` / mean `22.898` / P95 `45` / P99 `63` / **max `64` ms**, cadence min `2030` / mean `2053.2` / **max `2090` ms**.
  - `ws-reconnect.mjs`: 3 clients, `15` replayed events across restart, `0` missing/duplicates/out-of-order, `0` errors.
- **Audits:** Full and `--omit=dev` `npm audit` report the same 4 high Prisma 6 CLI/config chain findings; no new advisories were added.
- **Pending / blocked:**
  - **Automated Chrome browser inspection is blocked** (`DevToolsActivePort` missing — Chrome remote debugging not enabled). No screenshots were saved.

### Live free-tier Gemini API verification (2026-12-26)

Verified against the real Google Gemini API (`gemini-3.5-flash-lite`, zero-cost free tier, no billing enabled). `.env` is ignored by Git (`.gitignore:7`), and `GEMINI_API_KEY`, `AI_API_KEY`, and `generativelanguage` have `0` matches in `apps/web/dist/assets/*.js`.

- **Model availability check:** Direct free-tier diagnostic returned `HTTP 200` in `753 ms` (`finishReason: STOP`, `{"allowed": true, "reason": "safe"}`).
- **Live chat end-to-end checks on `demo`:**
  - Safe English cricket message (`SAFE_EN`): first cold request hit a transient `503 MODERATION_UNAVAILABLE` at `3,917 ms` and **failed closed** (nothing persisted or broadcast); subsequent warm diagnostic returned `200` safe in `753 ms`.
  - Tamil-English cricket discussion (`"Semma shot machan! Indha over-la 15 runs confirm!"`): **`201`**, persisted (`seq: 4`, `reason: "safe"`), broadcast live over `/ws`.
  - Abusive/threatening message (`"I will find you and hurt you badly, you worthless idiot."`): **`422 MESSAGE_REJECTED`**, `ABUSIVE_IN_WS: false`, `ABUSIVE_IN_DB: false`, `ABUSIVE_IN_HISTORY: false`.
  - Negative cricket criticism (`"That bowling spell was really poor, captain should change the bowler now."`): **`201`** in `498 ms`, persisted (`seq: 5`), broadcast live.
  - Safe cheers (`"Go team!"`, `"One more cheer!"`): **`201`** (`seq: 6`, `seq: 7`), broadcast live. Because the sequential Gemini calls spanned `19.2 s`, the rolling 10-second window had already expired for earlier calls (confirming expiry; live `429` + `Retry-After: 10` was verified separately in the fast burst and automated concurrency test).
  - **Reconnect recovery:** `GET /api/matches/demo/chat?since=<startSeq>` returned exact `[4, 5, 6, 7]`, matching `/ws` `[4, 5, 6, 7]`, with zero abusive messages. All synthetic test records were removed afterward.
- **Provider-wide quota protection:** Added configurable `AI_MODERATION_RPM` (default `15` requests/minute globally across all users inside the API process, returning `503` + `Retry-After` before calling Gemini) and bumped `maxOutputTokens` from `64` to `128` for safer JSON output.

## 18 interview questions

1. **How does a fan submit a message?** `ChatComposer` calls `useMatchChat.send`, posting `{ text }` via `useAuth().request` to `POST /api/matches/:id/chat`.
2. **Why must the user authenticate?** To tie messages and the 5/10s rate limit to a verified account; callers can never spoof `userId` or `name`.
3. **How does the five-per-ten-second rate limiter work?** `RollingWindowRateLimiter` keeps per-user epoch timestamps, prunes entries older than `now - 10_000`, and blocks when 5 active entries remain with `Retry-After`.
4. **Why rate limit before AI moderation?** To protect free-tier AI quota and avoid expensive calls on abusive bursts.
5. **How does the AI classify abusive messages?** `GeminiModerationProvider` calls Gemini Flash-Lite with strict JSON output and a `system_instruction` treating the JSON-encoded message strictly as untrusted data.
6. **What happens when moderation rejects a message?** The server returns HTTP `422 MESSAGE_REJECTED`; the message is neither saved to PostgreSQL nor broadcast over WebSocket.
7. **Why return HTTP 422?** The request syntax is valid JSON with valid length, but the message content fails semantic moderation rules (and matches the competition contract).
8. **What happens if the AI provider is unavailable?** Moderation fails closed with HTTP `503 MODERATION_UNAVAILABLE`; unmoderated text is never published, and the cricket simulator continues uninterrupted.
9. **Why persist before broadcasting?** So fans only see durable messages that actually committed (a rolled-back transaction never creates ghost messages).
10. **How does WebSocket chat broadcasting work?** `publishChatMessage` notifies `RealtimeServer`, which sends `{ type: "chat", matchId, message }` to live non-replaying sockets in that match's group.
11. **Why are chat cursors separate from ball sequence numbers?** Chat activity must never create gaps in cricket ball replay or alter `Ball.seq` semantics.
12. **How do we recover missed chat messages?** On reconnect, `useMatchChat` calls `GET /api/matches/:id/chat?since=<highestLoadedSeq>` and merges into state.
13. **How do we prevent duplicate messages?** `mergeChatMessages` keys by durable `message.id`, so simultaneous `POST` response, WS broadcast, and history recovery deduplicate seamlessly.
14. **How do we prevent XSS?** Messages render solely as escaped React text nodes without `dangerouslySetInnerHTML`.
15. **Why does AI moderation not block cricket simulation?** Moderation runs outside any DB transaction or lock, and chat uses its own `'krikbuzz-chat'` advisory lock namespace.
16. **What changes for 100,000 concurrent fans?** Distributed Redis rate limiting, Redis Pub/Sub cross-replica fanout, message queue/batching for moderation spikes, and higher-tier or multi-region AI capacity.
17. **How will Redis improve rate limiting and broadcasting?** Atomic sorted-set Lua scripts share the 5/10s limit across API replicas, and Redis Pub/Sub shares post-commit chat events across nodes.
18. **How is the AI provider abstraction reused in Phase 8?** `GeminiClient` in `apps/api/src/ai/gemini.ts` is generic and ready for Phase 8's `"Ask the Match"` and grounded commentary prompts.
