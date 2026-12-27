# Cloud Deployment Guide — Krikbuzz Live

Target architecture (**single-origin, zero-cost initial deploy**):

- **Render** (single free Node.js 22 web service) — serves React SPA, Express REST API, WebSockets (`/ws`), Service Worker (`/sw.js`), and the demo T20 simulator from one origin over HTTPS/WSS.
- **Supabase** (free tier) — managed PostgreSQL 16 database (**only** PostgreSQL; app keeps its own JWT + scrypt auth).
- **Upstash** (optional, disabled by default) — managed Redis 7 (`rediss://`) for multi-instance scaling.
- **Google Gemini** (free tier via Google AI Studio) — moderation, grounded Ask, summaries, and limited commentary.

> **Important:** Do **not** deploy React and Express separately. Do **not** create Render PostgreSQL or paid Redis in `render.yaml`.

---

## A. Supabase setup (PostgreSQL)

1. Create a free project at Supabase in a region close to your Render region (e.g., **Singapore** `ap-southeast-1`).
2. Wait for provisioning, then open **Connect** → **Session pooler** (IPv4-compatible, **port `5432`**).
   - **Do NOT use Transaction pooler (`6543`)** — our app uses `pg_advisory_xact_lock`, `Serializable` transactions, and `RepeatableRead` snapshots.
   - **Do NOT use Direct connection (`db.<ref>.supabase.co:5432`)** unless you have IPv6 connectivity or the paid IPv4 add-on; Render free services require IPv4.
   - **`DIRECT_URL` is NOT required.** One Session Pooler `DATABASE_URL` handles both runtime queries and `prisma migrate deploy`.
3. Append SSL and pool-limit parameters:
   ```text
   postgresql://postgres.<ref>:<URL_ENCODED_PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require&connection_limit=5
   ```
4. Apply the 6 committed migrations **once** from your local terminal (never `migrate dev`, never `db push`, never `migrate reset`):
   ```powershell
   $env:DATABASE_URL="postgresql://postgres.<ref>:<PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require&connection_limit=5"
   cmd /c "npm run db:migrate:deploy"
   ```
5. Optionally pre-seed the stable `demo` match (also runs automatically and idempotently on API startup via `DemoScheduler` → `ensureDemoMatch()`):
   ```powershell
   cmd /c "npm run db:seed:demo"
   ```
6. **Never run `npm run db:seed` against production** (`seed.ts` throws an error when `NODE_ENV=production`). To create a disposable evaluator **fan** account, sign up normally via the deployed `/signup` page using a throwaway email and strong password (never publish your personal email or any admin account password).

---

## B. Render setup (single Node.js web service)

You can deploy via Blueprint using the committed [render.yaml](../render.yaml) or configure manually:

| Setting           | Exact value                                         |
| ----------------- | --------------------------------------------------- |
| Repository        | `https://github.com/sreehari-vp/krikbuzz-live`      |
| Branch            | `main`                                              |
| Root Directory    | `.` (repository root)                               |
| Runtime           | Node.js **22** (`NODE_VERSION=22`)                  |
| Instance Plan     | **Free**                                            |
| Build Command     | `npm ci --include=dev && npm run build`             |
| Start Command     | `node apps/api/dist/production.js`                  |
| Health Check Path | `/api/health` (must return exact `{"status":"ok"}`) |

> **Why `--include=dev`?** When `NODE_ENV=production` is set, plain `npm ci` skips `devDependencies` (TypeScript, Vite, and Prisma CLI), causing the build to fail.
>
> **Why `node apps/api/dist/production.js`?** Avoids running `npm run start`, which rebuilds on every boot and wastes free-tier startup time/memory. `server.ts` binds to `0.0.0.0` and honors Render's injected `PORT`.

Set the `sync: false` secrets in the Render dashboard:

- `DATABASE_URL` — your Supabase Session Pooler URI (with `?sslmode=require&connection_limit=5`).
- `CORS_ORIGIN` — your exact Render HTTPS origin (e.g., `https://krikbuzz-live.onrender.com`, no trailing slash).
- `GEMINI_API_KEY` — your free-tier Google AI Studio key (leave empty only if setting `AI_PROVIDER=disabled`).
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` — optional; leave blank if Web Push is not enabled.

---

## C. Production environment variable checklist

Every variable below is validated directly by `apps/api/src/config/env.ts` (zero invented names).

### Mandatory

| Variable                 | Req | Placeholder / Default                                 | Source                       | Secret |
| ------------------------ | --- | ----------------------------------------------------- | ---------------------------- | ------ |
| `NODE_ENV`               | Yes | `production`                                          | Hardcoded in `production.ts` | No     |
| `PORT`                   | Yes | Injected by Render (e.g., `10000`)                    | Render platform              | No     |
| `DATABASE_URL`           | Yes | `postgresql://...?sslmode=require&connection_limit=5` | Supabase Session Pooler      | Yes    |
| `JWT_SECRET`             | Yes | 32+ random chars                                      | Render `generateValue: true` | Yes    |
| `CORS_ORIGIN`            | Yes | `https://<your-app>.onrender.com`                     | Your deployed Render URL     | No     |
| `SIMULATION_ENABLED`     | Opt | `true`                                                | Default `true`               | No     |
| `SIMULATION_INTERVAL_MS` | Opt | `2000` (50–3000)                                      | Default `2000`               | No     |
| `INSTANCE_ID`            | Opt | `api-1`                                               | Unique per instance          | No     |

