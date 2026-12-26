# Phase 4 walkthrough: realtime delivery and replay

Krikbuzz Live now exposes the ordinary WebSocket URL `/ws?matchId=<id>&since=<seq>`. It streams the same canonical `BallEvent` stored by Phase 3. The backend is realtime; the homepage still shows clearly labeled illustrative previews. Phase 5 will connect the visible scorecard.

## Important files

| File                                                         | Responsibility                                                                                                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/api/src/server.ts`                                     | Shares one HTTP listener with Express and the WebSocket upgrade handler; shuts down scheduler and sockets before PostgreSQL.                           |
| `apps/api/src/realtime/server.ts`                            | Validates upgrades, groups sockets by match, broadcasts post-commit events, runs one heartbeat timer, tracks internal counters and closes connections. |
| `apps/api/src/realtime/session.ts`                           | Coordinates per-client bounded replay, buffered live events, sequence deduplication, gap repair and backpressure.                                      |
| `apps/api/src/realtime/store.ts`                             | Reads ordered replay batches from the `(matchId, seq)` PostgreSQL index.                                                                               |
| `apps/api/src/cricket/events.ts`                             | Existing Phase 3 post-commit publisher, subscribed to once by the realtime server.                                                                     |
| `apps/api/src/cricket/read.ts`                               | Returns match detail and its `latestSeq` from one repeatable-read snapshot.                                                                            |
| `packages/shared/src/index.ts`                               | Canonical `BallEvent` plus the small `StreamReadyEvent` control message.                                                                               |
| `apps/web/src/lib/matchStream.ts`, `hooks/useMatchStream.ts` | Native browser transport, validation, reconnect logic and React lifecycle wrapper. The current UI does not mount this hook.                            |
| `apps/api/scripts/ws-load.mjs`, `ws-reconnect.mjs`           | Reproducible real-network checks against PostgreSQL-backed servers.                                                                                    |

## HTTP upgrade and one ball's path

An HTTP request asks to switch protocols. `RealtimeServer` checks `/ws`, exactly one `matchId`, optional non-negative safe integer `since`, existing match, a non-future cursor, configured browser Origin and resource limits **before** calling `ws.handleUpgrade`. Non-browser tools without an Origin can connect. The socket is public and read-only; sending an application message closes it with code 1008. A JWT never appears in the WebSocket URL. Express REST routes and the exact health body are unaffected.

```mermaid
sequenceDiagram
  participant Timer as Scheduler or admin route
  participant DB as PostgreSQL
  participant Pub as Post-commit publisher
  participant WS as RealtimeServer
  participant Fan as WebSocket client
  Timer->>DB: Transaction inserts ball and updates match state
  DB-->>Timer: Commit succeeds
  Timer->>Pub: publishCommittedBall(BallEvent)
  Pub->>WS: BallEvent for matchId
  WS->>Fan: JSON canonical ball event
```

The simulator runs with zero fans. The realtime server never generates a delivery or recalculates a score. It serializes each live event once for all subscribers of its match. A failing socket does not stop the simulator or healthy sockets. The event `createdAt` is assigned when the ball row is inserted before commit; the local load measurement from this timestamp to each client's message callback therefore includes the remaining transaction, publication, transport and callback scheduling.

## Public messages and upgrade behavior

`ws://localhost:4000/ws?matchId=demo&since=100` connects directly. Vite also proxies `/ws` on port 5173. Production uses the page's origin and `wss://` behind HTTPS. Omitting `since` means `0`: replay every stored ball from the beginning, subject to resource limits. Keep the last **processed** sequence and pass it on reconnect.

- `type: "ball"`: the complete Phase 3 canonical `BallEvent` also returned by REST history, including stable `matchId`, `cycle`, integer `seq`, innings and delivery identity, outcome, post-ball `score`, and `createdAt`. No separate subscription message is needed.
- `type: "ready"`: `{ "type": "ready", "matchId": "demo", "seq": 105 }` means the server has sent the persisted initial replay and drained publications buffered during it. New live balls may follow. A client should not mistake socket `open` for replay completion.

