# Accio Round 2 Compliance Audit — Krikbuzz Live

> **Audit date:** 2026-12-27 · **Starting checkpoint:** `a1c442a` · **Status legend:** `Verified`, `Implemented but not fully verified`, `Partially compliant`, `Not implemented`, `Pending deployment verification`.
> This matrix documents factual implementation and verification evidence without inventing awarded marks.

## 1. Authentication & Authorization (10 points)

| Requirement                       | Implementation                                                          | Endpoint / Contract                                   | Evidence                                                                                          | Status   |
| --------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------- |
| Salted password hashing (no text) | `apps/api/src/lib/password.ts` (`scrypt`, `N=16384`, 16B salt)          | `POST /api/auth/signup`, `POST /api/auth/login`       | `auth.test.ts` (8/8 passed); live check confirmed no `passwordHash` in responses                  | Verified |
| Unique normalized email + JWTs    | `apps/api/src/routes/auth.ts`, `apps/api/src/lib/token.ts` (HS256, 12h) | `GET /api/auth/me`                                    | `auth.test.ts`; live cross-instance JWT (`:4000` signup → `:4001` login/me); tampered JWT → `401` | Verified |
| Privilege escalation prevention   | `z.strictObject` signup schema forces `Role.FAN`; DB role checked live  | `POST /api/auth/signup`, `POST /api/matches/:id/sim*` | Live `role: "admin"` signup → `400`; anon simulate → `401`; fan simulate → `403`                  | Verified |
| Rate limiting on auth             | `express-rate-limit` (single) / `RedisRollingRateLimiter` (distributed) | `POST /api/auth/signup`, `/login`                     | `distributed-and-push.test.ts`; fail-closed on Redis outage (`p11-redis-outage.mjs`)              | Verified |
| Logout revocation note            | Stateless HS256 JWT cleared from browser `sessionStorage` on logout     | —                                                     | Documented known limitation (valid until 12h expiry unless secret rotated/user deleted)           | Verified |

## 2. Live Cricket Scoreboard (12 points)

| Requirement                        | Implementation                                                        | Endpoint / Contract              | Evidence                                                                                                             | Status   |
| ---------------------------------- | --------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------- |
| Always-live cycling T20 demo match | `apps/api/src/cricket/{demo,rules,outcomes,service,scheduler}.ts`     | `GET /api/matches`, `/:id`       | 2,698+ continuous balls persisted; `cricket-rules.test.ts` (16/16), `cricket-api.test.ts` (8/8), `db:seed:demo` OK   | Verified |
| Legal-ball arithmetic & extras     | `formatOvers`, `perOverRate`, `perHundredRate` (integer `legalBalls`) | `GET /api/matches/:id`           | Wides, no-balls, free hits, strike rotation, 4-over cap, chase/all-out verified across 40 simulated innings in tests | Verified |
| Real-time scoreboard & scorecard   | `apps/web/src/hooks/useLiveMatch.ts`, `apps/web/src/pages/Home.tsx`   | `GET /api/matches/:id` + `/ws`   | `App.test.tsx` (11/11), `useLiveMatch.test.tsx` (7/7), live analytics sum === `score.runs`                           | Verified |
| Analytics (extra polish)           | `apps/api/src/cricket/analytics.ts`, `components/analytics/*.tsx`     | `GET /api/matches/:id/analytics` | `cricket-analytics.test.ts` (4/4), `analytics.test.tsx` (3/3); zero AI quota used                                    | Verified |

## 3. Realtime WebSocket Streaming (20 points)

