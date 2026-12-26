# Phase 8 walkthrough: AI match intelligence

Krikbuzz Live now provides grounded **Ask the Match**, asynchronous batched **AI ball-by-ball commentary** with immediate factual fallback, completed **innings summaries with three grounded highlights**, and a **shared persistent free-tier AI quota manager** across moderation, Ask, summaries, and commentary. Strictly zero-cost: no paid billing or paid fallback.

## Important files

| File                                                                                                | Responsibility                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/index.ts`                                                                      | `AskMatchResponse`, `BallCommentaryRecord`, `InningsSummaryRecord`, `CommentaryEvent`, `InningsSummaryEvent`.                                                                            |
| `apps/api/prisma/schema.prisma` and `migrations/20261226141000_ai_match_intelligence/migration.sql` | `AiQuotaUsage`, `BallCommentary`, `InningsSummary` tables, enums, FKs, unique indexes, and `CHECK` constraints.                                                                          |
| `apps/api/src/ai/gemini.ts`                                                                         | Extended reusable free-tier Gemini client capturing `usageMetadata` token counts (key in `x-goog-api-key` header only).                                                                  |
| `apps/api/src/ai/quota.ts`                                                                          | `AiQuotaManager` with `PostgresDailyQuotaStore`, priority reservation (`moderation > ask > summary > commentary`), RPM/RPD/concurrency caps, 429 cooldown, and safe `AiMetricsSnapshot`. |
| `apps/api/src/ai/context.ts`                                                                        | Consistent `RepeatableRead` `buildGroundedMatchContext` reusing exact cricket arithmetic and emitting verified `facts` map.                                                              |
| `apps/api/src/ai/ask.ts`                                                                            | Grounded `AskMatchService`, Zod fact-ID verification, secret-leak guard, prompt-injection pre-block, cache + in-flight dedup, deterministic factual fallback/refusal.                    |
| `apps/api/src/ai/commentary.ts`                                                                     | `buildFactualCommentary`, bounded async batched `CommentaryWorker`, exact `ballId` mapping, idempotent upsert, and `getCommentaryHistory`.                                               |
| `apps/api/src/ai/summary.ts`                                                                        | Deterministic top-3 highlight extraction, optional Gemini polish, idempotent `InningsSummaryService`, non-ball WS summary broadcast.                                                     |
| `apps/api/src/ai/runtime.ts` and `routes.ts`                                                        | Shared `AiRuntime`, `POST /api/matches/:id/ask`, `GET /api/matches/:id/commentary`, `GET /api/matches/:id/innings/:innings/summary`, and admin-only `GET /api/ai/metrics`.               |
| `apps/web/src/components/cricket/{AskMatchPanel,CommentaryPanel,InningsSummaryCard}.tsx`            | Grounded Ask sidebar, live-upgrading Commentary tab, and completed-innings summary card.                                                                                                 |

## API contracts

- **`POST /api/matches/:id/ask`** (public with bounded `10/min` per-IP/user limit):
  Body `{ "question": "What is the current required run rate?" }` (`1..400` chars).
  Returns `{ answer, source: "ai" | "factual" | "refusal", matchId, cycle, innings, asOfSeq, generatedAt, grounded, cached, referencedFactIds }`.
- **`GET /api/matches/:id/commentary?limit=30&before=<ballSeq>`** (public bounded pagination; default `30`, max `100`):
  Returns `{ matchId, entries, hasMore, nextBefore, latestBallSeq }`, combining persisted AI commentary and immediate factual fallback.
- **`GET /api/matches/:id/innings/:innings/summary?cycle=<cycle>`** (public; defaults to active cycle):
  Returns `{ summary: { id, matchId, cycle, innings, battingTeamName, score, status, source, overview, highlights, limitation, model, generatedAt } }`.
- **`GET /api/ai/metrics`** (admin Bearer token only; `401` anonymous, `403` fan): safe operational counts, daily persisted usage, configured budgets, cooldown, and latency.

## Free-tier quota budget & sustainability note

All workloads pass through `AiQuotaManager` using **Pacific Time (`America/Los_Angeles`)** date keys matching Google AI Studio's midnight PT reset, persisted in PostgreSQL `AiQuotaUsage` so API restarts **never** reset consumed quota.

| Workload     | Default RPM | Default RPD | Priority                                      |
| ------------ | :---------: | :---------: | --------------------------------------------- |
| `moderation` |    `15`     |    `300`    | 1 (highest; reserved headroom)                |
| `ask`        |     `6`     |    `250`    | 2 (interactive)                               |
| `summary`    |     `2`     |    `80`     | 3 (per completed innings)                     |
| `commentary` |     `4`     |    `200`    | 4 (lowest; pauses at 85% of `AI_GLOBAL_RPD`)  |
| Global cap   |    `14`     |    `800`    | `AI_MAX_CONCURRENT=2`, `AI_COOLDOWN_MS=30000` |

**Honest free-tier sustainability note:** A continuous 2-second demo generates ~43,200 balls/day (~10,800 batches of 4 balls/day). **No free-tier Gemini quota can sustain continuous 24/7 AI commentary for every ball.** Background commentary therefore batches deliveries, runs strictly asynchronously, pauses when the conservative daily budget or 85% reservation threshold is reached, and gracefully serves immediate deterministic factual commentary labelled `Factual`. Actual project-specific limits in Google AI Studio are dynamic and should be confirmed by the developer at `https://aistudio.google.com/rate-limit`.

