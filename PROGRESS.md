# Phase progress

| Phase | Name                        | Status                                                    |
| ----- | --------------------------- | --------------------------------------------------------- |
| 1     | Project foundation          | Complete; Docker services now verified healthy            |
| 2     | Database and authentication | Complete locally; remote CI unverified                    |
| 3     | Cricket simulation engine   | Complete locally; remote CI unverified                    |
| 4     | Real-time WebSocket engine  | Complete locally; remote CI unverified                    |
| 5     | Live match frontend         | Complete (committed as `4d4556d`)                         |
| 6     | Predictions and leaderboard | Complete (committed as `e359351`)                         |
| 7     | Fan chat                    | Complete (committed as `cf77a22`)                         |
| 8     | AI match intelligence       | Complete (committed as `fd20b4c`)                         |
| 9     | Analytics and UI polish     | Complete (committed as `87ad2a4`)                         |
| 10    | Bonus features and scaling  | Complete (committed as `e783f78`; CI Redis fix `a1c442a`) |
| 11    | Testing and security audit  | Complete (committed as `aac5fe7`)                         |
| 12    | Deployment and walkthrough  | Complete (live at `krikbuzz-live-eohu.onrender.com`)      |

## Verification completed on 2026-12-24

- Regenerated `package-lock.json` from a clean npm installation; `npm ci --dry-run` passed.
- Lint, formatting check, typecheck, production build, and all 9 tests passed.
- Development startup reported both servers ready. Direct and Vite-proxied health requests returned HTTP 200 and exactly `{"status":"ok"}` in an in-process HTTP smoke check.
- `npm run start` built and started the API listener; SIGINT triggered its shutdown handler. Production HTTP smoke checks returned health 200, unknown API route 404, and SPA route `/predictions` 200.
- `docker compose config --quiet` passed.
- Full npm audit: 4 high advisories in the development-only Prisma CLI chain. `npm audit --omit=dev`: 0 vulnerabilities.

## Current checkpoint

Phases 1 and 2 were committed before this Phase 3 work. PostgreSQL and Redis are healthy locally. The cricket schema and simulation have passed local verification. Developer review and explicit Git checkpoint approval are still required before commit or push.

## CI TypeScript resolution · 2026-12-25

The clean checkout failure was reproduced by removing generated `dist` directories and the tracked TypeScript cache. Shared package types point to `dist/index.d.ts`, while the old root typecheck used `--noEmit` for shared. Root typecheck now builds shared before checking API and web. Web checks use `tsc -p`, and the tracked build cache was removed and ignored. After `npm ci`, lint, format check, typecheck, all 10 tests, and build passed locally. The updated workflow has not yet run remotely.

## Phase 1.1 match desk

The homepage and matches directory now share filterable illustrative fixtures. The featured panel shows the chase, rates, deliveries and batting figures. Chrome loaded the production page with API connected at 360, 390, 768 and 1440px. Each viewport showed a score above the fold and the document fit its client width. Mobile navigation, completed fixtures, the scorecard deep link and dark theme switching passed. The suite now has 10 passing tests. See [browser captures](screenshots/).

## Phase 2 database and authentication · 2026-12-25

- Implemented a Prisma `User` table with UUID ID, normalized unique email, salted password hash, FAN/ADMIN role, and timestamps. The committed initial migration is applied to both development and isolated test databases.
- Implemented real signup, login, `/api/auth/me`, and a 204-only admin authorization probe. Protected requests verify HS256 tokens and load the current role from PostgreSQL. Signup always creates a fan.
- Added local seed, authenticated web forms, tab-scoped session restoration, account navigation, API/role integration tests, and CI PostgreSQL service with migration deployment.
- Clean `npm ci`, lint, Prettier format check, TypeScript typecheck, 21 tests in three files, and production build passed. A running Windows API process briefly locked Prisma's engine DLL during client regeneration; rerunning after stopping that process passed.
- The development API and Vite proxy returned HTTP 200 with exactly `{"status":"ok"}`. A real HTTP signup returned 201, `/me` 200, wrong password 401, and fan admin-check 403. The migration has no pending changes, Docker PostgreSQL and Redis are healthy, and repeated seeding left one admin among three users, all with scrypt hashes. The temporary smoke-test user was removed afterward, leaving the two seed accounts.
- After stopping the development server and starting `npm run start` with `NODE_ENV=production`, the persisted account logged in (200), `/me` returned 200, an invalid token returned 401, health remained exact, `/login` and `/match/demo` SPA routes returned 200, and an unknown API route returned 404.
- The production signup page was visually inspected at 390px and 1440px browser viewports, with no horizontal document overflow. The login page was also inspected at mobile width.
- A real browser login through the production form showed the fan account, a page reload first showed “Checking session” and then restored the account, and logout returned the header to “Log in”.
- Full and `--omit=dev` npm audit report four high entries in `prisma -> @prisma/config -> deepmerge-ts/effect`. The affected CLI/config modules are not called by HTTP handlers. A Prisma 8 migration would require a separate configuration and adapter change; no forced major upgrade was applied.

### Remaining checks and limits