Malformed or duplicate query parameters return HTTP 400 before upgrade. An unknown match returns 404, a cursor ahead of the stored sequence returns 409, a disallowed browser Origin returns 403, and limits or unavailable storage return 503 or 429 as appropriate. Internal database errors are not sent to clients. A slow socket closes with code 1013 so it can reconnect using its last processed ball; shutdown uses 1001. A browser may expose failed HTTP handshakes only as a generic socket failure, so the browser client checks match REST detail before deciding whether to retry permanently invalid subscriptions.

## Replay without a hole or duplicate

The dangerous race is a delivery committed while the server is reading missed history. Reading history **before** registering the socket could lose that delivery. Sending live events immediately could place it before older replayed balls. `ClientSession` is registered first. It buffers publications, reads a high-water `latestSeq`, fetches PostgreSQL rows after `since` through that boundary in indexed batches (default 500), then drains buffered events. The single Node event loop makes the final mode change and buffer check atomic with respect to the next publication callback.

```mermaid
sequenceDiagram
  participant Fan as Reconnecting fan
  participant WS as ClientSession
  participant DB as PostgreSQL
  participant Pub as Publisher
  Fan->>WS: /ws?matchId=demo&since=104
  WS->>WS: Register replaying session
  WS->>DB: Read high-water seq = 107
  Pub->>WS: seq 108 arrives; buffer it
  WS->>DB: Fetch 105..107 in bounded batches
  WS-->>Fan: ball 105, 106, 107
  WS-->>Fan: buffered ball 108
  WS-->>Fan: ready, seq 108
  Pub->>WS: seq 109
  WS-->>Fan: live ball 109
```

Each connection tracks `lastSent`. Any buffered event at or below it is a duplicate and is dropped. If publication 109 arrives before 108, the session reads missing 108 from PostgreSQL before sending 109. If the database cannot supply the expected row, the connection closes for retry instead of silently jumping ahead. The same behavior handles a delayed Phase 3 publisher callback and a delivery committed by another writer on this process. If the process crashes before publishing the final committed delivery, reconnect replay still finds it in PostgreSQL. The existing REST history response remains backward compatible and unbounded; WebSocket replay alone uses batches.

The Phase 5 snapshot flow is: GET `/api/matches/demo`, read its consistent `latestSeq`, connect to `/ws?matchId=demo&since=<latestSeq>`, then apply replay and live events. `getMatchDetail` uses a repeatable-read transaction so its score and cursor describe one database snapshot.

## Connection lifecycle and limits

```mermaid
stateDiagram-v2
  [*] --> Validating
  Validating --> Rejected: invalid path, query, origin, match or limit
  Validating --> Replaying: HTTP 101 upgrade
  Replaying --> Live: persisted replay + buffered drain + ready
  Replaying --> Closed: slow client or storage failure
  Live --> Closed: disconnect, failed send, stale pong or shutdown
  Closed --> Validating: reconnect with last processed seq
```

Defaults permit 1,000 total sockets, 200 per socket source address and 120 upgrades per source per minute. Source identity comes from the TCP socket, not arbitrary `X-Forwarded-For`. Behind a trusted reverse proxy these source limits need a deliberate proxy-aware policy. The maximum incoming message is 1 KiB, replay buffer 2,000 events, socket pending output 1 MiB, and replay batch 500. Compression is disabled. One 25-second timer pings all sessions; a session that fails to pong by the next check is terminated and removed from its match group. On SIGINT/SIGTERM, upgrades stop, the simulator finishes its active tick, sockets close with a bounded wait, the heartbeat and publisher subscription are removed, then PostgreSQL disconnects.

These limits bound memory but cannot guarantee that a client with extremely old history will finish replay: a client exceeding a limit receives a retryable close and must catch up from its last processed cursor. There is no silent replay truncation. Operational counters include active/by-match connections, accepts, invalid upgrades, disconnects, replay/live sends, replay duration, send failures, slow clients, gap repairs and broadcast enqueue time. They are logged at shutdown and are not exposed as a public metrics route.

