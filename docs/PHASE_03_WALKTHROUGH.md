# Phase 3 walkthrough: persistent T20 simulation

The backend now runs a fictional Mumbai Mariners versus Chennai Comets match under the stable ID `demo`. Its deliveries, score and scorecards come from PostgreSQL. The existing frontend match desk still shows labeled previews; it will consume these APIs in Phase 5. There is no WebSocket server yet.

## Files to explain in an interview

| File                                                                                             | Job                                                                                                                   |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `apps/api/prisma/schema.prisma` and `migrations/20261226042229_cricket_simulation/migration.sql` | Cricket tables, foreign keys, unique sequence and database counter checks. The earlier User migration remains intact. |
| `apps/api/src/cricket/demo.ts`                                                                   | Fictional XIs and idempotent demo seed; starts new innings and cycles.                                                |
| `apps/api/src/cricket/rules.ts`                                                                  | Pure legal-ball, scoring, strike, wicket, bowling and result rules.                                                   |
| `apps/api/src/cricket/outcomes.ts`                                                               | Weighted outcomes and a seedable random source.                                                                       |
| `apps/api/src/cricket/service.ts`                                                                | Serializes one match, locks it in PostgreSQL, applies one delivery and commits all state.                             |
| `apps/api/src/cricket/read.ts` and `serialize.ts`                                                | Typed public scorecards and canonical ball events.                                                                    |
| `apps/api/src/cricket/routes.ts`                                                                 | Match REST endpoints and admin-only simulation control.                                                               |
| `apps/api/src/cricket/scheduler.ts` and `src/server.ts`                                          | Automatic two-second loop, backoff and graceful shutdown.                                                             |
| `apps/api/src/cricket/events.ts`                                                                 | Post-commit in-process event hook for future WebSocket broadcasting.                                                  |
| `packages/shared/src/index.ts`                                                                   | Public TypeScript match and ball contracts.                                                                           |

## Database relationship map

```mermaid
erDiagram
  Team ||--o{ Player : has
  Team ||--o{ Match : plays
  Match ||--o{ MatchCycle : contains
  MatchCycle ||--|{ Innings : has
  Innings ||--o{ Ball : records
  Innings ||--o{ BatterInningsStats : maintains
  Innings ||--o{ BowlerInningsStats : maintains
  Player ||--o{ BatterInningsStats : bats
  Player ||--o{ BowlerInningsStats : bowls
```

`Match` keeps one public ID and a `latestSeq` that never resets. `MatchCycle.number` distinguishes successive games under `demo`. The current inning has a row with integer runs, wickets and `legalBalls`. Each ball belongs to an inning and cycle, and `(matchId, seq)` is unique. Batter/bowler rows are projections updated in the same transaction as the immutable ball. Foreign keys keep these records linked. No historical rows are deleted when a new cycle begins.

## One delivery, from timer to committed event

```mermaid
sequenceDiagram
  participant Scheduler
  participant Service
  participant DB as PostgreSQL
  participant Rules
  participant Publisher
  Scheduler->>Service: simulateOne("demo")
  Service->>DB: Begin transaction and take match advisory lock
  Service->>DB: Read current match, inning, players and stats
  Service->>Rules: chooseOutcome then applyDelivery
  Rules-->>Service: Next state and delivery facts
  Service->>DB: Insert Ball and update inning, stats, match and cycle
  DB-->>Service: Commit succeeds
  Service->>Publisher: Emit BallEvent after commit
```

The scheduler uses a self-scheduling `setTimeout`: it waits for the current tick to finish before scheduling the next. Both it and the admin route call `simulateOne`. That service queues calls for the same match in one process. Inside a serializable Prisma transaction it obtains a PostgreSQL advisory lock **before** reading the match, chooses an outcome, applies pure rules, inserts the ball, updates player stats and match state, and commits. A failed transaction leaves none of those changes. It retries retryable serialization/unique conflicts up to three times. The unique `(matchId, seq)` index is an additional safeguard. After commit, `publishCommittedBall` sends the event to optional in-process listeners; a subscriber failure cannot alter the committed ball. Future WebSocket clients must also replay from PostgreSQL because an in-process notification can be missed during a crash.

## Match lifecycle

```mermaid
stateDiagram-v2
  [*] --> FirstInnings
  FirstInnings --> SecondInnings: 120 legal balls or 10 wickets
  SecondInnings --> CompletedCycle: target, 120 legal balls or 10 wickets
  CompletedCycle --> FirstInnings: create next cycle in the final-ball transaction
```

The first score plus one becomes the chase target. A chase stops immediately when it reaches that target. Otherwise the second inning stops at 120 legal balls or ten wickets. `matchResult` decides a wickets win, runs win or tie. The last ball records `matchComplete: true`, then the service records the result and creates the next cycle in the same transaction. The next delivery uses the next global sequence number. A past event is never rewritten.

## Public API and notation

- `GET /api/matches` → `{ "matches": [...] }`, including `demo`.
- `GET /api/matches/demo` → `{ "match": { ... } }`, including current score, current-cycle innings, batting and bowling scorecards, partnership, fall of wickets and recent balls.
- `GET /api/matches/demo/balls?since=47` → `{ "balls": [...] }`, all persisted events with `seq > 47`, oldest first. An empty result is exactly `{ "balls": [] }`. Invalid `since` returns 400; unknown match returns 404.
- Bodyless `POST /api/matches/demo/simulate` → `{ "ball": { ... } }`. It creates one delivery. Missing auth gets 401, a fan gets 403, and an admin succeeds. The automatic demo loop continues afterward.

