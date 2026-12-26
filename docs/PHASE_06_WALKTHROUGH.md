# Phase 6 walkthrough: predictions and realtime leaderboard

Krikbuzz Live now provides persistent, server-authoritative over predictions, automatic atomic settlement, private prediction history, and a live-updating cumulative fan leaderboard. No real-money betting, odds, or payments exist.

## Important files

| File                                                                                                  | Responsibility                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/index.ts`                                                                        | Prediction/leaderboard types, `PREDICTION_BUCKETS`, `displayOverNumber`, and `LeaderboardUpdatedEvent`.                                                             |
| `apps/api/prisma/schema.prisma` and `migrations/20261226125000_predictions_leaderboard/migration.sql` | `Prediction` table, enums, uniqueness per `(userId, cycleId, inningsId, over)`, indexes, `Ball(inningsId, over)` index, and `CHECK` constraints.                    |
| `apps/api/src/predictions/scoring.ts`                                                                 | Pure `bucketForRuns` and `scorePrediction` helpers (10 exact, 3 adjacent, 0 otherwise).                                                                             |
| `apps/api/src/predictions/serialize.ts`                                                               | Maps Prisma enums/rows to public contracts with `displayOver` and derived `locked` state.                                                                           |
| `apps/api/src/predictions/service.ts`                                                                 | `getPredictionEligibility` and atomic advisory-locked `submitPrediction`.                                                                                           |
| `apps/api/src/predictions/settlement.ts`                                                              | Idempotent batched `settlePredictionsInTx` (called inside `simulateOne`) and standalone `settleCompletedOver`.                                                      |
| `apps/api/src/predictions/read.ts`                                                                    | Cumulative `RANK()` leaderboard aggregation and private bounded prediction history.                                                                                 |
| `apps/api/src/predictions/routes.ts`                                                                  | `POST /api/matches/:id/predictions`, `GET /api/matches/:id/predictions/eligibility`, `GET /api/matches/:id/predictions/me`, and `GET /api/matches/:id/leaderboard`. |
| `apps/api/src/cricket/service.ts` and `events.ts`                                                     | Runs settlement inside the ball commit transaction and emits `LeaderboardUpdatedEvent` only after commit.                                                           |
| `apps/api/src/realtime/server.ts` and `session.ts`                                                    | Broadcasts `type: "leaderboard"` to live sockets without touching the ball buffer or replay cursor.                                                                 |
| `apps/web/src/lib/predictionApi.ts` and `hooks/usePredictions.ts`                                     | Validated REST client, coarse refresh triggers, stale-cycle guard, cancellation and duplicate-submit guard.                                                         |
| `apps/web/src/components/cricket/PredictionPanel.tsx` and `LeaderboardCard.tsx`                       | Reusable sidebar and full-page prediction/leaderboard components.                                                                                                   |
| `apps/web/src/pages/PredictionsPage.tsx` and `LeaderboardPage.tsx`                                    | Dedicated `/predictions` and `/leaderboard` routes sharing `useLiveMatch`.                                                                                          |

## Exact API contracts and over indexing

- `POST /api/matches/:id/predictions` (Bearer **fan** token; anonymous `401`, admin `403`):
  Body `{ "innings": 2, "over": 15, "bucket": "6-10" }` (optional `"cycle"` guards against stale cycle transitions when sent by our UI, never mandatory for external callers). Buckets are strictly `"0-5"`, `"6-10"`, `"11+"`. Returns `201 { prediction }`.
- `GET /api/matches/:id/leaderboard?limit=25` (public; optional Bearer token attaches `currentUserEntry` when outside top limit):
  Returns `{ matchId, scope: "match_cumulative", entries, currentUserEntry, updatedAt }`.
- `GET /api/matches/:id/predictions/eligibility` (public; optional Bearer token attaches `existingPrediction`).
- `GET /api/matches/:id/predictions/me?limit=30` (Bearer token required): returns only the caller's predictions.

**Over indexing convention:** The backend, database, scoring engine, and API use zero-based `Ball.over` values (`0..19`). Only fan-facing UI converts via `displayOverNumber(over)` (`0` → Over `1`, `19` → Over `20`). Because `demo` cycles endlessly under one match ID, every prediction links to `matchId`, `cycleId`, `inningsId`, and `over`.

## Flows

### Prediction submission

```mermaid
sequenceDiagram
  participant Fan as React UI
  participant API as Prediction route
  participant DB as PostgreSQL
  Fan->>API: POST /api/matches/:id/predictions {innings,over,bucket,cycle?}
  API->>API: Verify JWT + Role.FAN + Zod body
  API->>DB: Begin Serializable tx + pg_advisory_xact_lock(matchId)
  API->>DB: Check cycle, innings, over >= currentOver, no Ball in over, no duplicate
  DB-->>API: Commit Prediction (PENDING)
  API-->>Fan: 201 {prediction}