### Free-tier Gemini AI

| Variable                    | Req  | Default                 | Notes                                     | Secret |
| --------------------------- | ---- | ----------------------- | ----------------------------------------- | ------ |
| `AI_PROVIDER`               | Opt  | `gemini`                | Set `disabled` to guarantee 0 AI calls    | No     |
| `GEMINI_API_KEY`            | Cond | empty                   | Google AI Studio free-tier key            | Yes    |
| `AI_MODERATION_MODEL`       | Opt  | `gemini-3.5-flash-lite` | Verified free-tier model                  | No     |
| `AI_ASK_MODEL`              | Opt  | `gemini-3.5-flash-lite` |                                           | No     |
| `AI_COMMENTARY_MODEL`       | Opt  | `gemini-3.5-flash-lite` | Free tier covers ~1.9% of 24/7 `2 s` play | No     |
| `AI_SUMMARY_MODEL`          | Opt  | `gemini-3.5-flash-lite` |                                           | No     |
| `AI_GLOBAL_RPM` / `RPD`     | Opt  | `14` / `800`            | Shared budget guard                       | No     |
| `AI_MODERATION_RPM` / `RPD` | Opt  | `15` / `300`            | Highest priority                          | No     |
| `AI_ASK_RPM` / `RPD`        | Opt  | `6` / `250`             | Interactive priority                      | No     |
| `AI_SUMMARY_RPM` / `RPD`    | Opt  | `2` / `80`              | Completed innings                         | No     |
| `AI_COMMENTARY_RPM` / `RPD` | Opt  | `4` / `200`             | Background batch (`comm-v2`)              | No     |
| `AI_COMMENTARY_ENABLED`     | Opt  | `true`                  | Set `false` to save DB space & AI quota   | No     |
| `AI_SUMMARY_ENABLED`        | Opt  | `true`                  |                                           | No     |

### Optional Redis (Upstash) & Web Push

| Variable                  | Req  | Default                       | Notes                                            | Secret |
| ------------------------- | ---- | ----------------------------- | ------------------------------------------------ | ------ |
| `REDIS_ENABLED`           | Opt  | `false`                       | Keep `false` for initial single-instance deploy  | No     |
| `REDIS_URL`               | Cond | `rediss://...`                | Upstash TLS URL (`ioredis` supports `rediss://`) | Yes    |
| `REDIS_KEY_PREFIX`        | Opt  | `krikbuzz:dev`                | Use `krikbuzz:prod` in cloud                     | No     |
| `SIMULATOR_LOCK_TTL_MS`   | Opt  | `6000`                        | Distributed lease TTL                            | No     |
| `SIMULATOR_LOCK_RENEW_MS` | Opt  | `2000`                        | Distributed lease renewal                        | No     |
| `VAPID_PUBLIC_KEY`        | Opt  | empty                         | From `npx web-push generate-vapid-keys`          | No     |
| `VAPID_PRIVATE_KEY`       | Opt  | empty                         | Server-only; never commit or prefix with `VITE_` | Yes    |
| `VAPID_SUBJECT`           | Opt  | `mailto:admin@krikbuzz.local` | Contact URI for push services                    | No     |

---

## D. Optional Upstash Redis compatibility & command estimate

- `ioredis` automatically enables TLS when `REDIS_URL` starts with `rediss://`.
- **Estimated continuous 24/7 Redis command count** (single leader + `2 s` cadence):
  - Leader lock renewal (`SIMULATOR_LOCK_RENEW_MS=2000`): ~`43,200` commands/day
  - Tick renew + ball event publish: ~`86,400` commands/day
  - Pub/Sub fanout + `claimJob` dedup: ~`20,000–45,000` commands/day
  - **Total:** ~`130,000–175,000` commands/day (**~4M–5.2M/month**) — **exceeds typical Upstash free-tier caps (~500k/month)**.
- Therefore, **keep `REDIS_ENABLED=false` for the initial single-instance free deployment**. All mandatory features work via PostgreSQL replay and in-process rate limits.

---

## E. Measured database storage growth & uptime risks

**Measured from local PostgreSQL `krikbuzz_live` (`pg_stat_user_tables`, read-only):**

- `Ball`: `2,698` rows → `512 kB` data + `656 kB` indexes = `1,200 kB` (**~455 bytes/ball**)
- `BallCommentary`: `535` est. rows → `128 kB` data + `208 kB` indexes = `368 kB` (**~704 bytes/row**)
- `BatterInningsStats`: `275` rows / `25` innings → `96 kB` (**~357 bytes/row**)
- `BowlerInningsStats`: `150` rows / `25` innings → `64 kB` (**~437 bytes/row**)
- Total current DB size: `10 MB` (including PostgreSQL system catalogs).