This was the Phase 2 checkpoint. Prisma advisories remain. JWT logout has no server-side revocation until token expiry, and the auth rate limiter is local to one API instance.

### Next action

The developer subsequently committed Phase 2 as `2ce60ca`; Phase 3 work began on a clean worktree.

## Phase 3 cricket simulation · 2026-12-26

- Added additive Team, Player, Match, MatchCycle, Innings, Ball and batting/bowling statistics tables with foreign keys, counter checks and a unique indexed `(matchId, seq)`. Both development and isolated test databases applied the new migration. The development User count was three before and after migration.
- Seeded fictional Mumbai Mariners and Chennai Comets XIs (22 distinct players) and stable match `demo`. Repeated demo seeding did not reset progress or touch user accounts.
- Added weighted, seedable outcome generation; a pure T20 rules engine; transactional delivery and scorecard updates; a post-commit event hook; match list/detail/history routes; admin-only one-delivery control; and a self-scheduling loop. The existing frontend remains labeled as illustrative preview data.
- Local tests passed: 47 across six files, including 40 deterministic simulated innings, persisted score reconciliation, rollback, concurrent admin requests, auth, cycle transition and scheduler behavior.
- Normal two-second scheduler: nine persisted gaps measured 2,045–2,089 ms, mean 2,068 ms; all were under three seconds. Direct and Vite-proxied health remained exactly `{"status":"ok"}`. API history was ordered.
- API restart resumed after stored sequence 17 with sequence 18. A controlled accelerated match finished cycle 1, produced a result, created cycle 2 and preserved all 47 balls present at that checkpoint. On the next restart, automatic cycle 2 balls continued from sequence 48.
- Running HTTP calls to the simulate endpoint returned 401 anonymously, 403 for a fan and 200 for an admin; the admin request persisted a new cycle 2 delivery. No JWT or database credential was printed.
- Clean `npm ci` passed (491 packages installed). Prisma client generation and migration deployment passed with no pending migration. `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run test` (47 passed) and `npm run build` all passed after the clean install.
- Production `npm run start` served exact health 200, demo match list/detail, and `/match/demo` and `/login` SPA routes (200). An unknown API route returned 404. A synthetic signup returned 201, login 200 and `/me` 200; the synthetic user was removed afterward. The production scheduler advanced the stored sequence from 79 to 81 while the app was running.
- The production homepage was inspected in the browser at 1440×900 and 390×844. Both showed the API-connected indicator and labeled illustrative match previews; neither document overflowed horizontally. The mobile header, bottom navigation and horizontally scrollable fixture strip were visible.
- Full and production-only `npm audit` both report four high findings in `prisma -> @prisma/config -> deepmerge-ts/effect`. npm proposes Prisma 8.0.1, a major upgrade requiring separate migration work. These CLI/config modules are not invoked by HTTP request handlers; no forced upgrade was made. Docker PostgreSQL and Redis were healthy locally.

### Phase 3 remaining checks and limits

At the Phase 3 checkpoint, remote CI had not run on that worktree. Prisma 6 CLI advisories remained. The history API returned all newer records without pagination, and multi-instance scheduler leader election was not implemented. WebSockets and live frontend data integration were still later phases.

### Next action

The developer subsequently committed Phase 3 as `707c622`; Phase 4 began on a clean worktree.

## Phase 4 WebSocket streaming · 2026-12-26

- Attached `ws` to the existing HTTP listener at the exact public `/ws?matchId=<id>&since=<seq>` path. The stream is read-only and unauthenticated; browser Origins, query parameters, match existence and cursors are checked before upgrade. Missing `since` means zero; future cursors return 409.
- Added match-keyed subscriptions, bounded PostgreSQL replay, high-water and buffered replay/live handoff, per-session sequence deduplication, database gap repair, socket output and replay limits, shared ping/pong heartbeat, internal metrics and graceful teardown. Match detail now reads in one repeatable-read transaction for a consistent Phase 5 snapshot cursor.
- Added a native browser transport and `useMatchStream` hook without mounting them in the approved illustrative scoreboard. Vite proxies `/ws`; browser-origin proxy verification initially returned 403 because the local CORS setting omitted `127.0.0.1`. Both loopback origins are now in the example/default configuration and local ignored `.env`. The rerun received `ready` followed by a ball; proxied health remained exactly `{"status":"ok"}`.
- Mocked socket and PostgreSQL-backed integration tests cover upgrade validation, isolation, ordered batched replay, cross-cycle and restart replay, race barriers, delayed/out-of-order publication, gap repair, slow-client cleanup, heartbeats, shutdown, canonical post-commit broadcasting and rollback exclusion. Browser transport tests cover URLs, parsing, deduplication, gaps, cursor reconnect, permanent errors, match changes and lifecycle cleanup.
- The actual 50-client production WebSocket load test observed 20 common normal-cadence deliveries, 1,000 expected and 1,000 received observations, zero missing/duplicates/out-of-order, and no client errors. Receipt latency from persisted ball timestamp on the same machine: minimum 7 ms, mean 10.686 ms, median 10 ms, P95 18 ms, P99 19 ms, maximum 19 ms; 100% were within one second. The 19 sampled inter-ball gaps were 2,026–2,067 ms, mean 2,040.3 ms.
- The actual three-client reconnect test disconnected clients at sequences 431 and 433, verified replay against REST while deliveries continued, restarted the API, then replayed from sequence 436. It checked 15 replayed events with zero missing/duplicates/out-of-order and received live deliveries after both handoffs.
- A clean `npm ci` installed 493 packages; Prisma client generation and migration deployment passed with no pending migration. Final lint, Prettier check, strict typecheck, **64 tests in ten files**, and production build passed. A final production server returned exact health 200, `/match/demo` 200, unknown API route 404, match detail 200, and direct WebSocket `ready` then ball. The unchanged homepage was inspected at 1440×900 and 390×844 with API connected, labeled previews, and no document-wide overflow.
- Full and `--omit=dev` npm audits both report the same four high findings in `prisma -> @prisma/config -> deepmerge-ts/effect`; `ws` added no new finding. npm proposes a breaking Prisma 8.0.1 upgrade, which was not forced. Git diff checks passed; no real secret or generated `dist` was tracked.
- Redis fanout, multi-instance scheduler leadership and live frontend score integration remain later phases. Remote CI for this worktree has not run.

