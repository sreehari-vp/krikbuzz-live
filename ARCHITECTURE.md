# Architecture and API contract

## Current architecture

```mermaid
flowchart LR
  Browser[React + TypeScript SPA] -->|/api via Vite proxy| API[Express API]
  API --> Health[GET /api/health]
  API -->|authentication| DB[(PostgreSQL via Prisma)]
  API -. Phase 4+ .-> Redis[(Redis)]
  Browser -. reserved future channel .-> WS[/ws WebSocket/]
  Shared[Shared TypeScript contracts] -. imported by .-> Browser
  Shared -. imported by .-> API
```

The web and API are separate npm workspaces with independent build configurations and responsibilities. The `shared` package exports health, error, and public authentication contracts, plus the stable demo match ID. In development, Vite forwards `/api` to port 4000. In production, Express serves `apps/web/dist` and retains API routing on one origin. The backend health endpoint has no database dependency.

## Phase 2 authentication

```mermaid
sequenceDiagram
  participant Browser
  participant API as Express API
  participant DB as PostgreSQL
  Browser->>API: POST /api/auth/signup
  API->>API: Validate, normalize, scrypt hash
  API->>DB: Insert FAN with unique email
  API-->>Browser: 201 {token, user}
  Browser->>API: GET /api/auth/me with Bearer token
  API->>API: Verify HS256, expiry, issuer, audience
  API->>DB: Load current user and role
  API-->>Browser: 200 {user}
```

The `User` table has UUID id, unique normalized email, display name, salted password hash, FAN/ADMIN role, and creation/update timestamps. Public responses map the internal role enum to lowercase values and exclude the password hash. The PostgreSQL unique index resolves concurrent signup races. Authentication middleware checks the JWT and loads the user for every protected request. Authorization middleware checks that database role and returns 401 for missing identity or 403 for insufficient privilege. The admin-check route verifies this boundary without implementing a simulator.

## Implemented choices

- Root npm workspaces coordinate install, scripts and shared dependency linking.
- Strict TypeScript settings are shared for Node packages; Vite uses strict browser-specific settings.
- `app.ts` constructs middleware and routes for test imports. `server.ts` owns the listener and signal shutdown.
- Zod validates phase-required environment settings at startup. Future secrets are optional.
- Helmet sets standard response security headers. CORS permits configured origins; credentials are disabled. Pino HTTP logs method/path and status while redacting authorization and cookie headers.
- JSON input is limited to 100kb by default. JSON errors are consistently shaped as `{ error: { code, message } }`; internal errors get generic client text.
- PostgreSQL 16 and Redis 7 are local Compose services with named volumes and health checks. Prisma 6 manages the User model and its initial migration. Redis is reserved for later phases.
- Design tokens use semantic CSS variables, which Tailwind exposes as named colors. The light theme overrides those variables.

## Planned data and delivery architecture

`User` is implemented. Future entities are `Match`, `Delivery`, `Prediction`, and `ChatMessage`. A match owns ordered deliveries; a user owns predictions and chat messages; a prediction references a match and user. Exact fields, constraints, and indexes for those future entities remain undecided.

The simulator will validate a control command, append one immutable delivery with an increasing match-local sequence, and derive the current scoreboard from persisted delivery events. A database transaction will protect event sequence allocation and dependent state.

Clients reconnect to `/ws?matchId=<id>&since=<seq>`. The service replays persisted events with `seq` greater than the supplied cursor before joining live broadcast, with an ordering boundary that avoids a replay/live gap. Delivery messages use `{ "type": "ball", "seq": <increasing integer>, ... }`. Redis Pub/Sub is planned to fan out match events across API instances; PostgreSQL remains the durable event source.

Prediction submissions use innings, over and one of `0-5`, `6-10`, `11+`. The server will close each prediction window before the over begins and enforce uniqueness/locking transactionally, using server time and persisted match state as authority.

AI answers will be grounded in current match state and selected delivery history, with explicit context limits and safe fallbacks. The AI provider will not be treated as an authoritative score source. User chat content will be validated and moderated before storage/broadcast.

## Security and scaling

Phase 2 hashes passwords with salted asynchronous scrypt, validates auth bodies, limits auth attempts per IP, verifies JWT signatures and current database roles, and redacts sensitive headers from request logs. JWT secrets remain server-only. The auth rate limiter is in memory, so horizontal API replicas will need a shared rate-limit store. Same-origin deployment simplifies browser CORS; configured CORS remains restrictive for development. Future replicas can share PostgreSQL persistence and Redis event fanout. Sticky sessions are not a substitute for cross-instance message distribution.

## Trade-offs

Express is intentionally small and familiar for a solo developer walkthrough. A single API serves static production assets to support one public URL, at the cost of tying frontend static delivery to API deployment. Only the User model exists now, avoiding speculative cricket schema. Health checks report process availability only, not dependency readiness, so they remain available when infrastructure is down. Session storage restores login in one browser tab, but browser-accessible tokens carry XSS risk; client logout clears local state without revoking an issued JWT before its 12-hour expiry.

## Mandatory API contract

The routes below are the stable competition contract. Health and signup/login are implemented as of Phase 2. Other competition routes remain planned; clients receive a real not-found response until implemented.

| Method | Path                                 | Phase 2 status / contract                                                       |
| ------ | ------------------------------------ | ------------------------------------------------------------------------------- |
| GET    | `/api/health`                        | Implemented; exact body `{ "status": "ok" }`                                    |
| POST   | `/api/auth/signup`                   | Implemented; body `{ email, password, name }`; 201 `{ token, user }`            |
| POST   | `/api/auth/login`                    | Implemented; body `{ email, password }`; 200 `{ token, user }`                  |
| GET    | `/api/matches`                       | Planned                                                                         |
| GET    | `/api/matches/:id/balls?since=<seq>` | Planned; history `{ balls: [...] }`                                             |
| WS     | `/ws?matchId=<id>&since=<seq>`       | Planned; delivery message has `type: "ball"` and increasing integer `seq`       |
| POST   | `/api/matches/:id/predictions`       | Planned; body `{ innings, over, bucket }`; buckets exactly `0-5`, `6-10`, `11+` |
| GET    | `/api/matches/:id/leaderboard`       | Planned                                                                         |
| POST   | `/api/matches/:id/chat`              | Planned; body `{ text }`; abusive messages return HTTP 422                      |
| POST   | `/api/matches/:id/ask`               | Planned; body `{ question }`; response `{ answer: "..." }`                      |
| POST   | `/api/matches/:id/simulate`          | Planned; admin only                                                             |

Protected requests use `Authorization: Bearer <token>`. The permanent demo match ID is `demo`.

Phase 2 also implements `GET /api/auth/me` returning `{ user }` for a valid Bearer token and `GET /api/auth/admin-check` returning 204 for admins, 403 for fans. The latter verifies role middleware without adding simulator behavior.

## Frontend design direction

Krikbuzz Live is a match-first, information-dense cricket platform inspired by ESPNcricinfo and Cricbuzz. Light theme is the default. Avoid marketing landing pages, oversized hero sections and generic SaaS dashboard aesthetics.
