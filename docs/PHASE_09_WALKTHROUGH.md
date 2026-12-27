# Phase 9 walkthrough — Cricket analytics and UI polish

## Overview

Phase 9 adds live, deterministic T20 cricket analytics computed strictly from persisted PostgreSQL records (`MatchCycle`, `Innings`, `Ball`, and player stat projections) and replaces the `Analytics` tab placeholder inside the approved match centre with zero-dependency, accessible SVG charts and responsive breakdowns. Zero LLM/Gemini quota is consumed by analytics, and zero new npm dependencies or database migrations were required.

## Architecture

```mermaid
flowchart LR
  DB[(PostgreSQL via Prisma)] -->|RepeatableRead snapshot| Service[Analytics service]
  Service -->|bounded LRU/in-flight cache| API[GET /api/matches/:id/analytics]
  API -->|MatchAnalyticsResponse| Hook[useMatchAnalytics]
  WS[Existing useLiveMatch WS] -.->|coarse invalidation| Hook
  Hook --> UI[React analytics components]
```

## Key design choices

### 1. Deterministic calculations and consistent snapshots

- `apps/api/src/cricket/analytics.ts` exposes pure `computeInningsAnalytics()` (easily unit-tested without a DB) and `getMatchAnalytics()`, which reads inside a single PostgreSQL `RepeatableRead` transaction so score totals, deliveries, batting/bowling stats, partnerships, and fall-of-wickets match one snapshot.
- Reuses existing helpers from `cricket/rules.ts` (`formatOvers`, `perOverRate`, `perHundredRate`) and `displayOverNumber` from `@krikbuzz/shared` (backend zero-based `0..19` → displayed `1..20`).
- Zero legal balls return `null` rates (`runRate`, `requiredRunRate`, `strikeRate`, `economy`, `dotBallPercentage`) — never `NaN` or `Infinity`.
- Run-out wickets stay excluded from bowler-credited wickets because bowling figures use persisted `BowlerInningsStats.wickets`.
- Scoring distribution categories (`singles`, `twos`, `threes`, `fours`, `sixes`, `otherBatterRuns`, `extras`) are mutually exclusive and sum strictly to `totalRuns`.
- Match phases follow T20 boundaries: Powerplay (`0–5` / Overs `1–6`), Middle (`6–14` / Overs `7–15`), Death (`15–19` / Overs `16–20`).
- Partnerships reconstruct chronologically from `Ball(batterId, nonStrikerId)` transitions and split cleanly on wickets, marking the unfinished stand `current: true` only while the innings is live.
- No extra Prisma migration was needed because `Ball` already has `@@index([inningsId, seq])`, `@@index([inningsId, over])`, and `@@index([cycleId, seq])`.

### 2. Caching and cycle isolation

- Completed cycles (`targetCycle < currentCycleNumber`) are cached under a stable `done` key and report `latestSeq` as the highest `seq` of balls in that cycle so historical snapshots remain strictly immutable.
- Live cycles key on `${matchId}|c${cycle}|i${innings ?? "all"}|s${latestSeq}` inside a bounded `Map` (max 60 entries, FIFO eviction).
- `inFlightAnalytics` deduplicates identical concurrent requests.

### 3. Zero-dependency accessible SVG charts

No chart library was installed in `apps/web/package.json`. Zero-dependency React SVG charts were chosen because they:

- Add **0 kB** of third-party chart dependencies and **0** new security advisories.
- Reuse semantic CSS custom properties (`--color-brand`, `--color-line`, `--color-surface`, `--color-muted`, `--color-ink`) for automatic light/dark theme parity.
- Keep full TypeScript strict safety (`noUncheckedIndexedAccess`, zero non-null assertions).
- Provide explicit `role="img"` ARIA summaries, keyboard-focusable bar groups (`tabIndex={0}`, `role="button"`, focus-visible outlines), inline `<title>` tooltips, live readouts, and tabular numerals.

Components under `apps/web/src/components/analytics/`:

- `ManhattanChart.tsx` — runs per over with wicket dots, dashed partial-over styling, and interactive readout.
- `WormChart.tsx` — dual-innings cumulative score progression plotted by legal deliveries with team brand colours and wicket markers (no future points fabricated).
- `RunRateChart.tsx` — CRR line plus chase-only dashed RRR line (omitted in innings 1).
- `BreakdownPanels.tsx` — `KeyInsightsRow`, `PhaseBreakdown`, `ScoringDistributionCard`, `BattingLeaders`, `BowlingLeaders`, `PartnershipsAndWickets`.
- `MatchAnalytics.tsx` — innings selector, loading/empty/error/retry/stale states, responsive two-column grid stacking cleanly below `900px` / `600px`.