### Phase 4 next action

Review the local result and explicitly approve a Git checkpoint before any commit or push. Phase 5 can then connect the approved scorecard to the existing REST snapshot and WebSocket transport.

## Phase 5 live match frontend · 2026-12-26

- Replaced production illustrative fixtures with real `/api/matches` summaries. Home and directory prefer the stable `demo` match; `/match/:id` loads a shareable detail. The selected card and main match centre use one `useLiveMatch` state and one Phase 4 `MatchStream` connection.
- Initial detail uses a repeatable-read snapshot and connects WebSocket from its `latestSeq`. Each contiguous event immediately applies its authoritative post-ball score and bounded recent feed. Coalesced detail refreshes reconcile player figures, partnership, innings, result and cycle; lagging snapshots are rebased with contiguous newer balls. Old-cycle scores are hidden during a transition rather than shown as current. A previous innings selection is retained through ordinary balls and reset on a new cycle.
- Added backward-compatible current-cycle `inningsScores`, `result` and completed status to real match summaries. Added runtime frontend response validation, factual ball descriptions, scorecard selection, loading/error/empty states, and an explicit stream status. The old production fixture file was removed. Prediction, chat, AI and leaderboard panels remain planned.
- Fixed root production startup: `apps/api/src/production.ts` selects production mode before loading configuration, so `npm run start` serves SPA routes even with a development `.env`. Fixed same-host production browser WebSocket Origin handling while retaining rejection of unconfigured cross-host Origins. Browser testing found a brief scorecard table flicker; the table now remains visible with an updating note during ordinary balls.
- Clean `npm ci` passed after the sandboxed attempt failed with npm's “Exit handler never called”; the retried command with normal network access installed 493 packages. Prisma client generation needed the same network access after the clean install. `db:migrate:deploy` found two committed migrations and no pending changes. Docker PostgreSQL and Redis were healthy.
- A production listener returned health 200 with exactly `{"status":"ok"}`, one real `demo` match, and `/match/demo` HTML 200. The first production run exposed the mode bug above (SPA 404); its corrected rerun passed. Vite and API development processes both started; proxied health and match detail returned 200, and a browser on port 5173 showed a connected stream.
- Browser verification at 360×800, 390×844, 768×1024, 1024×768, 1440×900 and 1920×1080 found no document-wide overflow. The real card and centre both read 95/4 at sequence 679 and 101/4 at sequence 681 without refresh. Mobile navigation, previous innings selection through live deliveries, dark theme and the compact scorecard were checked. Screenshots were inspected in the browser session; no screenshot files were saved.
- An isolated 50 ms test-database browser run exposed request starvation during rollover: canceling each refresh on every new ball left the UI synchronizing indefinitely. The hook now completes one request, queues another and rebases contiguous later balls over a lagging snapshot. The browser then showed cycle reset and new innings scores without refresh. After stopping its viewer server, advancing the same test database from another server and restarting the viewer, browser replay reached sequence 2648 and 107/4 (11.0), matching the detail API. When the viewer stopped, it retained the last score and showed reconnecting/stale state. The normal development database was not altered for this accelerated check.
- Phase 4 rerun: 50 clients, 20 common deliveries, 1,000/1,000 observations, no missing/duplicate/out-of-order events, maximum local latency 55 ms, and maximum sampled cadence 2,080 ms. Three-client API restart replay recovered 15 events with zero missing/duplicate/out-of-order and no errors.
- After the refresh-rebase fix and final display edits, `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run test` (**78 passed across 12 files**) and `npm run build` all passed. A first completed-result test assertion expected two exact text nodes when the centre included additional context; the corrected assertion checks the centre region. The first sandboxed test run could not reach the healthy database; elevated network access resolved it. One test rerun during concurrent workspace checks hit a transient PostgreSQL write conflict; sequential rerun passed. Remote CI has not run on this worktree.
- `npm audit --omit=dev` still reports four high Prisma CLI/config chain entries (`prisma`, `@prisma/config`, `deepmerge-ts`, `effect`); npm's offered fix is a breaking Prisma 8 upgrade. The affected CLI/config modules are not invoked by match HTTP handlers. No forced upgrade was made.

