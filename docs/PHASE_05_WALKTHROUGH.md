# Phase 5 walkthrough: live match frontend

Phase 5 replaces the old illustrative fixture file with PostgreSQL-backed match data. The approved green navigation, compact cards, match centre, side panels, themes and mobile navigation remain. Prediction, chat, AI and analytics panels are still planned features.

## Important files

| File                                            | Job                                                                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/index.ts`                  | Match, score, innings and ball contracts. `inningsScores`, `result` and completed status supplement the existing summary without renaming routes. |
| `apps/api/src/cricket/read.ts`                  | Builds the match summary and a repeatable-read detail snapshot with player statistics and `latestSeq`.                                            |
| `apps/web/src/lib/api.ts`, `matchApi.ts`        | Same-origin JSON requests, cancellation, timeouts, HTTP errors and response-shape checks.                                                         |
| `apps/web/src/lib/matchStream.ts`               | Phase 4 native WebSocket client, replay cursor, ordering, deduplication and reconnect.                                                            |
| `apps/web/src/hooks/useLiveMatch.ts`            | Selected match state, immediate ball application, one stream, coalesced detail refresh, lagging-snapshot rebase and cleanup.                      |
| `apps/web/src/lib/cricketDisplay.ts`            | Team scores, factual ball labels/descriptions and match situation text.                                                                           |
| `apps/web/src/components/cricket/MatchCard.tsx` | Real backend match cards and the horizontal rail.                                                                                                 |
| `apps/web/src/pages/Home.tsx`, `Pages.tsx`      | Homepage, shareable match route, innings tables, recent balls, status and planned side panels.                                                    |
| `apps/api/src/production.ts`                    | Sets production mode before server configuration loads, allowing root `npm run start` to serve the SPA.                                           |

## Initial page load

```mermaid
sequenceDiagram
  participant Page as Home or match route
  participant REST as Match REST API
  participant DB as PostgreSQL
  participant WS as MatchStream
  Page->>REST: GET /api/matches (home/directory)
  REST->>DB: Current match summaries
  REST-->>Page: Real matches; prefer demo
  Page->>REST: GET /api/matches/:id
  REST->>DB: Repeatable-read detail and cursor
  REST-->>Page: MatchDetail at latestSeq N
  Page->>WS: /ws?matchId=id&since=N
  WS-->>Page: Any balls committed after N, then ready
```

The detail request gives one consistent scorecard and cursor. A delivery committed between that response and WebSocket connection is replayed because `since=N` asks for every later sequence. The homepage uses one `useLiveMatch` result for its selected card and centre, so they cannot calculate separate scores. `/match/:id` uses the URL as its selection; changing it aborts the previous request and closes the previous socket. The directory is fetched once per mount or user retry. Other matches are not polled continuously; the current backend has only `demo`.

## One live delivery

```mermaid
sequenceDiagram
  participant WS as MatchStream
  participant Hook as useLiveMatch
  participant UI as React card and centre
  participant REST as GET match detail
  WS-->>Hook: BallEvent with seq N+1
  Hook->>Hook: Check match ID and contiguous seq; use event.score
  Hook-->>UI: Immediate score, overs, rates and recent chip
  Hook->>REST: Coalesced detail refresh
  REST-->>Hook: Player stats, partnership, target, result and cycle
  Hook->>Hook: Rebase contiguous newer balls if snapshot lags
  Hook-->>UI: Updated scorecard