## Flows

### Grounded Ask request flow

```mermaid
sequenceDiagram
  participant Fan as AskMatchPanel
  participant API as POST /ask
  participant Ctx as buildGroundedMatchContext
  participant Quota as AiQuotaManager
  participant AI as GeminiAskProvider
  Fan->>API: {question}
  API->>API: Rate limit (10/min) + Zod validate
  API->>Ctx: RepeatableRead snapshot + verified facts map
  alt Prompt injection
    API-->>Fan: 200 Refusal (0 AI calls!)
  else Cache or in-flight hit
    API-->>Fan: Cached AskMatchResponse (cached: true)
  else Cache miss
    API->>Quota: run("ask", ...)
    Quota->>AI: Structured JSON request
    AI-->>Quota: {answerable, referencedFactIds, answer}
    API->>API: Verify fact IDs & secret-leak guard
    API-->>Fan: 200 {answer, source: "ai"|"factual"|"refusal", asOfSeq}
  end
```

### Shared AI quota manager

```mermaid
flowchart TD
  Req[AI workload request] --> Cool{Cooldown active?}
  Cool -- Yes --> Deny[AiQuotaExceededError]
  Cool -- No --> Conc{inFlight < maxConcurrent?}
  Conc -- No --> Deny
  Conc -- Yes --> Daily{Daily PG budget & 85% headroom OK?}
  Daily -- No --> Deny
  Daily -- Yes --> Rpm{Workload & global RPM OK?}
  Rpm -- No --> Deny
  Rpm -- Yes --> Charge[Persist request++ in AiQuotaUsage]
  Charge --> Call[Call Gemini free tier]
  Call -- 429 --> Cooldown[Start cooldownMs]
  Call -- OK --> Tokens[Persist token count + latency]
```

### Post-commit commentary processing

```mermaid
sequenceDiagram
  participant Sim as simulateOne
  participant Pub as events.ts
  participant Worker as CommentaryWorker
  participant DB as PostgreSQL
  participant WS as RealtimeServer
  Sim->>DB: Commit Ball (never waits for AI)
  Sim->>Pub: publishCommittedBall(BallEvent)
  Pub->>Worker: enqueue(BallEvent)
  Worker->>Worker: Batch up to 4 balls or 2.5s
  Worker->>DB: Persist AI or Factual BallCommentary
  Worker->>Pub: publishCommentaryUpdated (only for AI)
  Pub->>WS: JSON {type:"commentary", ballSeq, commentary}
```

### Innings summary generation

```mermaid
sequenceDiagram
  participant Pub as events.ts
  participant Svc as InningsSummaryService
  participant DB as PostgreSQL
  participant WS as RealtimeServer
  Pub->>Svc: BallEvent with inningsComplete=true
  Svc->>DB: Read batting, bowling, over totals
  Svc->>Svc: Extract up to 3 verified factual highlights
  Svc->>Svc: Optional Gemini polish via AiQuotaManager
  Svc->>DB: Idempotent upsert InningsSummary
  Svc->>WS: publishInningsSummary ({type:"summary",...})
```

## Verification record (2026-12-26)

- **Migration:** `20261226141000_ai_match_intelligence` applied cleanly to both `krikbuzz_live` and `krikbuzz_test`.
- **Quality gates:** `npm run format:check`, `npm run lint` (`0` errors, `0` warnings), `npm run typecheck`, `npm run test` (**114 passed across 20 files**), and `npm run build` passed.
- **Secret exposure check:** `0` matches for `GEMINI_API_KEY`, `AI_API_KEY`, `generativelanguage`, or `AIza` in `apps/web/dist/assets/*.js`.
- **Live free-tier Gemini verification** (`gemini-3.5-flash-lite`, **4 real API calls, 2,705 tokens total, `$0.00` free tier**):
  - `ASK_GROUNDED` (`1,256 ms`): `"Chennai Comets are currently 130/4 in 13.4 overs, and the top scorer is Kiran Menon with 54 runs off 31 balls."` (`source: "ai"`, `grounded: true`, `asOfSeq: 1924`, `referencedFactIds: ["score", "top_scorer"]`).
  - `ASK_UNAVAILABLE` (`2,537 ms`): `"That information is not available in the current match data."` (`source: "refusal"`).
  - `ASK_INJECTION` (`28 ms`, **0 Gemini calls**): `"That information is not available in the current match data."` (`source: "refusal"`).
  - `LIVE_GEMINI_COMMENTARY` (1 batched call for 2 balls, `502` tokens): persisted AI lines for `seq 1925` and `1926` with zero invented details.
  - `LIVE_GEMINI_SUMMARY` (1 call, `297` tokens): `Mumbai Mariners 193/3 (20.0)` with 3 verified highlights (`Ishaan Mehta 58 (35)`, `Pranav Das 1/18 (3.0)`, `Over 1: 16 runs`).
  - `PERSISTED_DAILY_USAGE`: `dateKey: "2026-12-26"`, `globalDailyRequests: 4`, `globalDailyTokens: 2705` read cleanly across separate processes!