| Requirement                          | Implementation                                               | Endpoint / Contract                    | Evidence                                                                                                               | Status   |
| ------------------------------------ | ------------------------------------------------------------ | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------- |
| Canonical increasing ball events     | `apps/api/src/realtime/{server,session,store}.ts`            | `WS /ws?matchId=demo&since=<seq>`      | Single-instance `ws-load.mjs`: 50 clients, 1,000/1,000, 0 missing/dup/ooo, max **`35 ms`**, max cadence **`2,059 ms`** | Verified |
| Ordered PostgreSQL replay & recovery | `ClientSession` high-water + replay buffer + gap recovery    | `GET /api/matches/:id/balls?since=...` | `ws-reconnect.mjs`: 3 clients, 15 replayed, 0 errors; live A→B cross-instance reconnect passed                         | Verified |
| Two-instance Redis Pub/Sub fanout    | `apps/api/src/cricket/distributedBus.ts`, `lib/redis.ts`     | `WS /ws` on `:4000` & `:4001`          | `ws-distributed-load.mjs`: 25+25 clients, 1,000/1,000, 0 missing/dup/ooo, max **`41 ms`**, max cadence **`2,073 ms`**  | Verified |
| Leader election & failover           | `apps/api/src/cricket/leaderLock.ts`, `cricket/scheduler.ts` | `GET /api/ready`                       | Real kill of `api-1` at `seq 2655` → `api-2` leader in **`87 ms`**, next ball in **`1,344 ms`**, 0 gaps/resets         | Verified |
| Origin validation & backpressure     | `RealtimeServer.accept`, `WS_*` limits, ping/pong heartbeat  | `WS /ws`                               | Live evil `Origin: https://evil.example.com` → HTTP `403`; `realtime.test.ts` (13/13)                                  | Verified |

## 4. Predictions & Live Leaderboard (15 points)

| Requirement                             | Implementation                                                    | Endpoint / Contract                  | Evidence                                                                                                        | Status   |
| --------------------------------------- | ----------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------- | -------- |
| Exact buckets `0-5`, `6-10`, `11+`      | `apps/api/src/predictions/{scoring,service,settlement,routes}.ts` | `POST /api/matches/:id/predictions`  | `predictions-scoring.test.ts` (3/3), `predictions-api.test.ts` (6/6); live invalid bucket → `400`, anon → `401` | Verified |
| Atomic lock & race protection           | Shared `pg_advisory_xact_lock('krikbuzz-live', matchId)`          | `POST /api/matches/:id/predictions`  | Legal/wide/no-ball lock tested; concurrent submission + simulation invariant test passed                        | Verified |
| Idempotent settlement & voiding         | `settlePredictionsInTx` inside `simulateOne` (`PENDING` filter)   | Post-commit `type: "leaderboard"` WS | Exact `10` pts, adjacent `3` pts, miss `0` pts, partial over, voided future overs, cycle isolation all pass     | Verified |
| Public leaderboard without private data | `apps/api/src/predictions/read.ts` (`Prisma.sql` `RANK()`)        | `GET /api/matches/:id/leaderboard`   | Live response checked: zero `@` emails or `passwordHash`; invalid `matchId` (`bad$id`) tightened to `400`       | Verified |

## 5. Fan Chat & AI Moderation (10 points)

| Requirement                               | Implementation                                                            | Endpoint / Contract          | Evidence                                                                                                            | Status   |
| ----------------------------------------- | ------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------- |
| Authenticated chat + plain-text render    | `apps/api/src/chat/{service,routes}.ts`, `ChatPanel.tsx`                  | `POST /api/matches/:id/chat` | `chat-api.test.ts` (5/5), `chat.test.tsx` (4/4); zero `dangerouslySetInnerHTML`                                     | Verified |
| 5 attempts / 10s rolling rate limit       | `RollingWindowRateLimiter` / `RedisRollingRateLimiter` (Lua)              | `POST /api/matches/:id/chat` | Live alternating A+B test returned `[503, 503, 503, 503, 503, 429]` across both instances combined                  | Verified |
| AI moderation (`422` reject, fail-closed) | `apps/api/src/ai/moderation.ts` (free-tier Gemini, `maxOutputTokens=128`) | `POST /api/matches/:id/chat` | Mocked `chat-moderation.test.ts` (3/3) + Phase 7 live Gemini check (Tamil-English `201`, abusive `422`, `0` stored) | Verified |