### Phase 5 remaining checks and next action

Phase 5 was subsequently committed as `4d4556d`; Phase 6 implementation proceeded from that checkpoint.

## Phase 6 predictions and realtime leaderboard · 2026-12-26

- Added additive migration `20261226125000_predictions_leaderboard` (`Prediction`, `PredictionBucket`, `PredictionStatus`, uniqueness on `(userId, cycleId, inningsId, over)`, `Ball(inningsId, over)` index, and `CHECK` constraints) and applied it to both `krikbuzz_live` and `krikbuzz_test`.
- Added shared contracts (`PREDICTION_BUCKETS`, `displayOverNumber`, prediction/leaderboard DTOs, and `LeaderboardUpdatedEvent`) and backend modules under `apps/api/src/predictions/` (`scoring.ts`, `serialize.ts`, `service.ts`, `settlement.ts`, `read.ts`, `routes.ts`).
- Integrated `settlePredictionsInTx` atomically into `simulateOne` (with batched `updateMany` per bucket filtered by `PENDING`), settling normal and mid-over innings-ending overs on actual total runs (including extras) and voiding unstarted future overs. Emits `type: "leaderboard"` post-commit only via `events.ts` to live non-replaying WS sockets without touching ball sequence/replay cursor.
- Built reusable frontend prediction and leaderboard components (`PredictionPanel`, `LeaderboardSidebarCard`, `LeaderboardTable`), `predictionApi.ts`, `usePredictions.ts`, `PredictionsPage`, and `LeaderboardPage`; connected `Home.tsx` sidebar and `useLiveMatch` over a single WS connection per page.
- Updated `vitest.config.ts` with `fileParallelism: false` to eliminate cross-file PostgreSQL `Serializable` SSI false conflicts against the shared test DB.
- Quality gates passed: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test` (**92 passed across 15 files**), and `npm run build`.
- Production server smoke checks passed: exact `GET /api/health` (`{"status":"ok"}`), unknown API 404, `/predictions` and `/leaderboard` SPA 200, live eligibility and leaderboard JSON.
- Live two-fan end-to-end smoke check on `demo` (cycle 6, innings 1, over index `10` / Over 11) verified `201`/`201`, duplicate `409 DUPLICATE_PREDICTION`, 6 contiguous WS balls + live `type: "leaderboard"` event, real settlement (`10` pts exact / `3` pts adjacent on `5` runs), leaderboard ranking without emails, and isolated history. Both synthetic smoke users were deleted afterward.
- Realtime regression benchmarks: `ws-load.mjs` observed 50 clients, 20 deliveries (`seq` 993–1012), **1,000/1,000** observations, `0` missing/duplicates/out-of-order, max latency **45 ms**, max cadence **2,094 ms**; `ws-reconnect.mjs` replayed `15` events across restart with `0` errors.
- Dependency audits: full and `--omit=dev` `npm audit` report the same 4 high Prisma 6 CLI/config chain findings (`prisma -> @prisma/config -> deepmerge-ts/effect`); no new advisories were added.
- **Unverified / remaining:** Automated browser verification could not connect to Chrome (`DevToolsActivePort` missing — Chrome remote debugging not enabled), so visual responsive/theme screenshots were not captured. Phase 6 was subsequently committed as `e359351`.

## Phase 7 realtime fan chat and AI moderation · 2026-12-26

- Added additive migration `20261226133500_fan_chat` (`Match.latestChatSeq`, `ChatMessage`, unique `(matchId, seq)`, pagination indexes, FKs, and `CHECK` constraints) and applied it to both `krikbuzz_live` and `krikbuzz_test`.
- Added shared chat constants/contracts (`CHAT_MAX_LENGTH`, `CHAT_RATE_LIMIT_MAX`, `ChatMessageRecord`, `ChatHistoryResponse`, `ChatEvent`) and server-only AI env vars (`AI_PROVIDER`, `GEMINI_API_KEY`, `AI_API_KEY`, `AI_MODERATION_MODEL=gemini-3.5-flash-lite`, `AI_MODERATION_TIMEOUT_MS=5000`).
- Implemented reusable zero-dependency `GeminiClient` (`apps/api/src/ai/gemini.ts`) and strict Zod-validated `GeminiModerationProvider` (`apps/api/src/ai/moderation.ts`) failing closed with `503` on missing key, quota `429`, timeout, or invalid JSON (zero paid fallback).
- Implemented bounded `RollingWindowRateLimiter` (5 attempts / 10s per authenticated user, counting rejections before AI calls) behind a replaceable `ChatRateLimiter` interface, transactional `persistApprovedChatMessage` (dedicated `'krikbuzz-chat'` advisory lock with up to 5 `P2034`/`P2002` retries), `POST /api/matches/:id/chat`, and bounded public `GET /api/matches/:id/chat` (`limit`, `before`, `since`).
- Wired post-commit non-ball `type: "chat"` WebSocket events via `events.ts` and `RealtimeServer` (zero impact on ball `seq` or replay), `useMatchChat` (ID-deduplicated merge, bounded to 200 messages, `since` reconnect recovery, scroll preservation), and `ChatPanel` in the existing match-centre `Chat` tab sharing one WS connection per page.
- Quality gates passed: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test` (**104 passed across 18 files**), and `npm run build`.
- Production smoke test (`p7-live-smoke.mjs`) passed: exact `GET /api/health` (`{"status":"ok"}`), `GET /api/nope` `404`, `GET /match/demo` `200`, `GET /api/matches/demo/chat` `200`, anonymous `POST /chat` `401`; with no `GEMINI_API_KEY`, attempts 1–5 failed closed with `503` (`0` unmoderated rows stored) and attempt 6 returned `429` with `Retry-After: 10`. Synthetic user deleted afterward.
- WebSocket benchmarks: `ws-load.mjs` observed 50 clients, 20 deliveries (`seq` 1571–1590), **1,000/1,000** observations, `0` missing/duplicates/out-of-order, max latency **64 ms**, max cadence **2,090 ms**; `ws-reconnect.mjs` replayed `15` events across restart with `0` errors.
- Dependency audits: full and `--omit=dev` `npm audit` report the same 4 high Prisma 6 CLI/config chain findings; no new advisories were added.
- **Live free-tier Gemini verification (2026-12-26):** Confirmed `gemini-3.5-flash-lite` is available on the free tier (`HTTP 200` in `753 ms`, `.env` ignored by Git, `0` secret matches in web bundle). Live end-to-end checks on `demo` verified Tamil-English acceptance (`201`, `seq 4`), abusive/threat rejection (`422`, `0` rows in DB/WS/history), negative cricket criticism acceptance (`201`, `498 ms`, `seq 5`), live WS broadcast and `since` reconnect recovery (`[4, 5, 6, 7]`), and clean fail-closed `503` on a transient cold-call error (`SAFE_EN`, `3,917 ms`). Added global free-tier `AI_MODERATION_RPM` (default `15`) guard returning `503` + `Retry-After` before calling Gemini and raised `maxOutputTokens` to `128`. Synthetic user/messages cleaned up.
- **Unverified / remaining:** Automated Chrome browser inspection remains blocked (`DevToolsActivePort` missing). Phase 7 was subsequently committed as `cf77a22`.