## Browser transport

`MatchStream` builds `ws://` or `wss://` from the current page origin, so Vite's `/ws` proxy and the same-origin production deployment use the same code. It accepts only structurally valid supported messages for its selected match, deduplicates old sequence numbers, and closes/reconnects on a gap. It advances its cursor only after the consumer callback succeeds. It uses the latest **applied** sequence, bounded exponential delay with jitter (about 500 ms to 10 seconds), and waits for the distinct `ready` control before reporting `connected`. It stops after 12 failed reconnect attempts instead of retrying a permanent handshake error forever. It reacts to browser offline/online events. `stop()` clears timers, removes event listeners and closes the socket. `useMatchStream` owns this lifecycle for React components, including match changes and unmount; Phase 5 can use it after loading the REST snapshot. No preview score is replaced in Phase 4.

## Local load and reconnect results (2026-12-26)

The clean-install quality gates passed locally: `npm ci`, Prisma generation and migration deployment, lint, Prettier check, strict typecheck, 64 tests across ten files and production build. The production server also returned exact health 200, SPA route `/match/demo` 200, unknown API route 404, match detail 200 and direct WebSocket `ready` then ball. Desktop and mobile production browser inspection showed the approved preview UI, API connected and no page-wide overflow. GitHub Actions has not run on this worktree.

`npm run test:ws:load` connected to the running production server at its normal 2,000 ms setting. Fifty real `ws` clients reached `ready`; the script then observed 20 common live deliveries (sequences 408–427). It measured receipt in each client's `message` callback on the same Windows machine as the server, using the persisted `BallEvent.createdAt` timestamp. This is a conservative insertion-to-receipt measure, not a server `send()` duration. It exits nonzero if any required assertion fails.

| Measure                                    |                     Actual |
| ------------------------------------------ | -------------------------: |
| Connected clients                          |                         50 |
| Expected / actual observations             |              1,000 / 1,000 |
| Missing / duplicate / out-of-order         |                  0 / 0 / 0 |
| Minimum / mean / median latency            |         7 / 10.686 / 10 ms |
| P95 / P99 / maximum latency                |            18 / 19 / 19 ms |
| Received within 1,000 ms                   |                       100% |
| Inter-ball timestamp gap, min / mean / max | 2,026 / 2,040.3 / 2,067 ms |

`npm run test:ws:reconnect` started its own temporary API on port 4104 with a process-local 250 ms test interval. Three clients disconnected at different cursors (431 and 433), replayed while the match progressed, then reconnected after an API process restart from sequence 436. The script compared replay to PostgreSQL-backed REST history, verified a live event after each handoff, and reported 15 replayed events with zero missing, duplicate or out-of-order events and no socket errors. It stops its child API and sockets. Stop other API schedulers before this test: Phase 4 deliberately does not coordinate multiple instances. Neither script changes `.env` or the normal cadence setting.

The development proxy was checked separately: a browser-style `Origin: http://127.0.0.1:5173` upgrade through Vite received `ready` and then `ball` sequence 481; proxied health returned HTTP 200 and exactly `{ "status": "ok" }`. The original 403 exposed a mismatch between Vite's loopback host and `CORS_ORIGIN`; the example/default settings now list both local origins.

## Future multi-instance design (planned, not implemented)

```mermaid
flowchart LR
  Leader[One elected simulator] --> PG[(PostgreSQL durable balls)]
  Leader --> Redis[(Redis Pub/Sub fanout)]
  Redis --> A[API replica A with WS clients]
  Redis --> B[API replica B with WS clients]
  A -->|gap repair and replay| PG
  B -->|gap repair and replay| PG
```

Today the publisher and subscriptions live in one API process. Two replicas would not share live publications, and both would start schedulers. Phase 10 needs a leader or shared job coordinator, Redis fanout, and per-replica gap repair from PostgreSQL. Redis Pub/Sub alone loses messages during subscriber outages, so PostgreSQL remains authoritative. Sticky sessions would not solve cross-replica event distribution.

## Twenty interview questions