## 6. AI-Powered Features (18 points)

| Requirement                            | Implementation                                            | Endpoint / Contract                                 | Evidence                                                                                                      | Status              |
| -------------------------------------- | --------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------- |
| Grounded Ask the Match                 | `apps/api/src/ai/{context,ask,routes}.ts`                 | `POST /api/matches/:id/ask` → `{ answer, ... }`     | `ai-intelligence.test.ts` (5/5), Phase 8 live Gemini verified; live `score` factual fallback `asOfSeq: 2628`  | Verified            |
| Prompt-injection & secret-leak guard   | Pre-provider regex block + Zod `referencedFactIds` check  | `POST /api/matches/:id/ask`                         | Live injection request returned `200`, `source: "refusal"`, zero API keys leaked, `0` Gemini calls            | Verified            |
| Completed-innings summaries            | `apps/api/src/ai/summary.ts` (idempotent, 3 highlights)   | `GET /api/matches/:id/innings/:innings/summary`     | `ai-intelligence.test.ts` + Phase 8 live Gemini verified                                                      | Verified            |
| AI ball-by-ball commentary (free tier) | `apps/api/src/ai/commentary.ts` (`comm-v2` pipe batching) | `GET /api/matches/:id/commentary` + WS `commentary` | Cloud verified `ai: 4`, `factual: 11` in latest 15; free tier covers **~1.9%** of 24/7 `2 s` play (`RPD=200`) | Partially compliant |

## 7. Engineering Quality (15 points)

| Requirement                       | Evidence                                                                                                                                                                 | Status                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| Exact `GET /api/health` contract  | Returns exact `{"status":"ok"}` (`200`) on both single and distributed instances                                                                                         | Verified                           |
| Clean install, lint, types, build | `npm ci` (512 pkgs), `db:generate`, `db:migrate:deploy` (6), `lint` (0/0), `format:check`, `typecheck`, `test` (132/132), `build`                                        | Verified                           |
| Security & secret hygiene         | Helmet headers, `x-powered-by` off, 100% parameterized Prisma SQL, 0 tracked secrets, 0 secrets in web bundle/`sw.js`                                                    | Verified                           |
| Dependency advisories             | 4 pre-existing high advisories in `prisma@6.19.3 -> @prisma/config@6.19.3 -> deepmerge-ts@7.1.5 / effect@3.21.0` (CLI chain)                                             | Implemented but not fully verified |
| GitHub Actions CI                 | Node 22 + PostgreSQL 16 + Redis 7 + healthchecks + `AI_PROVIDER: disabled`; remote run confirmation after push                                                           | Pending deployment verification    |
| Live cloud URL                    | Live at https://krikbuzz-live-eohu.onrender.com (Render Singapore + Supabase Tokyo; `REDIS_ENABLED=false`, 50-client WSS **1,000/1,000**, mean cloud cadence `3,289 ms`) | Verified                           |

## 8. Optional Bonus Features (up to 30 additional points)

| Feature                   | Implementation                                                    | Honest verification status                                                                                           | Status                             |
| ------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Voice Ask the Match       | `apps/web/src/hooks/useVoiceAsk.ts`, `AskMatchPanel.tsx`          | Automated mocked tests pass **and actual browser voice input manually verified by developer**                        | Verified                           |
| Offline PWA scorecard     | `manifest.webmanifest`, `public/sw.js`, `lib/offlineScorecard.ts` | SW registers & app shell loads offline; already-open tab keeps score; **full offline reload does not restore cache** | Partially compliant                |
| Wicket push notifications | `apps/api/src/push/{service,routes}.ts`, `WicketAlertButton.tsx`  | DB migration, SSRF allowlist, Redis+DB dedup, `410` cleanup tested with mocks; **actual OS delivery unverified**     | Implemented but not fully verified |