## Phase 8 AI match intelligence · 2026-12-26

- Added additive migration `20261226141000_ai_match_intelligence` (`AiQuotaUsage`, `BallCommentary`, `InningsSummary`, enums, FKs, unique indexes, and `CHECK` constraints) and applied it to both `krikbuzz_live` and `krikbuzz_test`.
- Extended `GeminiClient` with token usage capture, built `AiQuotaManager` with persistent PostgreSQL Pacific-time daily counters (`PostgresDailyQuotaStore`), priority reservation (`moderation > ask > summary > commentary`, 85% reservation threshold), cooldown on `429`, concurrency cap, and admin-only `GET /api/ai/metrics`.
- Implemented `buildGroundedMatchContext` (`RepeatableRead` snapshot reusing cricket engine math), `AskMatchService` (`POST /api/matches/:id/ask`, Zod fact-ID verification, secret-leak guard, prompt-injection pre-block, cache + in-flight deduplication, explicit factual/refusal fallbacks), async batched `CommentaryWorker` (`GET /api/matches/:id/commentary` + non-ball `type: "commentary"` WS event), and idempotent `InningsSummaryService` (`GET /api/matches/:id/innings/:innings/summary` + non-ball `type: "summary"` WS event).
- Wired `AskMatchPanel` (adaptive suggestions by innings), `CommentaryPanel` (live AI upgrade in-place, deduped by `ballSeq`), and `InningsSummaryCard` into `Home.tsx` and `Pages.tsx` sharing the single `useLiveMatch` WebSocket connection.
- Quality gates passed: `npm run format:check`, `npm run lint` (`0` errors, `0` warnings), `npm run typecheck`, `npm run test` (**114 passed across 20 files**), and `npm run build`.
- Live free-tier Gemini verification (`gemini-3.5-flash-lite`, **4 real API calls, 2,705 tokens, `$0.00`**): `ASK_GROUNDED` (`200`, `1,256 ms`, `source: "ai"`, `referencedFactIds: ["score","top_scorer"]`), `ASK_UNAVAILABLE` (`200`, `2,537 ms`, `source: "refusal"`), `ASK_INJECTION` (`200`, `28 ms`, `0` Gemini calls), batched 2-ball AI commentary (`seq 1925`, `1926`, zero invented details), completed-innings AI summary (`193/3`, 3 exact highlights), and persistent `AiQuotaUsage` across processes. Frontend bundle secret check returned `0` matches.
- WebSocket benchmarks: `ws-load.mjs` observed 50 clients, 20 deliveries (`seq` 1925–1944), **1,000/1,000** observations, `0` missing/duplicates/out-of-order, max latency **43 ms**, max cadence **2,072 ms**; `ws-reconnect.mjs` replayed `15` events across restart with `0` errors.
- Dependency audits: full/`--omit=dev` `npm audit` report the same 4 high Prisma 6 CLI/config chain findings; no new advisories were added.
- **Unverified / limits:** Continuous 24/7 per-ball AI commentary cannot be sustained on free-tier Gemini quotas (graceful factual fallback is labelled explicitly). Automated Chrome browser verification remains blocked (`DevToolsActivePort` missing). Phase 8 was subsequently committed as `fd20b4c`.