```

`MatchStream` rejects malformed messages, drops duplicates, reconnects after gaps and moves its cursor only after `applyBall` succeeds. `applyBall` takes the authoritative post-ball `score`; it does not reproduce the simulator. It derives only immediate display rates from integer legal balls (`runs × 6 / legalBalls`) and never divides by zero. For a wide or no-ball, legal balls stay unchanged. The event lacks complete batting and bowling projections, so the hook requests a short detail snapshot after the delivery. One request finishes while newer balls queue a follow-up. If the response is behind the locally applied sequence, contiguous recent balls are reapplied over the snapshot; if that is impossible, the hook retries. This avoids starving refreshes during fast deliveries. The table remains visible with an updating note while current player figures catch up. Recent events are capped at 12 and the UI shows the last six chips. No full-history request runs per ball. Commentary is factual text from stored event fields, not AI output.

## Disconnect and reconnect

```mermaid
sequenceDiagram
  participant Browser
  participant WS as MatchStream
  participant DB as PostgreSQL
  Browser-xWS: Connection lost after applied seq N
  Browser->>Browser: Keep score; show stale/offline status
  Browser->>WS: Reconnect /ws?...&since=N
  WS->>DB: Read persisted N+1 onward
  WS-->>Browser: Ordered replay, ready, then live balls
  Browser->>Browser: Apply once and reconcile detail
```

The stream status is separate from the match status. The match can remain live on the server while the viewer is offline. `MatchStream` handles bounded backoff and online/offline events. The hook keeps the last real score visible, marks connection loss, and refreshes detail after reconnect. Route change/unmount aborts requests, clears timers and calls `stream.stop()` so old data cannot overwrite a new match.

## Innings and match cycle handoff

```mermaid
sequenceDiagram
  participant WS as Ball event
  participant Hook as useLiveMatch
  participant REST as Match detail
  participant UI as Scoreboard
  WS-->>Hook: New innings/cycle event, monotonic seq
  Hook->>Hook: Record cursor and recent event
  Hook-->>UI: Show synchronizing; hide previous-cycle score
  Hook->>REST: Fetch authoritative new detail
  REST-->>Hook: New batting team, score, target, player tables
  Hook-->>UI: Show current cycle; preserve same WS cursor