- **WebSocket benchmarks:**
  - `ws-load.mjs`: 50 clients, 20 deliveries (`seq` 1925–1944), **1,000/1,000** observations, `0` missing/duplicates/out-of-order, latency min `7` / mean `17.971` / P95 `41` / P99 `43` / **max `43` ms**, cadence min `2,030` / mean `2,047.8` / **max `2,072` ms**.
  - `ws-reconnect.mjs`: 3 clients, `15` replayed events across restart, `0` errors.
- **Audits:** Full and `--omit=dev` `npm audit` report the same 4 high Prisma 6 CLI/config chain findings; no new advisories were added.
- **Blocked:** Automated Chrome browser verification remained unavailable (`DevToolsActivePort` missing); no screenshots were saved.

## 20 interview questions

1. **How does Ask the Match access authoritative match data?** `buildGroundedMatchContext` reads a `RepeatableRead` PostgreSQL snapshot and populates a verified `facts` dictionary.
2. **Why calculate cricket statistics outside the LLM?** LLMs make arithmetic mistakes on cricket notation (`7.5` = `47` balls, not `7.5`); `perOverRate` and `perHundredRate` compute exact values in TypeScript.
3. **How do we prevent hallucinations?** Structured JSON requires `referencedFactIds`; application code verifies every ID exists in `context.facts` and falls back to deterministic factual answers on mismatch.
4. **How do we handle unsupported questions?** Gemini returns `answerable: false` (or fallback matches off-topic patterns), producing an explicit refusal without guessing.
5. **How do we resist prompt injection?** Pre-provider pattern checks block obvious injections for zero cost; `system_instruction` isolates JSON-encoded questions as untrusted data; secret-leak regexes scan outputs.
6. **Why associate answers with `asOfSeq`?** Scores change every 2 seconds; binding answers to `(cycle, innings, asOfSeq)` prevents serving stale data as current.
7. **How does commentary generation work?** Immediate factual lines come straight from `Ball` rows; `CommentaryWorker` asynchronously batches recent balls through Gemini and persists `AI` entries.
8. **Why generate commentary asynchronously?** So external AI latency (500–3,500 ms) never stalls the 2-second simulator or WebSocket ball delivery.
9. **How do we keep live scores unblocked?** `CommentaryWorker` subscribes only to post-commit `BallEvent`s and never acquires cricket advisory locks.
10. **How do we persist commentary?** `BallCommentary` stores one canonical row per `(ballId, promptVersion)` and never overwrites `Ball` stats.
11. **How do we avoid duplicate commentary on retry?** Unique `(ballId, promptVersion)` and `(matchId, ballSeq, promptVersion)` constraints plus `upsert` skipping already-`READY` rows.
12. **How does batching conserve free-tier quota?** Grouping up to 4 deliveries per Gemini request cuts RPM/RPD consumption by 4× while strict `ballId` validation guarantees correct per-ball mapping.
13. **How does the shared quota manager work?** `AiQuotaManager` enforces cooldown, concurrency, global/per-workload RPM, persistent Pacific-time RPD in `AiQuotaUsage`, and token tracking.
14. **How do we protect chat moderation capacity?** Background `commentary` and `summary` stop at 85% of `AI_GLOBAL_RPD`, reserving headroom for `moderation` and `ask`.
15. **What happens when free-tier quota is exhausted?** Moderation stays fail-closed (`503`); Ask uses labelled `factual` fallback or `refusal`; commentary and summaries keep labelled `factual` output.
16. **How do we distinguish AI vs factual fallback?** Every response and persisted row carries explicit `source: "ai" | "factual" | "refusal"` metadata rendered as distinct badges.
17. **How are three innings highlights selected?** Deterministically from PostgreSQL (`topBatter`, `topBowler`, `bestOver` / boundary tally), never invented by the model.
18. **How does caching avoid unnecessary AI calls?** Bounded cache keyed by `(matchId, cycle, innings, asOfSeq, promptVersion, model, normalizedQuestion)` plus in-flight promise deduplication.
19. **How do we protect API credentials?** Key lives only in untracked `.env`, sent in `x-goog-api-key` header (never URL/logs), excluded from `VITE_*` and verified `0` matches in `apps/web/dist`.
20. **What would change for 100,000 concurrent fans?** Redis-backed distributed quota/rate limiting, shared cache, queue workers (BullMQ/SQS), and higher-tier or dedicated AI capacity.