### 4. Controlled live synchronization

- `useMatchAnalytics` fetches **only** when the `Analytics` tab is active (`active={tab === "Analytics"}`).
- Reuses the existing single `useLiveMatch` WebSocket stream (zero extra sockets).
- Coalesces live updates on a `1,500 ms` timer keyed by `cycle:innings:legalBalls:status:connection`, prevents overlapping requests, ignores stale cycle responses, aborts on match change/unmount, and retains last loaded analytics with an `Offline · analytics may be stale` indicator when disconnected.

### 5. Restrained UI polish and asset licensing review

- Added subtle top-3 rank color distinction (`lb-rank-1`, `lb-rank-2`, `lb-rank-3`) in `LeaderboardCard.tsx` with dark-theme variants.
- Added `prefers-reduced-motion` transition disabling for chart bars and bucket buttons.
- Audited all static assets:
  - `apps/web/public/marina-oval.webp` (45,028 bytes) — original fictional cricket ground image generated via ImageGen during Phase 1.1 (no external hotlinks).
  - Brand mark in `Shell.tsx` — original CSS circle (`brand-mark`), zero copied Cricbuzz or ESPNcricinfo logos.
  - UI icons — `lucide-react` (ISC license).

## Verification results (2026-12-26)

- **Quality gates:** `npm run format`, `npm run lint` (`0` errors, `0` warnings), `npm run format:check`, `npm run typecheck`, `npm run test` (**22 files, 121/121 tests passed**), `npm run build` (`index-C9irYBr2.js` 368.69 kB / 111.98 kB gzip; `index-De98BMaO.css` 37.95 kB / 8.53 kB gzip), and `npm run db:migrate:deploy` (5 migrations, none pending).
- **Pre-existing flake diagnosed & fixed:** `apps/api/tests/predictions-api.test.ts` initially missed a brittle 50 ms timestamp assertion by 4–6 ms. A 5-trial diagnostic script confirmed PostgreSQL `CURRENT_TIMESTAMP` reflects transaction `BEGIN` time rather than advisory-lock acquisition order (`diffMs` ranged `-29` to `+73` ms while both serialized cleanly). Updated the test to assert durable post-commit invariants (`over: 0`, `status: "PENDING"`, exact counts = 1, or `OVER_LOCKED` with 0 rows).
- **Secret scan:** `0` matches for `GEMINI_API_KEY`, `AI_API_KEY`, `JWT_SECRET`, `DATABASE_URL`, or `generativelanguage` in `apps/web/dist/assets/*.js`.
- **Production smoke check (zero Gemini calls, `AI_COMMENTARY_ENABLED=false`, `AI_SUMMARY_ENABLED=false`):**
  - `GET /api/health` → `200` exact `{"status":"ok"}`
  - `GET /api/nope` → `404`
  - `GET /match/demo` → `200 text/html; charset=utf-8`
  - `GET /api/matches/demo/analytics?cycle=0` → `400`
  - `GET /api/matches/unknown-match/analytics` → `404`
  - `GET /api/matches/demo/analytics` → `200` (`cycle: 10`, `currentInnings: 1`, `latestSeq: 2043`, `scoringTotal: 143 === score.runs`, 14 overs, 3 phases, 6 batters, 6 bowlers, 5 partnerships, 4 fall-of-wickets)
- **WebSocket benchmarks:**
  - `ws-load.mjs`: 50 clients, 20 deliveries (`seq` 2044–2063), **1,000/1,000** observations, `0` missing/duplicates/out-of-order, latency min `10 ms` / mean `18.781 ms` / median `18 ms` / P95 `27 ms` / P99 `30 ms` / max `31 ms`, cadence min `2,033 ms` / max `2,078 ms` / mean `2,054.2 ms`.
  - `ws-reconnect.mjs`: 3 clients, **15** replayed events (`restartCursors: [2074, 2074, 2074]`, `afterRestartLatest: 2078`), `0` missing/duplicates/out-of-order, `0` errors.