## Phase 9 cricket analytics and UI polish · 2026-12-26

- Added shared analytics contracts (`packages/shared/src/index.ts`), pure/DB-backed `apps/api/src/cricket/analytics.ts` (`RepeatableRead` snapshots, bounded 60-entry cache, in-flight dedup, immutable completed-cycle `latestSeq`), and validated `GET /api/matches/:id/analytics?cycle=<n>&innings=<1|2>`. Zero new migrations and zero AI/LLM calls.
- Built zero-dependency accessible SVG charts (`ManhattanChart`, `WormChart`, `RunRateChart`), `BreakdownPanels`, `MatchAnalytics`, `analyticsApi.ts`, and `useMatchAnalytics.ts` (loads only when active, coalesced 1.5 s refresh over single existing WS stream, abort-safe, stale-cycle safe). Replaced the `Analytics` placeholder in `Home.tsx`, added theme-safe chart CSS + `prefers-reduced-motion` support, and added restrained top-3 rank highlights in `LeaderboardCard.tsx`.
- Asset licensing review confirmed `marina-oval.webp` is original (ImageGen, Phase 1.1), the brand mark is an original CSS circle, and icons use `lucide-react` (ISC); zero copied third-party logos or external hotlinks.
- Quality gates passed: `npm run format`, `npm run lint` (`0` errors, `0` warnings), `npm run format:check`, `npm run typecheck`, `npm run test` (**121 passed across 22 files**), `npm run build` (`index-C9irYBr2.js` 368.69 kB / 111.98 kB gzip), and `npm run db:migrate:deploy` (`5` migrations, none pending).
- Diagnosed and fixed a pre-existing 50 ms timestamp flake in `predictions-api.test.ts` (PostgreSQL `CURRENT_TIMESTAMP` records `BEGIN` time rather than lock acquisition order); test now asserts durable post-commit invariants.
- Production smoke check (`AI_COMMENTARY_ENABLED=false`, `AI_SUMMARY_ENABLED=false`): exact `GET /api/health` (`{"status":"ok"}`), `GET /api/nope` `404`, `GET /match/demo` `200`, analytics `400`/`404` validation, live `demo` cycle 10 analytics `200` (`scoringTotal: 143 === score.runs`, 14 overs, 3 phases, 5 partnerships, 4 FOW), and `0` secret matches in `apps/web/dist/assets/*.js`.
- WebSocket benchmarks: `ws-load.mjs` observed 50 clients, 20 deliveries (`seq` 2044–2063), **1,000/1,000** observations, `0` missing/duplicates/out-of-order, max latency **31 ms** (mean 18.78 ms, P95 27 ms, P99 30 ms), max cadence **2,078 ms**; `ws-reconnect.mjs` replayed `15` events across restart with `0` errors.
- Dependency audits: full/`--omit=dev` `npm audit` report the same 4 high Prisma 6 CLI/config chain findings; zero new advisories (no new packages added).
- **Unverified / remaining:** Automated Chrome browser inspection remains blocked (`DevToolsActivePort` missing); no screenshots were saved. Phase 9 was subsequently committed as `87ad2a4`.

## Phase 10 bonus features, distributed scaling, and AI optimization · 2026-12-27

