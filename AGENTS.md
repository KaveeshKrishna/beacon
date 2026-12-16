# Agent notes

Beacon is a Next.js 15 + PostgreSQL web app and a native Kotlin Android client.
If a gitignored `AGENTS.local.md` exists in the repository root, read it before planning builds, releases, or deployment changes for operator-specific VPS topology, resource constraints, and workflow rules.
The web app is stateless and supports two deployment layouts:

- **VPS (primary self-hosting path):** Docker Compose (`node:22-alpine` standalone) or Node.js 22 + systemd, Caddy / Cloudflare Tunnel, optional Neon DB + Cloudflare Worker failover. Read [docs/VPS.md](docs/VPS.md) before changing deployment behavior.
- **Managed:** Vercel + Neon. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## First commands

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

Android (requires JDK 17 and Android SDK 36):

```bash
cd android
./gradlew :app:testDebugUnitTest :app:assembleDebug :app:lintRelease
```

## Deployment invariants

- `npm run db:migrate` is the only production migration command. Never run
  `db:push` against a database with real data.
- A VPS sets `DATABASE_DRIVER=postgres` for local Postgres, or uses a
  `*.neon.tech` URL directly (selects the Neon HTTP driver automatically).
- `DATABASE_POOL_MAX` is optional; leave unset on a VPS so
  `src/lib/runtime-profile.ts` scales connections cleanly from RAM and CPUs.
- `NEXT_PUBLIC_*` values are inlined at build time. Rebuild after changing one.
- On a VPS, bind Beacon to loopback (`127.0.0.1:8089` in `compose.yml` or
  `127.0.0.1:3000` bare-metal); keep Caddy in front (`TRUSTED_PROXY=forwarded`
  or `cloudflare` behind Cloudflare Tunnel).
- `SITE_MODE=private` keeps landing page components in source while rendering
  Sign In directly at `/` for personal/family deployments.
- Production VPS configuration lives in `.env` (`.env.production` remains
  supported for older installs).
- The maintenance route (`/api/cron/maintenance`) needs `CRON_SECRET`. The VPS
  timer runs every 10 minutes; Vercel Hobby needs an external scheduler.
- Preserve `ENCRYPTION_KEY` and `AUTH_SECRET` when migrating an existing
  deployment. Changing them invalidates encrypted fields, sessions, or device
  pairings. See [docs/VPS.md §13](docs/VPS.md#13-migrating-from-an-existing-vercel--neon-deployment).
- The Android release keystore is **not** in the repository. Do not generate a
  new one for an existing install; Android will reject the update. See
  [docs/VPS.md §11](docs/VPS.md#11-android-apk-and-in-app-updates).

## Layout

- `src/app` — App Router pages and API routes
- `src/components` — marketing, auth, app shell, maps, UI primitives
- `src/db` — Drizzle schema and the dual Neon/PostgreSQL client
- `src/lib` — auth, data queries, email, device commands, crypto
- `drizzle/` — SQL migrations; `drizzle.config.ts` loads `.env.local`, then
  `.env`, then `.env.production`
- `deploy/` — Docker/systemd templates, `auto-tune.sh`, Caddyfile, Cloudflare Worker Neon failover (`cloudflare-worker/`), maintenance/backup scripts, env template
- `android/` — Kotlin + Jetpack Compose client
- `test/` — Vitest unit tests

## Style

- Match the existing TypeScript/Kotlin style; keep comments about *why*, not
  *what*.
- Server-only modules import `server-only`.
- Do not log tokens, passwords, coordinates, email bodies, or full request
  bodies.
- Security-relevant changes need tests and a documentation update.
- Keep the AGPL headers/licensing intact.

## Do not commit

`.env`, `.env.production`, `android/keystore.properties`,
`android/beacon-release.jks`, APKs, database dumps, or personal domains.