The event `over` is **zero-based**: over 0 is the first over. `ball` is the next legal position from 1 through 6. Wides and no-balls do not advance that position, so it can appear more than once. `score.overs` is display text such as `"9.5"`; it means 59 legal balls, not 9.5 decimal overs. Rates calculate from legal balls. With zero legal balls, current run rate and bowling economy are `null`; with zero faced balls, strike rate is `null`.

## Seventeen interview questions

1. **How is a ball generated?** `DemoScheduler` calls `simulateOne`. The service loads the current persisted inning, passes batter and bowler skills to `chooseOutcome`, applies `applyDelivery`, commits the resulting ball and state, then publishes the event.
2. **Why weighted probabilities?** A uniform random choice would make a six as common as a single. `outcomes.ts` starts with explainable weights, then adjusts boundaries and wickets for skill, aggression, powerplay, middle/death overs and chase pressure. It is not a real-world predictive model.
3. **Why not store overs as decimals?** `9.5` in cricket means nine overs and five balls, or 59 legal deliveries. Arithmetic uses the `legalBalls` integer; `formatOvers` only creates display text.
4. **How do legal and illegal deliveries differ?** `applyDelivery` adds a legal ball for ordinary outcomes. A wide or no-ball adds one extra and zero legal balls. A no-ball can also credit batter runs and creates a free hit for the next legal delivery.
5. **How does strike rotation work?** Odd batter runs swap striker and non-striker. At six legal balls, ends swap again. The one-run wide implemented here has no completed run, so it does not swap them. A wicket replaces the striker from the next unused batter.
6. **How are bowling limits enforced?** `nextBowler` excludes the previous over's bowler and anyone with 24 legal balls. The persisted bowling stat tracks legal balls, so no bowler can exceed four T20 overs.
7. **When do innings and matches finish?** The first inning ends at ten wickets or 120 legal balls. The chase also ends immediately on reaching the first score plus one. After the second inning, `matchResult` stores a runs win, wickets win or tie. Super overs are not supported.
8. **Why a database transaction?** The ball, score, batting/bowling stats, match sequence and any transition must agree. `simulateOne` writes them inside one transaction; an injected-failure test proves rollback leaves no ball or score advance.
9. **How are sequences generated?** Under the match lock, the service reads `Match.latestSeq`, adds one, inserts the ball and updates the match in the same transaction. The counter continues across innings and cycles.
10. **How are duplicates prevented?** A per-match process queue, PostgreSQL advisory transaction lock, serializable transaction and unique `(matchId, seq)` index work together. Five concurrent admin requests were tested with unique ordered sequences.
11. **What happens after an API restart?** The scheduler seeds only if `demo` is missing. Otherwise each tick reloads the current match and inning from PostgreSQL. A local restart resumed with sequence 18 after persisted sequence 17.
12. **How does the demo loop?** The last ball of inning two records the cycle result and creates the next first inning immediately. A controlled local run moved from cycle 1 to 2 while preserving all 47 earlier events at that checkpoint.
13. **How will reconnect replay use `since`?** The history endpoint queries the `(matchId, seq)` index for records strictly newer than a client's cursor. Phase 4 will replay those rows before live WebSocket delivery; no WebSocket transport is implemented yet.
14. **How will predictions identify an over?** The stable `demo` ID alone is insufficient because games repeat. Future prediction identity must include match ID, cycle, inning and zero-based over.
15. **How does this support AI commentary?** A canonical `BallEvent` records players, runs, extra/dismissal, sequence, cycle and post-ball score. Phase 8 can ground commentary in these persisted facts, but no AI call runs in the simulator.
16. **What if two API instances simulate at once?** Their database transactions use the same advisory lock, serialization retries and unique sequence constraint. Stored state is protected, but two independent schedulers would both tick. Cross-instance scheduler leader election has not been implemented or load-tested.
17. **How fast does history grow?** At a 2-second interval the theoretical maximum is about 43,200 ball rows per day for one demo, excluding processing time. History is retained. The unbounded REST response can become large; Phase 4 should use explicit replay chunks and Phase 10 should plan archival without silently losing reconnect history.

## Testing and practical limits

`cricket-rules.test.ts` checks exact scoring, extras, free hits, over/strike changes, bowling limits, results and seeded invariants across 40 innings. `cricket-api.test.ts` uses the separate PostgreSQL test database for seeding, API contracts, rollback, concurrent requests and cycle continuity. `cricket-scheduler.test.ts` checks no duplicate/overlapping tick and failure backoff. Existing auth and frontend tests remain in the suite. CI applies both migrations before tests and disables the scheduler. A normal-speed local measurement of nine persisted gaps found 2,045–2,089 ms (mean 2,068 ms), below the three-second requirement under that run's conditions.

On 2026-12-26, a clean `npm ci`, client generation, migration deployment, lint, formatting check, strict typecheck, 47 tests in six files and production build passed locally. The production server served exact health 200, match APIs, and SPA routes; an unknown API route returned 404. It also continued generating persisted balls. The homepage was inspected at desktop and mobile widths with a connected API indicator and no document-wide horizontal overflow. Docker PostgreSQL and Redis were healthy. These are local results; this worktree has not run in remote GitHub Actions.

The current rules omit byes, leg-byes, complex run-outs, stumping and super overs. The `since` endpoint currently returns all newer events without pagination. Redis distribution, WebSockets, live frontend scores and multiple-scheduler leader election belong to later phases. The existing Prisma 6 CLI dependency advisories remain open. Never point tests at the development or production database, and do not reset the User table to test cricket migrations.