- Added `ioredis` and `web-push` (`@types/web-push`) in `@krikbuzz/api` (**0** new advisories); **0** new frontend dependencies.
- Added additive migration `20261227043000_push_subscriptions` (`PushSubscription`, `PushDeliveryLog`, unique/FK/CHECK constraints) applied cleanly to both `krikbuzz_live` and `krikbuzz_test` (6 migrations total).
- Implemented Redis `cmd`/`pub`/`sub` manager with 4 atomic Lua scripts, `DistributedEventBus` (`WeakSet` origin tracking, clean wire payloads), `RedisLeaderLock` with automatic failover, `RedisRollingRateLimiter` (auth, chat 5/10s combined, chat provider RPM, Ask, push), `RedisAiCoordinator` (RPM, cooldown, expiring concurrency slots, `claimJob` dedup), `GET /api/ready`, compact `comm-v2` pipe-delimited commentary batching, and `apps/api/scripts/start-two-instances.mjs`.
- Implemented installable PWA (`manifest.webmanifest`, 3 original PNG icons, unified production-only `sw.js` with `no-cache` header), bounded IndexedDB offline scorecard cache (`offlineScorecard.ts`), Voice Ask (`useVoiceAsk.ts`, `en-IN` default + optional `speechSynthesis`), and standard VAPID Web Push wicket alerts (`push/service.ts`, `push/routes.ts`, SSRF allowlist, `404`/`410` cleanup, `WicketAlertButton.tsx`).
- Fixed live Node 22 ESM catch: `import * as webpush from "web-push"` in `push/service.ts`. Fixed `WicketAlertButton` missing `AuthContext` safety and ensured `useLiveMatch` skips offline fallback on HTTP 4xx errors.
- Quality gates passed: `npm run format`, `npm run lint` (`0` errors, `0` warnings), `npm run format:check`, `npm run typecheck`, `npm run test` (**24 files, 132/132 tests passed**), `npm run build` (`index-Dk-NfTnd.js` 380.28 kB / 115.55 kB gzip), `npm run db:migrate:deploy` (`6` migrations, none pending), and `0` secret matches in `apps/web/dist/assets/*.js` and `sw.js`.
- Two-instance live verification (`api-1` `:4000` standby, `api-2` `:4001` active leader): exact `GET /api/health` on both, `sw.js` `no-cache`, `manifest.webmanifest` `200`, cross-instance JWT (`200`), cross-instance A→B reconnect (`seq 2207` → replayed `[2208, 2209]` → live `[2210]`). Synthetic smoke user and `krikbuzz:bench:*` keys cleaned up afterward.
- Two-instance 50-client benchmark (`ws-distributed-load.mjs`): 25 on `:4000` + 25 on `:4001`, 20 deliveries (`seq` 2238–2257), **1,000/1,000** observations, `0` missing/duplicates/out-of-order, latency min `13 ms` / mean `27.057 ms` / median `20 ms` / P95 `57 ms` / P99 `62 ms` / max **`62 ms`** (100% ≤ 1,000 ms), cadence min `2,034 ms` / max **`2,095 ms`** / mean `2,064.16 ms`.
- Real leader failover: terminated `api-2` (`:4001`) at `seq 2264`; standby `api-1` (`:4000`) became leader in **`133 ms`** and committed `seq 2265` in **`1,676 ms`** with zero gaps/resets.
- Single-instance reconnect regression (`ws-reconnect.mjs`): 3 clients, `15` replayed events, `0` errors (`afterRestartLatest: 2279`).
- Dependency audits: full/`--omit=dev` `npm audit` report the same 4 high pre-existing Prisma 6 CLI/config advisories; zero new advisories.
- **Unverified / remaining:** Automated Chrome inspection (`DevToolsActivePort` missing), real microphone recognition, and real OS push delivery remain manual browser checks. Phase 10 was committed as `e783f78`, followed by CI Redis fix `a1c442a`.

## Phase 11 final testing, security, and Accio compliance audit · 2026-12-27

- Clean worktree started at `a1c442a`. Fixed two audit findings: tightened `matchIdSchema` in `apps/api/src/predictions/routes.ts` to `/^[A-Za-z0-9_-]{1,32}$/` (P1 consistency) and removed the stale comment / duplicate `REDIS_URL` in `.env.example` (P2).
- Static security & secret scans passed: zero `dangerouslySetInnerHTML`/`innerHTML`/`eval()`/`queryRawUnsafe`/`executeRawUnsafe`, 100% parameterized Prisma SQL, `.env` untracked, only `VITE_API_BASE_URL` exposed to Vite, zero real secrets in tracked files, Git history (`AIzaSy` matched only fake test fixture in `ai-intelligence.test.ts:241`), or `apps/web/dist/assets/*.js` and `sw.js`.
- Clean reproducibility passed: `npm ci` (512 pkgs), `db:generate`, `db:migrate:deploy` (`6` migrations, none pending), `db:seed:demo` idempotent, `lint` (`0`/`0`), `format:check`, `typecheck`, `test` (**24 files, 132/132 tests passed**), `build` (`index-Dk-NfTnd.js` 380.28 kB / 115.55 kB gzip), and `git diff --check`.
- Live two-instance HTTP/security/contract audit (`AI_PROVIDER=disabled`, **`0` Gemini calls**): exact `GET /api/health` (`{"status":"ok"}`), Helmet headers (`x-powered-by` off, `nosniff`), leader exclusivity, SPA routes `200`, API `404`, sanitized malformed JSON `400`, privilege escalation `400`, cross-instance JWT, tampered JWT `401`, RBAC `401`/`403`, 2,628 strictly increasing balls, analytics scoring sum === `score.runs`, `bad$id` `400`, leaderboard privacy (no emails/hashes), prompt-injection refusal, cross-instance chat rate limit `[503,503,503,503,503,429]`, and WS invalid Origin `403`. Synthetic smoke user & `krikbuzz:p11:*` keys cleaned up afterward.
- Redis outage fail-closed probe (`127.0.0.1:6399`, zero disruption to Docker Redis): `redisReady: false`, `tryAcquire(): false`, `renew(): false`, `rateLimitDecision: { allowed: false, retryAfterSeconds: 5 }` in `8 ms`.
- Benchmarks: distributed `ws-distributed-load.mjs` (**50 clients** `25+25`, `seq` 2630–2649, **1,000/1,000**, `0` missing/dup/ooo, max **`41 ms`**, max cadence **`2,073 ms`**); real leader failover (`api-1` killed at `seq 2655` → `api-2` leader in **`87 ms`**, next ball in **`1,344 ms`**); single-instance `ws-load.mjs` (**50 clients**, `seq` 2665–2684, **1,000/1,000**, `0` missing/dup/ooo, max **`35 ms`**, max cadence **`2,059 ms`**); `ws-reconnect.mjs` (`3` clients, `15` replayed, `0` errors).
- Developer-approved status disclosures preserved: Voice Ask manually verified by developer; Offline PWA partial (app shell loads offline, full reload does not restore cached scorecard); Wicket push OS delivery unverified; AI commentary limited by free-tier quota (`~1.9%` theoretical 24/7 coverage); 4 pre-existing high Prisma 6 CLI advisories remain documented.
- Created `docs/ACCIO_COMPLIANCE.md` and `docs/PHASE_11_WALKTHROUGH.md`. Phase 11 was committed as `aac5fe7`.

