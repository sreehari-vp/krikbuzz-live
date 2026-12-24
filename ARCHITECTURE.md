# Architecture and API contract

## Current architecture

```mermaid
flowchart LR
  Browser[React + TypeScript SPA] -->|/api via Vite proxy| API[Express API]
  API --> Health[GET /api/health]
  API -. Phase 2+ .-> DB[(PostgreSQL via Prisma)]
  API -. Phase 4+ .-> Redis[(Redis)]
  Browser -. reserved future channel .-> WS[/ws WebSocket/]
  Shared[Shared TypeScript contracts] -. imported by .-> Browser
  Shared -. imported by .-> API
```

The web and API are separate npm workspaces with independent build configurations and responsibilities. The `shared` package currently exports only the health and error response types, app name, and stable demo match ID. In development, Vite forwards `/api` to port 4000. In production, Express serves `apps/web/dist` and retains API routing on one origin. The backend health endpoint has no database dependency.

## Implemented choices

- Root npm workspaces coordinate install, scripts and shared dependency linking.
- Strict TypeScript settings are shared for Node packages; Vite uses strict browser-specific settings.
- `app.ts` constructs middleware and routes for test imports. `server.ts` owns the listener and signal shutdown.
- Zod validates phase-required environment settings at startup. Future secrets are optional.
- Helmet sets standard response security headers. CORS permits configured origins; credentials are disabled. Pino HTTP logs method/path and status while redacting authorization and cookie headers.
- JSON input is limited to 100kb by default. JSON errors are consistently shaped as `{ error: { code, message } }`; internal errors get generic client text.
- PostgreSQL 16 and Redis 7 are local Compose services with named volumes and health checks. Prisma 6 is initialized without app models.
- Design tokens use semantic CSS variables, which Tailwind exposes as named colors. The light theme overrides those variables.

## Planned data and delivery architecture

Future entities are `User`, `Match`, `Delivery`, `Prediction`, and `ChatMessage`. A match owns ordered deliveries; a user owns predictions and chat messages; a prediction references a match and user. Exact fields, constraints, and indexes will be designed with Phase 2+ requirements.

The simulator will validate a control command, append one immutable delivery with an increasing match-local sequence, and derive the current scoreboard from persisted delivery events. A database transaction will protect event sequence allocation and dependent state.

Clients reconnect to `/ws?matchId=<id>&since=<seq>`. The service replays persisted events with `seq` greater than the supplied cursor before joining live broadcast, with an ordering boundary that avoids a replay/live gap. Delivery messages use `{ "type": "ball", "seq": <increasing integer>, ... }`. Redis Pub/Sub is planned to fan out match events across API instances; PostgreSQL remains the durable event source.

Prediction submissions use innings, over and one of `0-5`, `6-10`, `11+`. The server will close each prediction window before the over begins and enforce uniqueness/locking transactionally, using server time and persisted match state as authority.

AI answers will be grounded in current match state and selected delivery history, with explicit context limits and safe fallbacks. The AI provider will not be treated as an authoritative score source. User chat content will be validated and moderated before storage/broadcast.

## Security and scaling

Later phases must hash passwords, validate all request bodies and params, rate limit sensitive routes, authorize admin actions server-side, and avoid logging tokens or private user content. JWT secrets must remain server-only. Same-origin deployment simplifies browser CORS; configured CORS remains restrictive for development. Horizontal API replicas can share PostgreSQL persistence and Redis event fanout. Sticky sessions are not a substitute for cross-instance message distribution.

## Trade-offs

Express is intentionally small and familiar for a solo developer walkthrough. A single API serves static production assets to support one public URL, at the cost of tying frontend static delivery to API deployment. Prisma is initialized now while models wait for the domain phase, avoiding speculative schema. Health checks report process availability only, not dependency readiness, so they remain available when infrastructure is down.

## Mandatory API contract

The routes below are the stable competition contract. Only `GET /api/health` is implemented in Phase 1. Every other route is planned; clients must receive a real not-found response until it is implemented, never a fake success.

| Method | Path                                 | Phase 1 status / contract                                                       |
| ------ | ------------------------------------ | ------------------------------------------------------------------------------- |
| GET    | `/api/health`                        | Implemented; exact body `{ "status": "ok" }`                                    |
| POST   | `/api/auth/signup`                   | Planned; body `{ email, password, name }`; auth response `{ token, user }`      |
| POST   | `/api/auth/login`                    | Planned; body `{ email, password }`; auth response `{ token, user }`            |
| GET    | `/api/matches`                       | Planned                                                                         |
| GET    | `/api/matches/:id/balls?since=<seq>` | Planned; history `{ balls: [...] }`                                             |
| WS     | `/ws?matchId=<id>&since=<seq>`       | Planned; delivery message has `type: "ball"` and increasing integer `seq`       |
| POST   | `/api/matches/:id/predictions`       | Planned; body `{ innings, over, bucket }`; buckets exactly `0-5`, `6-10`, `11+` |
| GET    | `/api/matches/:id/leaderboard`       | Planned                                                                         |
| POST   | `/api/matches/:id/chat`              | Planned; body `{ text }`; abusive messages return HTTP 422                      |
| POST   | `/api/matches/:id/ask`               | Planned; body `{ question }`; response `{ answer: "..." }`                      |
| POST   | `/api/matches/:id/simulate`          | Planned; admin only                                                             |

Protected requests use `Authorization: Bearer <token>`. The permanent demo match ID is `demo`.

## Frontend design direction

Krikbuzz Live is a match-first, information-dense cricket platform inspired by ESPNcricinfo and Cricbuzz. Light theme is the default. Avoid marketing landing pages, oversized hero sections and generic SaaS dashboard aesthetics.