**Estimated 24/7 growth at `2 s` cadence (`43,200` balls/day):**

- Without per-ball `BallCommentary` rows: **`~22 MB/day`** → **`~770 MB` over 35 days** (exceeds Supabase's `500 MB` free limit if run continuously 24/7).
- With per-ball `BallCommentary` rows: **`~52 MB/day`** → **`~1.8 GB` over 35 days**.
- On a sleeping free Render instance, actual writes depend on active viewer traffic. **Monitor Supabase disk usage closely** before January 31, 2027 (and set `AI_COMMENTARY_ENABLED=false` if conserving storage).

**Free Render sleep / cold-start limitation:**

- Free Render web services spin down after inactivity (~15 minutes). While asleep, the simulator pauses (no balls generated). On the next request, Render wakes the service (cold start), `DemoScheduler` resumes automatically from PostgreSQL `Match.latestSeq` with zero lost history or sequence resets. Do **not** claim uninterrupted 24/7 simulation or deploy artificial keep-alive pingers against provider terms.

**Reverse proxy note:** Behind Render's proxy, `req.socket.remoteAddress` reflects the proxy IP unless `trust proxy` is configured explicitly, so anonymous IP-based rate limits (auth/Ask) may be shared across viewers until proxy trust is tuned.

---

## F. Post-deployment verification checklist

1. `GET https://<app>/api/health` → `200` exact `{"status":"ok"}`.
2. Open `https://<app>/`, `/match/demo`, `/predictions`, `/leaderboard` directly (refresh each route).
3. Confirm live score advances automatically over `wss://<app>/ws?matchId=demo&since=...`.
4. Test `/signup` (disposable evaluator fan account), `/login`, reload session restoration, and `/logout`.
5. Submit a prediction, wait for over completion, verify points & leaderboard update.
6. Test chat (safe message + rate limit) and Ask the Match (grounded answer + Voice Ask mic).
7. Verify `GET https://<app>/api/nope` returns `404` JSON.
8. Check mobile (`360–390px`) and desktop (`1280–1440px`) layouts in light and dark modes.

---

## H. Actual production deployment (2026-12-27)

- **Live URL:** https://krikbuzz-live-eohu.onrender.com
- **Infrastructure:** Render Free Node.js 22 (Singapore) + Supabase PostgreSQL 17.12 Session Pooler `port 5432` (Tokyo) + free-tier Gemini (`gemini-3.5-flash-lite`) + single-instance mode (`REDIS_ENABLED=false`).
- **Initial cloud cadence (`SIMULATION_INTERVAL_MS=2000`):** `3,230–3,457 ms` (mean `3,289.05 ms`), above the `3,000 ms` target due to `~1.2–1.4 s` cross-region Singapore ↔ Tokyo transaction RTT.
- **Tuned cloud benchmark (`SIMULATION_INTERVAL_MS=1200`, `ws-cloud-bench.mjs`, `seq 366–385`):** `50` clients, `20` deliveries, **1,000/1,000** observations, `0` missing/duplicates/out-of-order/errors/unexpected closes.
  - **Cadence (3-second target MET):** min `2,433 ms`, mean **`2,562.42 ms`**, max **`2,914 ms`**.
  - **Offset-adjusted latency (strict 1-second target NOT fully met):** median `699 ms`, mean `1,083.21 ms`, P95 `3,746 ms`, P99 `6,907 ms`, max `8,576 ms` (HTTP `Date` header has 1-second resolution).
  - **Clock-independent fanout spread:** median `14 ms`, P95 `5,073 ms`, max `6,622 ms`.
- **Observed initial production DB size:** `12 MB` at `149` balls, `148` commentaries, `1` summary, `2` predictions, `2` chats, `2` users.
- **Note:** Local single-instance (`max 35 ms`) and two-instance Redis (`max 41 ms`, failover `1,344 ms`) loopback results remain distinct from public cloud internet latency. No guaranteed uninterrupted uptime is claimed on Render Free.

## G. Troubleshooting

| Symptom                           | Likely cause & fix                                                                      |
| --------------------------------- | --------------------------------------------------------------------------------------- |
| `ENETUNREACH` / IPv6 error        | Used Supabase Direct URL instead of **Session Pooler (`port 5432`)**                    |
| Advisory lock / prepared stmt err | Used Transaction Pooler (`6543`) instead of **Session Pooler (`5432`)**                 |
| `tsc` / `vite` not found on build | Missing `--include=dev` on `npm ci` while `NODE_ENV=production` is set                  |
| SSL connection refused            | Add `?sslmode=require` to `DATABASE_URL`                                                |
| `403` on WebSocket upgrade        | Ensure `CORS_ORIGIN` matches the exact `https://<app>.onrender.com` origin              |
| `503` on chat submission          | Expected fail-closed behavior when `GEMINI_API_KEY` is missing or free quota is reached |
| First request takes 30–50 s       | Render free-tier cold start after idle sleep                                            |