## Phase 12.1 cloud deployment preparation · 2026-12-27

- Clean worktree started at `aac5fe7`. Updated `apps/api/src/server.ts` to bind explicitly to `0.0.0.0` (respecting Render `PORT`).
- Created `render.yaml` Blueprint (single free Node.js 22 web service, `npm ci --include=dev && npm run build`, `node apps/api/dist/production.js`, `/api/health`, `REDIS_ENABLED=false` default, `sync: false` for secrets, no auto-created paid DB/Redis).
- Created `docs/DEPLOYMENT.md` covering Supabase Session Pooler (`port 5432`, IPv4, `?sslmode=require&connection_limit=5`, no `DIRECT_URL` required), one-time `db:migrate:deploy`, safe demo seeding (never `db:seed` in production), full env-var table, Upstash `rediss://` compatibility + ~`130k–175k` cmd/day estimate, measured PostgreSQL storage growth (`Ball` ~`455 B/row`, `BallCommentary` ~`704 B/row`, 24/7 ~`22–52 MB/day`), free Render sleep/cold-start risk, post-deploy verification, and troubleshooting.

## Phase 12.3 Supabase initialization & Phase 12.5 cloud verification · 2026-12-27

- **Supabase Tokyo (PG 17.12, Session Pooler `5432`):** All 6 committed Prisma migrations applied cleanly (`Database schema is up to date!`), `seed-demo.ts` verified idempotent twice (`demo`, `2` teams, `22` players, `0` users, `11 MB` initial).
- **Live Render deployment:** https://krikbuzz-live-eohu.onrender.com (commit `f450a00`, Singapore Free Node 22, `REDIS_ENABLED=false`).
- **Endpoint/auth/RBAC:** Exact `GET /api/health` (`{"status":"ok"}`, `813 ms`), SPA routes `200`, API `404`, analytics `141 === 141`, commentary (`ai: 4`, `factual: 11`). Created disposable fan `Accio Evaluator` (credentials in Git-ignored `.env.evaluator.local`); signup `201`, login `200`, wrong password `401`, `/me` `200`, anon/fan `/simulate` `401`/`403`.
- **Predictions & live AI:** Prediction `201` (Over 17), duplicate `409 DUPLICATE_PREDICTION`, automatic settlement confirmed (`Accio Evaluator` Rank #2, `3` pts adjacent, no email leaks). Safe chat `201` (`2,339 ms`), abusive chat `422` (`1,319 ms`), grounded Ask `200` (`source: "ai"`, `asOfSeq: 104`), prompt-injection refusal `200` (`source: "refusal"`).
- **Public WSS & 50-client benchmark (`SIMULATION_INTERVAL_MS=2000`):** Valid Origin `101`, evil Origin `403`. 50 clients, `20` deliveries (`seq 150–169`), **1,000/1,000**, `0` missing/dup/ooo, `0` errors, reconnect replay `[168, 169]` before `ready`. Latency (clock-clamped): min `0`, mean `25.48`, P95 `0`, P99 `790`, max `2,384 ms` (`99%` ≤ `1 s`). Cross-region cadence: `3,230–3,457 ms` (mean `3,289.05 ms`).
- **Tuned cloud 50-client WSS benchmark (`SIMULATION_INTERVAL_MS=1200`, `ws-cloud-bench.mjs`):** `seq 366–385`, `20` deliveries, **1,000/1,000**, `0` missing, `0` duplicates, `0` out-of-order, `0` errors, `0` unexpected closes.
  - Cadence (**3-second target MET**): min `2,433 ms`, mean **`2,562.42 ms`**, max **`2,914 ms`**.
  - Offset-adjusted latency (**strict 1-second target NOT fully met**): median `699 ms`, mean `1,083.21 ms`, P95 `3,746 ms`, P99 `6,907 ms`, max `8,576 ms`.
  - Clock-independent fanout spread: median **`14 ms`**, P95 `5,073 ms`, max `6,622 ms`.
- **Local benchmarks preserved separately:** Single-instance (`50` clients, `1,000/1,000`, max `35 ms`, max cadence `2,059 ms`); two-instance Redis (`25+25` clients, `1,000/1,000`, max `41 ms`, max cadence `2,073 ms`, failover `1,344 ms`).
- **Cloud DB stats:** `12 MB`, `149` balls, `148` commentaries, `1` summary, `2` predictions, `2` chats, `2` users, `40` Gemini calls (`10,670` tokens, `$0.00`).
- **Remaining manual note:** Automated Chrome inspection remains blocked (`DevToolsActivePort` missing); developer already manually confirmed live website and Voice Ask. Ready for final Accio submission after developer review.