```

The event does not identify the next batting team or target. Rather than guess, the UI briefly hides the old score during the handoff and waits for a new-cycle detail snapshot. New-cycle statistics and recent chips then come from that snapshot and any contiguous later balls. The public ID stays `demo` and `seq` continues increasing. `result` describes a completed current cycle; `lastResult` describes the previous cycle after automatic restart. The scorecard selector follows the current innings by default, but an explicit first-innings selection remains there while the second innings changes. On a new cycle its selection resets to the current innings. Completed innings no longer show a current striker or bowler marker.

## Accessibility, performance and limits

The UI uses semantic links, buttons, headings and table headers, visible selected states, a concise live connection status, textual wicket labels, mobile navigation, theme tokens and reduced-motion styles. Tables scroll inside their panel on narrow screens; the page itself did not overflow at the six required viewport widths. A real browser showed card and centre scores equal at sequences 679 and 681 as the score rose from 95/4 to 101/4 without refresh. The scorecard retains its table during ordinary detail reconciliation.

At the current normal two-second match cadence, this approach makes roughly one short detail GET per ball per viewing tab. It is straightforward and keeps player statistics authoritative, but many fans or many matches would create repeated reads. A future compact state event or shared edge cache could reduce that traffic without changing the competition URLs. The directory does not subscribe to every non-selected match. The REST history API remains unbounded for explicit callers, while the page itself uses only the detail's bounded recent balls. Redis fanout, multi-instance scheduler leadership and AI are outside Phase 5.

## Local checks and troubleshooting

On 2026-12-26 the clean install, Prisma generation and migration deployment passed. The final lint, formatting, strict typecheck, tests and production build results are in `PROGRESS.md`. The production listener returned exact health `{"status":"ok"}`, one real match, and `/match/demo` HTML. The Vite proxy returned exact health and match detail; its browser WebSocket displayed “Live updates connected.” Browser widths 360×800, 390×844, 768×1024, 1024×768, 1440×900 and 1920×1080 had no page-wide overflow. Mobile navigation, previous innings selection and dark mode worked. In an isolated test database at a 50 ms interval, the browser recovered from cycle rollover and displayed new-innings scores. After the viewer server stopped and a separate generator advanced the same database, restarting the viewer replayed missed deliveries to sequence 2648 and displayed 107/4 (11.0), matching the detail API without a page refresh. Stopping the server left the score visible with a reconnecting/stale indication. The brief completed-result moment was not captured live in the browser; component tests cover its rendering. The 50-client rerun saw 1,000/1,000 observations, zero missing/duplicate/order errors and a 55 ms maximum local receipt latency; the three-client restart replay saw 15 recovered events with zero errors. Remote CI has not been verified on this worktree.

If the match card is empty, check `GET /api/matches` and PostgreSQL. If the card loads but the stream reconnects, check `/ws` proxying, the browser Origin and server logs; same-host production Origins are accepted, while cross-host Origins must be configured. If scores stall, compare the displayed ball sequence with `GET /api/matches/demo` and inspect socket status. If player figures lag while the score advances, check the detail request and its cursor; an ahead or old detail is intentionally not applied. For mobile overflow, compare document scroll width with client width and inspect the table's local scroll container. Prisma's outstanding audit advisories concern CLI/config dependencies and have no non-breaking npm fix currently reported.

## Interview questions

1. **Where does the first score come from?** `getMatch` loads a repeatable-read `MatchDetail` from PostgreSQL before opening the stream.
2. **Why both REST and WebSocket?** REST supplies the full current scorecard; the socket supplies ordered changes promptly.
3. **What if a ball commits between them?** The socket connects with the snapshot's `latestSeq`, so Phase 4 replay sends every later ball.
4. **How does React repaint?** The hook updates its match state; `MatchCard` and `MatchCentre` receive that same selected object.
5. **Why is the server authoritative?** It applies cricket rules and commits scores and player statistics transactionally; the browser only displays them.
6. **How are duplicates avoided?** `MatchStream` drops old sequences and `applyBall` requires exactly the next sequence.
7. **How are stale responses avoided?** A lagging detail is rebased with contiguous newer balls; an ahead or too-old detail is retried. Route changes and unmount abort requests.
8. **What happens offline?** The last score remains visible with an offline/stale label; reconnect replays from the last processed cursor.
9. **Why is 14.2 not decimal?** It means 14 overs and two legal balls, or 86 legal balls; rates use that integer count.
10. **How are rates computed?** Current rate is runs times six divided by legal balls; required rate uses remaining runs and legal balls. Zero denominators yield no rate.
11. **How are illegal balls handled?** The chip says WD or NB; the event's legal-ball total, not a visual ball number, determines overs and rates.
12. **How do player statistics stay correct?** The hook requests the authoritative detail because a ball event does not include complete player projections.
13. **What happens at innings end?** A new-innings event triggers a detail refresh for the next team and target; old innings stay available in the selector.
14. **What happens on restart of `demo`?** The cycle changes, scorecard data resets from the new detail, and global sequence continues.
15. **How many sockets are opened?** One `MatchStream` per selected match hook; the homepage card and centre share it.
16. **How are leaks prevented?** Effect cleanup aborts fetches, clears refresh timers and stops the socket/listeners.
17. **What do loading and errors show?** A real loading state before data, explicit empty/error states with retry, and retained real score when only the stream fails.
18. **How was UI consistency checked?** Browser DOM readings showed equal card/centre scores before and after real ball sequences 679 and 681.
19. **What is the main scaling limit?** Each viewing tab currently fetches a detail after a ball; a compact server state event or cache would reduce those reads.
20. **How can Phase 6 add predictions?** It can use the selected match's current innings and over for display, while the backend alone decides whether a submission is still open and scores it against persisted deliveries. The Phase 5 hook does not submit or score predictions.
21. **How will Phase 6 use this?** Predictions can display the selected match state, but submission, locking and scoring will use new backend rules rather than altering this public score stream.