```

### Prediction vs simulator concurrency

```mermaid
sequenceDiagram
  participant Fan as Prediction tx
  participant Lock as pg_advisory_xact_lock(matchId)
  participant Sim as simulateOne tx
  par Concurrent arrival
    Fan->>Lock: Request match lock
  and
    Sim->>Lock: Request match lock
  end
  Lock-->>Sim: Acquires lock first
  Sim->>Sim: Insert Ball (legal, wide, or no-ball) and commit
  Lock-->>Fan: Acquires lock after commit
  Fan->>Fan: Sees committed Ball for over -> 409 OVER_LOCKED
```

### Over completion and settlement

```mermaid
sequenceDiagram
  participant Sim as simulateOne
  participant DB as PostgreSQL
  participant Settle as settlePredictionsInTx
  participant Pub as events.ts
  Sim->>DB: Insert completing Ball
  Sim->>Settle: overComplete or inningsComplete?
  Settle->>DB: Aggregate SUM(runs) incl. wides & no-balls
  Settle->>DB: Batched updateMany per bucket (status = PENDING)
  opt inningsComplete
    Settle->>DB: Void PENDING predictions where over > currentOver
  end
  DB-->>Sim: Commit Ball + Settlement atomically
  Sim->>Pub: publishCommittedBall + publishLeaderboardUpdated
```

### Leaderboard realtime update

```mermaid
sequenceDiagram
  participant Pub as events.ts
  participant WS as RealtimeServer
  participant Fan as Browser MatchStream
  participant API as GET leaderboard / predictions
  Pub->>WS: LeaderboardUpdatedEvent
  WS->>Fan: JSON {type:"leaderboard",...} (live sockets only, cursor unchanged)
  Fan->>API: Refresh authoritative leaderboard & user predictions
  API-->>Fan: Updated RANK() rows & settled points
```

## Design decisions and edge cases

- **Wide/no-ball locking:** Eligibility and submission check whether _any_ `Ball` row exists for `(inningsId, over)`. A wide or no-ball commits a row and locks the over even when `legalBalls` has not incremented.
- **Extras in scoring:** `actualRuns` sums `Ball.runs` (`batterRuns + extras`) across all deliveries in the over, not just six legal balls.
- **Partial overs and future overs:** A started over that ends mid-over (all-out or chase completed) settles using its actual total runs. Unstarted future overs (`over > completedOver`) are marked `VOID` with `settledAt` set and no points awarded.
- **Idempotency & durability:** Settlement runs inside `simulateOne`'s transaction and updates only rows matching `status = 'PENDING'`. Reprocessing or crashing never double-scores.
- **Ranking and scope:** Cumulative across all completed and active cycles for the match (`scope: "match_cumulative"`). Equal `(totalPoints, correctPredictions)` share a `RANK()`, with deterministic display order `name ASC, userId ASC`. Only public `userId`, `name`, and aggregates are returned — never emails or password hashes.
- **Invalidation vs snapshot on WS:** Broadcasting a compact `type: "leaderboard"` invalidation avoids issuing a database aggregation per connected client during settlement, keeps WS payloads constant-size, and never alters the monotonic ball `seq` or replay cursor. On reconnect, `useLiveMatch` bumps `leaderboardVersion` so clients recover durable state from REST.

## Verification record (2026-12-26)

- **Migrations:** Applied `20261226125000_predictions_leaderboard` cleanly to both `krikbuzz_live` and `krikbuzz_test`.
- **Quality gates:** `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test` (**92 passed across 15 files**), and `npm run build` passed. `vitest.config.ts` now sets `fileParallelism: false` to prevent cross-file PostgreSQL `Serializable` SSI false conflicts on the shared test database.
- **Production smoke check:** `GET /api/health` returned exact `{"status":"ok"}`, unknown API route returned `404`, `/predictions` and `/leaderboard` served the built SPA (`200`), eligibility and leaderboard endpoints returned live PostgreSQL data.
- **Live two-fan settlement smoke test:** On `demo` cycle 6, innings 1, over index `10` (Over 11), two fans submitted (`201`/`201`), duplicate returned `409 DUPLICATE_PREDICTION`, WS delivered 6 contiguous balls through `seq 1033` followed by `type: "leaderboard"`, Fan B scored `10` pts (exact `0-5` vs `5` runs) and Fan A scored `3` pts (adjacent `6-10` vs `5` runs), leaderboard ranked `#1` / `#2` without emails, and both synthetic accounts were deleted afterward.
- **WebSocket benchmarks:**
  - `ws-load.mjs`: 50 clients, 20 deliveries (`seq` 993–1012), **1,000/1,000** observations, `0` missing/duplicates/out-of-order, latency min `8` / mean `18.676` / P95 `42` / P99 `44` / **max `45` ms**, cadence min `2030` / mean `2050.7` / **max `2094` ms**.
  - `ws-reconnect.mjs`: 3 clients, `15` replayed events across restart, `0` missing/duplicates/out-of-order, `0` errors.