1. **What is a WebSocket?** It is an upgraded HTTP connection that stays open so the server can send each committed ball without a new request.
2. **Why use it instead of REST polling?** Polling repeatedly asks for changes even when no ball exists. The stream sends a ball promptly; REST still supplies snapshots and durable history.
3. **Why native WebSockets and `ws` rather than Socket.IO?** The competition requires ordinary `/ws` clients. `ws` is small and implements that protocol directly; the browser already has a native client.
4. **What happens during the upgrade?** `RealtimeServer` validates path, query, Origin, match and limits, then hands the socket to `ws.handleUpgrade` on the existing HTTP server.
5. **How does one ball reach 50 fans?** `simulateOne` commits once, the Phase 3 publisher calls one realtime subscriber, and the match registry fans out one serialized event to its connected sessions.
6. **Why publish only after commit?** A rolled-back delivery does not exist in PostgreSQL. Publishing it would make the browser disagree with the score and replay history.
7. **What happens when a client disconnects?** Its socket and match-group reference are removed. It reconnects with the last ball sequence it actually processed.
8. **What does `since` mean?** The server sends all persisted balls with `seq > since` in ascending order; omitted `since` equals zero.
9. **What is the replay/live race?** A ball can commit while old balls are being queried. Registering first and buffering publications prevents that ball being lost or arriving before old ones.
10. **What is the high-water mark?** A database `latestSeq` read after registration that bounds the initial replay. Later publications stay buffered until the boundary is sent.
11. **How are duplicates prevented?** Each session compares event `seq` with its last sent cursor. Buffered overlap and delayed publications at or behind the cursor are discarded.
12. **How is a sequence gap repaired?** If a later published sequence arrives first, `ClientSession` reads the missing committed row from PostgreSQL before sending it. Missing data closes the stream rather than skipping.
13. **What is backpressure?** A slow receiver makes the server's outgoing queue grow. The server checks `bufferedAmount` and closes that client at its configured limit.
14. **Why use ping/pong?** A dead network connection may never send a normal close frame. Protocol pings find stale sockets and free their registry references.
15. **What happens on server restart?** The in-memory sockets disappear. The new process reads PostgreSQL history for each reconnecting client's last processed cursor, then resumes live delivery.
16. **How was the one-second target measured?** Fifty real network clients recorded callback times for 20 common balls. On the same machine, all 1,000 insertion-to-receipt samples were at most 19 ms; the script fails on any sample above 1,000 ms.
17. **Why PostgreSQL instead of only Redis?** Redis Pub/Sub is transient. PostgreSQL retains ordered ball rows across disconnects and process restarts.
18. **What breaks with two API instances today?** Each has its own publisher and would run its own scheduler. Although database transactions protect sequence assignment, fans on the other instance would not receive every publication promptly.
19. **How would we scale toward 100,000 fans?** Use one elected simulator, Redis fanout to many API replicas, bounded per-replica WebSocket groups, load balancing, metrics and PostgreSQL gap repair. That design is planned, not built or load-tested.
20. **How will Phase 5 use this?** It will fetch a consistent REST match detail, connect from that `latestSeq`, wait for `ready`, and apply canonical ball events to the visible scorecard.

## Known limits and debugging

If a browser gets an upgrade error but a Node client works, check `CORS_ORIGIN` against the page's exact scheme, host and port. If Vite HTTP works but `/ws` fails, confirm the `/ws` proxy has `ws: true`. If a client sees a sequence gap, inspect PostgreSQL `/api/matches/demo/balls?since=<lastProcessedSeq>` and reconnect; do not jump the cursor forward. If the API cannot replay, check PostgreSQL health and batch query errors. If a reverse proxy closes idle sockets, forward upgrade headers and set an idle timeout longer than the heartbeat. The source-address rate limit treats a reverse proxy as one source until a trusted-proxy design is added. Long histories can take time to replay, and REST history is still unbounded. Prisma 6 CLI/config audit advisories remain open; no unrelated major migration was made. Remote CI for Phase 4 has not yet been verified.