- **Security audits:** `npm audit` and `npm audit --omit=dev` both report the same **4 high** pre-existing advisories in `prisma -> @prisma/config -> deepmerge-ts/effect` (breaking Prisma 8.0.1 upgrade not forced). Zero new advisories.
- **Unverified (environment blocker):** Automated Chrome inspection remains unavailable because `DevToolsActivePort` does not exist (Chrome remote debugging disabled). Zero screenshots were saved.

### Manual browser verification checklist

1. Open `/`, switch to the `Analytics` tab in light and dark modes; confirm charts match theme tokens with readable labels.
2. Check viewports `360×800`, `390×844`, `768×1024`, `1024×768`, `1440×900`, `1920×1080` for zero horizontal page overflow.
3. Click/focus Manhattan bars and verify the readout updates for completed and partial overs.
4. During innings 2, verify both innings appear on the Worm graph, RRR appears on Run-rate progression, and switching to Innings 1 hides RRR.
5. Disconnect/stop the API briefly and verify `Offline · analytics may be stale` appears while keeping last loaded data visible.
6. Verify top-3 rank highlights on the sidebar and `/leaderboard` page.

## Interview preparation Q&A (18 questions)

1. **Why didn't analytics use Gemini?** Mathematical aggregations must be exact, free, fast, and deterministic. LLMs are probabilistic, cost quota, and can hallucinate arithmetic.
2. **How do you ensure analytics represent a consistent snapshot while live balls arrive?** `loadAnalyticsSnapshot` wraps all reads in a single PostgreSQL `RepeatableRead` transaction so score, balls, and stats share one snapshot.
3. **Why choose custom SVG charts over Recharts/Chart.js?** Zero added dependencies, zero bundle bloat or advisories, direct CSS custom-property theming, strict TypeScript types, and full accessibility control.
4. **How do you avoid `NaN` or `Infinity` in run rates?** `perOverRate` and `perHundredRate` return `null` when legal balls or balls faced equal `0`; UI displays `—`.
5. **Why is `14.2` overs never treated as a decimal?** Cricket overs are base-6 (`14 * 6 + 2 = 86` legal deliveries). Every formula uses integer `legalBalls`.
6. **How do wides and no-balls affect charts?** Their runs are included in over totals, scoring distribution (`extras`), cumulative score, and CRR, while legal ball count stays unchanged until a legal delivery arrives.
7. **Why do you guarantee scoring distribution sums to total runs?** Categories (`1s`, `2s`, `3s`, `4s`, `6s`, `otherBatterRuns`, `extras`) are mutually exclusive and summed per delivery.
8. **How are run-out wickets handled in bowling figures?** `computeInningsAnalytics` preserves persisted `BowlerInningsStats.wickets`, which never credits run-outs to bowlers.
9. **How does the Manhattan chart distinguish an ongoing over?** Bars with `legalBalls < 6 && !inningsComplete` render with dashed translucent `.chart-bar-partial` styling and an `In progress` readout.
10. **Why is RRR omitted in innings 1?** No target exists during the first innings (`target === null`), so required run rate is undefined.
11. **How are T20 phases defined?** Powerplay = backend overs `0–5` (display `1–6`), Middle = `6–14` (`7–15`), Death = `15–19` (`16–20`).
12. **How do partnerships stay accurate across wickets?** Balls are walked in ascending `seq`; the active pair changes whenever sorted `[batterId, nonStrikerId]` changes, and closes immediately on `ball.wicket`.
13. **How do you prevent opening extra WebSockets for analytics?** `MatchAnalytics` receives `match` and `connection` from the existing `useLiveMatch` hook in `Home.tsx`.
14. **Why only fetch analytics when the tab is active?** Saves DB queries and network bandwidth when users are watching `Live`, `Scorecard`, `Commentary`, or `Chat`.
15. **How do you prevent overlapping requests during rapid updates?** `useMatchAnalytics` coalesces updates over `1,500 ms` and skips launching a request while `inFlightRef.current` is active.
16. **How does caching differ for completed vs live cycles?** Completed cycles key on `"done"` with their own final `latestSeq` (immutable forever). Live cycles key on `match.latestSeq`.
17. **What happens if a match rolls over to cycle 2 mid-request?** The hook checks `response.cycle !== match.cycle` and drops the outdated response.
18. **Why did `predictions-api.test.ts` flake on a 50 ms timestamp check?** PostgreSQL `CURRENT_TIMESTAMP` evaluates at transaction `BEGIN`, not advisory-lock acquisition. Testing durable post-commit invariants is deterministic and accurate.