- **Audits:** Full and `--omit=dev` `npm audit` report the same 4 high advisories in the Prisma 6 CLI/config chain (`prisma -> @prisma/config -> deepmerge-ts/effect`); no new advisories were added.
- **Browser verification limit:** Automated Chrome inspection could not connect because remote debugging (`DevToolsActivePort`) was not enabled in Chrome. No screenshots were saved.

## 20 interview questions

1. **How does a fan submit a prediction?** `PredictionPanel` calls `usePredictions.submit`, which posts `{ innings, over, bucket, cycle }` through `useAuth().request` to `POST /api/matches/:id/predictions`.
2. **Why is authentication required?** Points and leaderboard rankings belong to verified fan accounts; the server derives `userId` strictly from the verified JWT and DB user row.
3. **Why does the server enforce the over lock?** Client clocks and timers can be manipulated or lag behind reality; only PostgreSQL knows whether the first delivery has committed.
4. **How are duplicate predictions prevented?** Both an application check inside the transaction and a PostgreSQL unique constraint on `(userId, cycleId, inningsId, over)` reject duplicates with `409 DUPLICATE_PREDICTION`.
5. **What happens if two requests arrive simultaneously?** The match advisory lock serializes them; the first inserts and commits, and the second sees the existing row (or hits `P2002`) and returns `409`.
6. **What happens if the simulator starts an over during submission?** Both `simulateOne` and `submitPrediction` lock the same `matchId` advisory lock. Whichever runs first wins cleanly; if the ball commits first, submission returns `409 OVER_LOCKED`.
7. **Why reuse PostgreSQL advisory locks?** It works across connections and multiple API processes without requiring a separate Redis lock manager in Phase 6.
8. **Why must predictions include a match cycle?** `demo` keeps one public match ID across repeating games; keying on `cycleId` keeps cycle 1 picks isolated from cycle 2.
9. **How are wides and no-balls counted?** Both insert a `Ball` row with `runs = batterRuns + extras`, so they both lock the over immediately and contribute to `SUM(runs)`.
10. **How are points calculated?** Pure `scorePrediction` compares bucket indices in `["0-5", "6-10", "11+"]`: distance `0` → `10`, distance `1` → `3`, distance `2` → `0`.
11. **What happens if an innings ends mid-over?** `settlePredictionsInTx` runs on `inningsComplete` as well as `overComplete`, settling the partial started over with its actual total runs.
12. **How are overs that never begin handled?** When `inningsComplete` is true, pending predictions with `over > completedOver` are marked `VOID` with no points.
13. **How is double scoring prevented?** Conditional `updateMany` filters `status = 'PENDING'` inside the committing transaction, making settlement strictly idempotent.
14. **What happens after an API restart?** Pending and settled rows live in PostgreSQL; because settlement commits atomically with the completing ball, restart cannot lose or duplicate scores.
15. **How is the leaderboard calculated?** An indexed SQL `GROUP BY` over `SETTLED` predictions joined with `User.name` computes totals and applies `RANK() OVER (ORDER BY totalPoints DESC, correctPredictions DESC)`.
16. **How do realtime leaderboard updates work?** After commit, `publishLeaderboardUpdated` sends a compact `type: "leaderboard"` message over existing WS connections; clients refresh the authoritative REST leaderboard.
17. **Why do leaderboard events not advance the ball sequence?** Ball replay depends on contiguous integer `seq`; keeping invalidations off the ball buffer and cursor preserves exact replay and gap recovery.
18. **How does reconnect restore prediction state?** `useLiveMatch` bumps `leaderboardVersion` upon reconnect, triggering `usePredictions` to refetch authoritative eligibility, history, and leaderboard via REST.
19. **What would bottleneck at 100,000 fans?** Simultaneous REST refreshes after every over completion ("thundering herd") and single-instance WS fanout / DB aggregation queries.
20. **How will Redis improve this in Phase 10?** Redis Pub/Sub will distribute ball and leaderboard events across API replicas, while Redis caching / jittered refresh can absorb read spikes with PostgreSQL remaining the durable source of truth.
