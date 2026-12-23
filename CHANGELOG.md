# Changelog

All notable changes to Beacon are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

Because Beacon handles location data and device control, security-relevant changes are called out explicitly.

---

## [Unreleased]

### Added

- **Static, browser-only interactive demo (`beacon-demo/`, `src/lib/demo/`, `src/components/demo/`).** Builds Beacon's Next.js 15 web console with `NEXT_PUBLIC_DEMO_MODE=1` (`output: "export"`) into a self-contained static bundle using fabricated Portland, OR telemetry, client-side `fetch` and `EventSource` shims, synthetic JPEG evidence captures, a 15-second live movement/command simulator, and strictly in-memory session state that resets on page refresh. Production `next build` / Docker standalone builds are unaffected, and `beacon-demo/` is excluded via `.dockerignore`.

---

## 0.3.1 — 2026-12-16

### Fixed

- **False "has gone quiet" alerts inside 60-minute geofences (`src/lib/presence.ts`, `deploy/cloudflare-worker/src/index.ts`, `TrackingScheduler.kt`, `SyncEngine.kt`).**
  - Aligned the adaptive offline-alert threshold in both `resolvePresenceWindows` and the Cloudflare failover Worker with `expected * 2 + 15` minutes (`135` minutes for a 60-minute inside-geofence interval, up from `105` minutes) and raised the `onlineWindowMinutes` formula (`max(12, round(expected * 1.65) + 4)` = `103` minutes for 60 min) so normal WorkManager flex and Android Doze delays do not trigger false "Stale signal" flags or quiet-device emails while keeping tight 45-minute thresholds outside fences.
  - Clamped WorkManager periodic flex to `interval / 4` (`5–15` min instead of `interval / 2` = `30` min), reducing max zero-Doze gaps on 60-minute schedules from `90` to `75` minutes (`TrackingIntervals.periodicFlexMinutes`).
  - Fixed `SyncEngine.runLocked` capturing `intervalBefore` *after* `prefs.observeGeofence()` already mutated `insideGeofenceId`, which had prevented geofence enter/exit crossings from rescheduling WorkManager / `TrackingService` cleanly.
  - Ensured scheduled `SyncTrigger.PERIODIC` runs send a lightweight heartbeat when no new point was queued (after a 5-minute floor) and hand off a single `NetworkType.CONNECTED` urgent sync when transiently offline rather than silently waiting another full 60-minute period.
- **`Locate now` & `Sync now` command reliability and SSE updates (`CommandHandler.kt`, `SyncEngine.kt`, `GET /api/device/commands`, `device-detail.tsx`).**
  - `LOCATE_NOW` now passes `bypassLastKnownCache = true`, updates stationary/geofence state on the captured fix, and flushes the location queue **before** acknowledging `completed` so the dashboard's `Last fix` updates immediately when SSE notifies completion.
  - `SYNC_NOW` and manual app **Sync now** (`SyncTrigger.MANUAL_SYNC`) now guarantee a telemetry heartbeat (`Last check-in`, battery, network, SIM, cadence, config) when the queue is empty even within 25 minutes of a prior check-in, while preserving zero-GPS battery optimization.
  - `GET /api/device/commands` now updates `lastSeenAt` and clears resolved offline alert state consistently with the Cloudflare Worker failover path, and `DeviceDetail` queues overlapping full location reloads and keeps post-command burst polling active until commands actually leave `pending`/`delivered`.
- **UI and documentation clarity (`overview-tab.tsx`, `geofences-tab.tsx`, `settings-tab.tsx`, `BeaconApp.kt`, `BeaconViewModel.kt`, `docs/`).**
  - Added explicit subtitles distinguishing **Locate now** (`Fresh GPS fix`) from **Sync now** (`Status & queue (no GPS)`), clarified that website **Notify on enter / Notify on exit** (plus **Settings → Notifications → Geofence transitions**) govern geofence email delivery while Android's **Instant fence alerts** toggle only controls fast OS/motion/Wi-Fi wake-ups, and synchronized `docs/API.md`, `docs/ANDROID.md`, `docs/ARCHITECTURE.md`, `docs/OPERATIONS.md`, `docs/EMAIL.md`, `docs/LIMITATIONS.md`, `docs/DEPLOYMENT.md`, and `deploy/cloudflare-worker/README.md`.

---

## 0.3.0 — 2026-12-15

### Added

- **Cadence-aware presence & adaptive offline alerts (`src/lib/presence.ts`, `src/lib/notifications.ts`, `deploy/cloudflare-worker/`).** Devices attach their active cadence (`effectiveIntervalMinutes`, `cadenceMode`, geofence status, and `motionState`) to location batches and heartbeats (`devices.config.cadence`). Both the server and Cloudflare failover Worker scale online/stale/offline thresholds (`online = max(15, round(expected * 1.6) + 5) min`, `stale = max(25, expected * 3 + 10) min`) and support per-device `offlineAlertMode` (`auto` adaptive threshold `max(configured, expected * 2 + 15) min` vs `fixed`), eliminating false "Needs attention" flags and offline emails when phones check in every 60 minutes indoors while tightening promptly to 5-minute outside-fence tracking.
- **Zero-DB Server-Sent Events console updates (`GET /api/events`, `GET /api/overview`, `GET /api/activity`, `src/components/app/live-app-provider.tsx`).** Dashboard Overview, sidebar/mobile counters, Activity feed, Pairing panel, and Device Detail tabs refresh automatically via lightweight in-memory SSE invalidations (paused when browser tabs are hidden) plus a short 2.5-second burst poll right after queuing a remote command (`SYNC_NOW`, `LOCATE_NOW`, etc.), with zero idle Neon/Postgres queries.
- **Instant Firebase config sync pushes (`src/lib/push.ts`, `BeaconMessagingService`).** Editing geofences, device settings, or tracking profiles sends a normal-priority cooldown-gated `config_sync` FCM wakeup (`commandOnly = true`), applying updated policies promptly without triggering an extra GPS fix.
- **Zero-permission stationary battery optimization (`StationaryTracker.kt`, `TrackingService.kt`).** Pure displacement/duration stillness classification (`>= 2` fixes within `35 m` over `>= 3 min` while unplugged) steps `< 15 min` outside-fence intervals up from 5 min to 20 min, releases continuous `LocationManager` GPS+network listeners during normal operation in favor of batched balanced Fused updates while moving, and pauses listeners during stillness until hardware `Sensor.TYPE_SIGNIFICANT_MOTION` wakes the service cleanly.

### Fixed

- **Find My distance & live origin freshness (`BeaconViewModel.kt`, `AccountUi.kt`, `FindMyMap.kt`, `GET /api/mobile/devices`).** Unblocked sibling device loading from parallel GPS sampling, expired stale cached origins after 10 minutes, lifted Play Services `FusedLocationProviderClient` + `LocationManager` `rememberLiveOrigin` (`180 s` GPS dominance, `LifecycleResumeEffect` permission restart) across both sibling cards and `DirectionView`, added `FindMyMap` origin-shift camera re-framing (`> 0.001°`), returned cadence-aware `staleAfterMinutes`/`expectedIntervalMinutes` to sibling cards, and labeled aerial measurements explicitly as `straight-line` alongside Maps road-route handoffs.
- **FCM Doze handoff & unnecessary network-restore GPS fixes.** Handed `LOCATE_NOW` and urgent pushes directly to expedited `BeaconWorker` jobs instead of letting the ~18s FCM service window cancel cold GPS locks, fixed `BeaconApplication` network-available callbacks from acquiring GPS fixes when the encrypted upload queue is empty, and tightened `/api/devices/[id]/locations` `since` upper bounds (`+10 min`) to match ingest clock skew.

### Verification

- Web & Worker: `npm run typecheck`, `npm run lint`, `npm test` (`15 files, 95 tests`), `deploy/cloudflare-worker` TypeScript check, and `wrangler deploy --dry-run`.
- Android: `StationaryTrackerTest` alongside existing JVM unit tests, release lint, and tagged APK build automated in `.github/workflows/ci.yml` and `.github/workflows/release-android.yml` (`versionCode 14`, `versionName 0.3.0`).

---

## 0.2.2 — 2026-12-15

### Fixed

- **Geofence alert toggle clarity & UI consistency (`web` + `android`).** Renamed the saved-fences list card to `Saved geofences` and aligned per-fence switches (`Notify on enter` / `Notify on exit`, uniform switch sizing) with the `Add a geofence` form (`New fence alerts`), while clarifying that email alerts follow account notification settings and both toggles may be turned off for interval-only fences. Standardized command button labels (`Locate now`, `Sync now`, `Request photo`), aligned tracking profile names between Web and Android (`Low power`, `Balanced`, `High frequency`), updated lost-mode exit copy to reference the configured tracking profile, and aligned the low-battery email/attention description and Overview threshold with the server's `<= 15%` alert rule.
- **Dependabot CI compatibility (`.github/dependabot.yml`).** Grouped `org.jetbrains.kotlin.*` Gradle plugin updates together so Compose compiler and Kotlin Android plugins advance atomically, grouped worker/Android minor & patch updates, and ignored unsupported major bumps (`gradle-wrapper >= 9`, `com.android.application >= 9`, `next >= 16`, `eslint-config-next >= 16`, `eslint >= 10`, `typescript >= 6`, `@types/node >= 23`, `@cloudflare/workers-types >= 5`, and `node` major image jumps beyond 22 LTS).

---

## 0.2.1 — 2026-12-15

### Fixed

- **Cloudflare Worker failover protocol & proxy fixes (`deploy/cloudflare-worker/`).** Restored streaming pass-through on non-failover `/api/device/*` routes (fixing body loss on `/pair`, `/photos`, `/geofences`, `/unpair`, and `/reconnect/*`), switched Worker responses to standard `{ ok: true, data }` / `{ ok: false, error }` JSON envelopes expected by Android `ApiClient`, stopped `POST /api/device/commands/ack` from claiming and dropping pending commands, fixed millisecond truncation on `timestamptz` comparisons, enforced request/method/size checks cleanly, added Neon geofence evaluation + `geofence_events` recording (`notified_at = NULL` for VPS maintenance email dispatch) + `device_alert_state` resolution during failover, and preserved Android's unsynced `fcmToken` flag when an ingest was handled by the edge failover worker.
- **Android reboot, verification, and Lost Mode reliability.** Fixed `GeofenceMonitor` skipping re-registration after reboots/location toggles by incorporating `BOOT_COUNT` and failure listeners; fixed `BootReceiver` + `TrackingService` failing silently on Android 15+ (`targetSdk 36`) when `lostMode` is active at boot by keeping WorkManager fallbacks armed until `startForeground()` actually succeeds; persisted claimed commands encrypted locally across `BeaconMessagingService` wake windows so a timed-out `LOCATE_NOW` is never dropped; bypassed the 5-minute `lastKnown` cache on `SyncTrigger.FENCE_VERIFY` so 25-second candidate exit checks always collect a fresh fix; fixed two-way `BeaconControlWorker` interval rescheduling, `0%` battery skip boundary, startup double-polling in `TrackingService`, inline `goAsync()` shutdown last-gasp flush in `PowerStateReceiver`, and recent GPS dominance across low-power fixes in `LocationSampler`.
- **Find My map, lock-screen callback, and dashboard UI polish.** Added accuracy rings, scroll-conflict handling inside vertical scrolling, lifecycle symmetry, and non-snapping camera updates to `FindMyMap`; kept `rememberLiveOrigin` from resetting on 15-second sibling refreshes and smoothed raw accel/mag compass fallbacks; added Android lock-screen `"Call owner"` action + Lost Mode message on the persistent notification alongside stricter `contactNumber` validation; fixed closed-signup HTTP `403` and public CTA suppression across `/security`, `/privacy`, `/terms`, and landing pages when `ALLOW_SIGNUPS=false`; and fixed web timeline scrubber resets, map re-centering on `Live`, and tab cancellation guards.

### Security & Infrastructure

- **Container & script hardening.** Switched container healthchecks to `/api/health/live` (eliminating ~2,880 daily Neon DB wakes from 30s Docker probes), expanded `.dockerignore` to exclude deploy/test/secret patterns, added `pids_limit: 128` and `uid/gid=1001` `tmpfs` ownership in `compose.yml`, stripped client `Cf-Connecting-Ip` in Caddy Option A (`deploy/Caddyfile`), switched `deploy/beacon-maintenance.sh` to stdin `--config -` (preventing `CRON_SECRET` exposure in `ps`) and `deploy/beacon-backup.sh` to temporary `PGPASSFILE` + atomic `.tmp` rename + `flock`, added systemd privilege restrictions, rejected unedited `CHANGE_ME`/`replace-with-*` secrets in `src/lib/env.ts` and `.env.example`, and kept documentation synchronized across `docs/`, `SECURITY.md`, `CONTRIBUTING.md`, and `THIRD_PARTY_NOTICES.md`.

---

## 0.2.0 — 2026-12-15

### Fixed

- **Random geofence enter/exit alerts indoors.** Removed the single-fix `"deep"` shortcut in both `src/lib/geofence-state.ts` and Android `GeofenceEvaluator`; tightened accuracy gate (`min(350, max(40, radius * 0.45))`) and `1.15σ` hysteresis (`min(max(acc * 1.15, 30), radius * 0.35)`), enforced a 20-second minimum gap between confirmation fixes (`GEOFENCE_CONFIRM_GAP_MS`) and a 150-minute pending expiration (`GEOFENCE_PENDING_TTL_MS`), eliminated unbounded `lastKnownLocation` staleness fallbacks, prevented coarse `NETWORK_PROVIDER` updates from overriding recent accurate GPS fixes, and switched `POST /api/device/locations` to chronological batch evaluation (`evaluateGeofenceBatch`).
- **Find My direction & distance confusion.** Replaced Euler `SensorManager.getOrientation()` (which suffered gimbal lock when held upright) with 3D rotation-matrix vector projection (`CompassMath`) accounting for display rotation, sensor accuracy calibration warnings (`SENSOR_STATUS_UNRELIABLE` / `LOW`), and `TYPE_GEOMAGNETIC_ROTATION_VECTOR` / accelerometer+magnetometer fallbacks. Added live foreground origin GPS while `DirectionView` is visible, 15s automatic device refresh, a dual-pin MapLibre overview (`FindMyMap`), and explicit straight-line vs road-route labeling.
- **Excessive phone battery drain and serverless CPU usage.** Removed the 24/7 foreground service previously launched by `instantFenceAlerts` in Automatic mode (`TrackingScheduler` now only runs `TrackingService` for Lost Mode or explicit `<15` min intervals); added Play Services `FusedLocationProviderClient` + `GeofencingClient` with hardware `Sensor.TYPE_SIGNIFICANT_MOTION` + Wi-Fi transition triggers and 25-second `PENDING` verification workers as a Play-Services-free path; added a `<=15%` low-battery GPS skip for routine fixes; coalesced heartbeat metadata and optional `fcmToken` into `POST /api/device/locations`; eliminated background `/api/mobile/devices` polling in favor of `mobileSessionActive` on runtime config; paused web tab polling when hidden (`document.visibilityState`); and avoided redundant `device_alert_state` writes.

### Added

- **Optional Firebase Spark FCM push wake-ups (`FcmBridge` + `BeaconMessagingService`).** Guarded cleanly so open-source builds without `google-services.json` still compile and fall back to polling (`30` / `60` min) while reducing FCM-enabled control polls to a 12-hour safety check.
- **Private single-owner mode (`SITE_MODE=private`)** keeping marketing landing-page components intact in source while serving Sign In (or redirecting verified sessions to `/app`) on `/`, hiding public signup links when `ALLOW_SIGNUPS=false`, and excluding indexing in `robots.ts` / `sitemap.ts`. Set `TRUSTED_PROXY=cloudflare` when running behind Cloudflare Tunnel.
- **Lost Mode & recovery upgrades.** Dashboard optional `message` and `contactNumber` on `LOST_MODE_ON` with an `ACTION_DIAL` callback button on the Android `LostScreen`, `PowerStateReceiver` for last-gasp low-battery / pre-shutdown flushes, history timeline scrub slider on the web device map, and eSIM protection guidance.
- **Low-spec VPS Docker stack & edge resilience.** Standalone `Dockerfile`, hardened `compose.yml`, `src/lib/runtime-profile.ts` + `deploy/auto-tune.sh` (scaling pool ceiling and Node heap automatically from RAM/CPU), `.env` standard production file support, [deploy/cloudflare-worker/](deploy/cloudflare-worker/) for free Cloudflare Worker failover straight to Neon DB during home VPS outages, and `.github/workflows/release-android.yml` automated signed APK releases + JVM unit tests in CI.

### Verification

- Web: `npm run typecheck`, `npm run lint`, `npm test` (79 tests across 12 test files), and capped `npm run build` (`NODE_OPTIONS=--max-old-space-size=1024`) pass inside `node:22-alpine`.
- Android JVM unit tests (`GeofenceEvaluatorTest`, `CompassHeadingTest`, etc.) and release lint/build automated cleanly in GitHub Actions (`.github/workflows/ci.yml` and `.github/workflows/release-android.yml`).

---

## Unreleased (pre-0.2.0 VPS prep)

### Added

- **Self-hosted VPS deployment path.** Beacon now runs on a single Linux host with Node.js 22, PostgreSQL, Caddy, and systemd, alongside the existing Vercel + Neon deployment. [docs/VPS.md](docs/VPS.md) is the complete install, migration, backup, and upgrade runbook.
- Deployment templates in [`deploy/`](deploy/): the application unit (`beacon.service`), 10-minute maintenance timer, daily backup timer, Caddyfile with TLS and forwarded-header rewriting, and a production environment example.
- `DATABASE_DRIVER` (`postgres` or `neon`) and `DATABASE_POOL_MAX` configuration. A `*.neon.tech` URL still selects Neon's HTTP driver; other URLs default to the standard PostgreSQL wire protocol via `postgres.js`.

### Security

- **Next.js 15.5.29.** Replaces 15.5.28 to fix three advisories that matter for self-hosting: an SVG rejection bypass in the image optimizer, HttpOnly cookie exposure through an internal response header on Edge runtime routes, and cross-client response injection when forwarding fetched responses. `npm audit` reports zero vulnerabilities after the dependency refresh.

### Documentation

- Registration and privacy copy now describe both VPS and Vercel hosting.
- Architecture, operations, deployment, security, threat-model, limitation, email, and API docs describe local PostgreSQL and systemd timers where they previously assumed Vercel + Neon.

### Verification

- Web: `npm run typecheck`, `npm run lint`, `npm test` (70 tests across 10 files), and `npm run build` pass with Next.js 15.5.29. `npm audit` reports no vulnerabilities.
- Database: the full migration chain applied to an empty PostgreSQL 17 server, and the standard `postgres.js` driver connected as a non-superuser role and queried the resulting schema (20 tables). This exercises `DATABASE_DRIVER=postgres`, `.env` loading in `drizzle.config.ts`, and `sslmode=disable` on loopback.
- Not run: a full browser session against a VPS, Caddy certificate issuance, and the `pg_dump`/`pg_restore` migration steps against a real Neon dump. The checklist in [docs/VPS.md §16](docs/VPS.md#16-verification-checklist) covers those on the target host.

---

## 0.1.9 — 2026-11-17

### Fixed

- **False geofence enter/exit alerts.** The server no longer treats a single fix as truth. A fix must be accurate enough for the fence size, must move beyond a deadband around the radius, and a shallow edge crossing must be seen twice before it changes state. A 900 m fix can no longer move a 250 m home fence, and indoor jitter across the raw radius produces no event.
- **Out-of-order and duplicate evaluation.** Each fence now stores the timestamp of the last evaluated fix. A late offline batch, a retried upload, or an older concurrent `after()` task is ignored instead of reversing newer state. State changes use a compare-and-set update, so two concurrent evaluations cannot both insert the same transition.
- **First observation never alerts.** Creating a fence, editing its geometry, or upgrading to this rule set establishes a baseline instead of looking like a crossing. Geometry edits also clear the pending candidate and the watermark.
- **Late batches no longer move device telemetry backwards.** `lastLocationAt`, battery, charging, and network state only advance when the batch's newest point is newer than the last accepted fix. `lastSeenAt` still records every contact.
- **A rejected batch can no longer stall history forever.** HTTP `400`, `413`, `415`, and `422` are treated as permanent for the current batch: the rows are dropped with the server's reason recorded, and newer points continue uploading. `408`, `429`, `5xx`, and network failures remain retryable.
- **Missed check-ins while stationary.** The foreground service now has a once-a-minute cadence ticker. If Android suppresses location callbacks because the phone has not moved, the ticker requests the documented check-in anyway. The service also runs one immediate sync when it starts.
- **Duplicate queue rows from `lastKnownLocation`.** A fix with the same timestamp, coordinates, and accuracy as the last enqueued fix is not queued again.

### Changed

- **Adaptive fence watcher.** Near a fence edge (within 250 m of any boundary) or with no baseline, the watcher requests GPS and network fixes every two minutes with a 50 m displacement filter. Deep inside or far outside, it requests network fixes every five minutes with a 100 m displacement filter; GPS is used only when the network provider is unavailable. Lost mode remains 30-second high accuracy.
- **Staged low-power sampling.** A routine check-in asks the network provider first for up to seven seconds and only starts GPS for the remaining eight seconds when no acceptable network fix arrived. High-accuracy sampling is unchanged.
- **Profile-based control worker.** The command-only worker polls every 30 minutes on the `low` profile and every 15 minutes on `balanced` and `high`. Command latency on `low` can therefore be up to about 30 minutes, documented in [LIMITATIONS.md](docs/LIMITATIONS.md).
- **The phone uses the same fence rules as the server.** Pending state, its start time, and the fix watermark are cached next to the confirmed fence id, and a crossing only triggers an immediate upload after confirmation.
- The web and Android fence editors explain indoor jitter and recommend 150–250 m for a home.

### Added

- `geofences.pending_inside`, `geofences.pending_since`, and `geofences.last_fix_at`.
- `src/lib/geofence-state.ts` and the matching Android `GeofenceEvaluator` with JVM tests.

### Migration

- Apply `drizzle/0005_old_juggernaut.sql` before deploying this server build. It adds three nullable columns and no indexes; existing rows work unchanged. The first accepted fix after the upgrade establishes a baseline for each fence, so the upgrade itself cannot send an alert.
- Deploy the server before publishing the APK. A 0.1.8 client keeps working, but only 0.1.9 uploads support the new cadence and queue handling.

### Verification

- Web: `npm run typecheck`, `npm run lint`, `npm test` (70 tests across 10 files), and `npm run build` pass.
- Android: `:app:testDebugUnitTest` (34 tests), `:app:assembleDebug`, `:app:assembleRelease`, and `:app:lintRelease` pass.
- Release APK: versionCode 10, versionName 0.1.9, 24,959,555 bytes, SHA-256 `2dfe3e68eb55d699f31a14eb73c489ed2280323f2f260b1ddbf806f5d47360fa`, signed with the existing Beacon certificate (`a2eb5d82…f53df4`). Release builds include `arm64-v8a` and `armeabi-v7a`.

---

## 0.1.8 — 2026-11-08

### Fixed

- **Install update now opens Android's installer.** After a verified download, tapping **Install update** hands the APK to a `PackageInstaller` session instead of an implicit `ACTION_VIEW` + `FileProvider` handoff. Android's own "Do you want to update this app?" confirmation now appears, and completing it installs the update in place.
- If **Allow installing unknown apps** is off, the app opens that settings page and retries the install automatically when the owner returns after granting it.
- Installer failures are no longer silent: the update card shows the reason and an **App updates** notification is posted.
- The update card now says that Android always asks for confirmation, and shows a **Preparing installer…** spinner while the APK is copied into the installer session.

### Changed

- The unused `${applicationId}.updates` `FileProvider` and its paths resource are removed. The photo-capture provider is unchanged.

### Security

- The SHA-256, package-name, version-name, and signing-certificate checks are unchanged. The system installer receives the exact bytes that passed those checks through a `PackageInstaller` session rather than a granted content URI. No new permission is added.

### Migration

- No database migration and no server change are required. Replace the release assets; the update endpoint can serve `0.1.8` to devices on `0.1.7`.

### Verification

- Android unit tests — 23 pass (`PkceTest` 4, `GeofenceMathTest` 7, `TrackingIntervalsTest` 8, `VersionComparisonTest` 4).
- Android `assembleDebug`, `assembleRelease`, and `lintRelease` — pass.
- Verified on an Android 16 emulator: tapping **Install update** opened the system confirmation ("Do you want to update this app?") and completing it installed the APK; with the permission denied, the app reported `NeedsPermission` and opened the unknown-apps settings page.
- Release APK: versionCode 9, versionName 0.1.8, 24,959,555 bytes, SHA-256 `e246372760eeb1a8c89f551668ae955943cc6112953bc952e17b24d2effa9d5c`, signed with the existing Beacon certificate (`a2eb5d82…f53df4`). Release builds include `arm64-v8a` and `armeabi-v7a`.

---

## 0.1.7 — 2026-11-07

### Added

- **Instant fence alerts.** Automatic mode with at least one fence can run a lightweight foreground watcher. It requests a coarse fix about every two minutes, compares it with the cached fence geometry, and uploads immediately when the inside/outside state changes. It is opt-out because it keeps a persistent notification visible.
- **Independent inside and outside intervals.** Automatic mode now exposes both values. Each can follow the dashboard profile or override it with 1, 2, 5, 10, 15, 30, 60, or 120 minutes. Fixed intervals remain available at 1, 2, 5, 10, 15, 30, 60, and 120 minutes and are still obeyed exactly.
- **Per-device app-access revocation.** Device Settings → Danger zone → Revoke app access signs the phone out of Find My and recovery on its next request without unpairing it or stopping tracking.
- **Immediate browser-session logout.** The dashboard checks session liveness every 30 seconds and when the tab regains focus. A session revoked from another browser redirects to sign-in with an explanation instead of looking active.
- **Read-only lost-mode status screen.** The phone shows state, last contact, queue, permissions, profile, and server host without exposing settings, account, unpair, or sibling-device controls.
- **15-minute control worker.** When no foreground service runs, a separate worker polls commands, sends the heartbeat, and checks the mobile link without requesting a location fix.

### Changed

- **A local fence crossing now triggers an immediate upload.** The tracking service compares each fresh fix with the cached fences, so an enter/exit email no longer waits for the next scheduled check-in. New or changed geometry resets the baseline so the first fix cannot create a false crossing.
- Heartbeats are no longer skipped just because the location queue is non-empty. A command poll makes a request even when no location and no heartbeat are due.
- Lost mode is enforced by the server, not only by the Compose overlay: mobile authentication and refresh, device geofence writes, and self-unpair return `403 device_lost`. Location ingest, heartbeat, command acknowledgement, and photo upload remain available so tracking and recovery still work.
- The maintenance cron retries geofence emails that were never delivered (last 24 hours, at most 50 per run) and reports `geofenceRetries`.
- The completed `v0.1.6` implementation plan was replaced by the `v0.1.7` plan and removed with this release.

### Fixed

- Geofence enter/exit emails could be delayed by a full check-in interval, or lost when the notification call failed after ingest.
- Lost mode could be bypassed from the device to reach the full home screen, sibling devices, settings, or unpair.
- The command poll could run for ten minutes without a request when neither a location flush nor a heartbeat was due.
- The automatic interval card exposed only the outside value; the inside value was fixed by profile.
- Fixed-interval and outside-fence dialogs omitted the supported 1 and 2 minute options.

### Security

- Revoking a browser session now signs that tab out within about 30 seconds instead of waiting for navigation.
- A lost device cannot use its mobile account link to read sibling locations or reset MFA, and cannot change fences or unpair itself. Blocked attempts are audited as `device.lost_blocked`.
- `DELETE /api/devices/:id/app-access` is owner-scoped, same-origin, and CSRF-protected like the other dashboard mutations.
- No new server environment variable is required.

### Migration

- No database migration is required. `v0.1.7` uses existing tables and columns.

### Verification

- Android unit tests — 23 pass (`PkceTest` 4, `GeofenceMathTest` 7, `TrackingIntervalsTest` 8, `VersionComparisonTest` 4).
- `npm run typecheck`, `npm run lint`, `npm test` (57 tests), and `npm run build` — pass.
- Android `assembleDebug`, `assembleRelease`, and `lintRelease` — pass.
- Release APK: versionCode 8, versionName 0.1.7, 24,943,207 bytes, SHA-256 `a639d62fbbca5ed89e6991ccd513a928725140f3af4e469bb5f134225220f74e`, signed with the existing Beacon certificate (`a2eb5d82…f53df4`). Release builds include `arm64-v8a` and `armeabi-v7a`.

---

## 0.1.6 — 2026-11-05

### Fixed

- **Check for updates now shows its result where the button is.** The last outcome stays under the button — update available, already up to date, the server does not publish Android updates, or the error — instead of relying on a transient snackbar. A manual check that finds a build scrolls the update card into view and also announces it with a snackbar. Previously the offer was inserted above the fold with no immediate feedback, so checking from the bottom of the long home screen looked like it did nothing.
- A browser reconnect approval opened from a signed-out session now survives sign-in. The middleware records the real same-origin path in a server-only header, and the app layout forwards it as a validated `next` value, so the challenge, state, and install hash are not dropped at `/login`.
- Middleware tests assert that the forwarded path cannot be spoofed by a client-supplied header and is not exposed on the response.

### Changed

- `versionCode` is 7 and `versionName` is `0.1.6`.
- No database migration or new server environment variable is required for this release.

### Verification

- Android unit tests — 20 pass (`PkceTest`, `GeofenceMathTest`, `TrackingIntervalsTest`, `VersionComparisonTest`).
- Release APK: versionCode 7, versionName 0.1.6, 24,943,099 bytes, SHA-256 `c5c9c8a01fd24d4326eb0845cd8a8742a68565c76f17e9c1c9a632b9e301af53`, signed with the existing Beacon certificate (`a2eb5d82…f53df4`). Release builds include `arm64-v8a` and `armeabi-v7a`.
- `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` — pass.

---

## 0.1.5 — 2026-11-02

### Added

- **Account-centric reconnect after reinstall.** The pairing screen now offers **Reconnect this phone**. It opens a browser approval page that lists the account's linked devices, confirms which physical phone is being restored, and returns a 10-minute, single-use code through `beacon://reconnected`. The app exchanges the code with PKCE S256 plus an install-fingerprint check, rotates the device token, restores tracking immediately, and receives a fresh narrow mobile session so Find My works without a second approval.
- **Install fingerprints prevent duplicate devices.** The app sends a SHA-256 hash of `ANDROID_ID`, the signing certificate, and the package name. Pairing or reconnecting claims the matching active device row instead of creating another one, so history, geofences, and commands survive a reinstall.
- **Map-drawn geofences.** The app's fence editor is now a full-screen MapLibre map. Tap to move the centre, drag the orange radius handle, or use the slider and presets from 50 m to 5 km. The old preset-only dialog is removed.
- **Configurable outside-fence check-in.** Automatic mode exposes the interval actually used outside every fence: follow the profile or 5, 10, 15, 30, 60, or 120 minutes. The check-in card shows the effective inside and outside values.
- **Server reconnect API.** `POST /api/device/reconnect/approve` and `POST /api/device/reconnect/exchange`; install hashes on pairing; `device_reconnect_codes`; a partial unique index on `(user_id, install_hash)`; browser reconnect page at `/app/reconnect`.
- **Pure interval and identity helpers** (`TrackingIntervals.kt`, `InstallIdentity.kt`) with JVM tests.

### Changed

- **Protection layout fixed.** Checklist rows are wrapped in a `Column` instead of being passed directly to `Surface`, which had stacked the title, description, and action at the same origin.
- Pairing now sends `installHash` and reports `reconnected`. A re-pair keeps the existing row but does not restore the mobile account link; reconnect does.
- Pair and reconnect rotate the device credential and revoke the row's previous mobile sessions.
- The maintenance cron now removes expired mobile link codes, device reconnect codes, and expired or revoked mobile sessions.
- `versionCode` is 6 and `versionName` is `0.1.5`.

### Security

- Reconnect codes are 10 minutes, single-use, HMAC-stored, and bound to the PKCE challenge, callback state, and install fingerprint. The browser must be signed in and same-origin; the verifier and fingerprint never leave the phone.
- A device row that already carries a different install fingerprint is never overwritten (`409 install_mismatch` / `install_in_use`). Legacy rows without a fingerprint require explicit owner confirmation in the browser.
- Revoked rows retain their fingerprint for audit but release it when the same install pairs again, so a normal reinstall is not blocked by history.
- Reconnect restores the mobile session with the same `devices:read account:recover` scope; it never elevates the device token.

### Fixed

- Protection cards no longer overlap at the top of the home screen.
- The check-in card now reports the configured outside-fence interval instead of repeating the inside value, and its foreground-service warning follows the interval actually in effect.
- Reinstalling or re-pairing no longer creates a duplicate device or leaves location tracking off.

### Migration

- `drizzle/0004_faithful_vivisector.sql` adds `devices.install_hash`, the partial unique index `devices_install_uq`, and the `device_reconnect_codes` table. Apply it with migration `0003` before deploying 0.1.5.

### Verification

- `npm run lint`, `npm run typecheck`, `npm test` (54 tests), and `npm run build` — pass.
- `npm audit --omit=dev` — 0 vulnerabilities.
- Android unit tests — 20 pass (`PkceTest`, `GeofenceMathTest`, `TrackingIntervalsTest`, `VersionComparisonTest`).
- Release APK: versionCode 6, versionName 0.1.5, 24,943,099 bytes, SHA-256 `d97939f8e474761748e6a31c8ccc358fb24d33e601a66ca772242303940b265e`, signed with the existing Beacon certificate (`a2eb5d82…f53df4`). Release builds include `arm64-v8a` and `armeabi-v7a`; the debug APK keeps all four ABIs for emulators.

---

## 0.1.4 — 2026-10-30

### Added

- **Linked phones and Find My.** A paired phone can be linked to its Beacon account through a browser approval page. The app lists every active device on the account with presence, battery, and latest fix, and shows distance plus a true-north compass arrow to another device. Maps hand-off uses `geo:` with an OpenStreetMap fallback.
- **Tier 1 MFA recovery.** A linked phone can reset a lost authenticator after seven continuous days, a `BIOMETRIC_STRONG` prompt, and the account password. The reset removes TOTP, email OTP, and recovery codes, requires new enrollment on the next web sign-in, revokes every web session and every other linked phone, keeps the performing phone linked, and emails the owner.
- **Mobile account API.** `POST /api/mobile/link/approve`, `POST /api/mobile/auth/exchange|refresh|logout`, `GET /api/mobile/devices`, `GET /api/mobile/devices/:id/location`, `GET|DELETE /api/mobile/sessions`, and `POST /api/mobile/recovery/mfa-reset`.
- **Linked phones card in Security settings**, with per-link revocation and recovery eligibility.
- **Forced MFA enrollment** at `/mfa/setup` after a reset, including a one-time recovery-code display.

### Changed

- Login redirects to `/mfa/setup` when the account has `mfaEnrollmentRequired`; only the enrollment routes accept that session until a new factor is enabled.
- The mobile session is narrower than the device token: `devices:read account:recover`, no commands, no settings, no history, no photos.
- The Android app now depends on `androidx.fragment` for biometric `FragmentActivity` support.

### Security

- Link codes are single-use, expire after five minutes, and are stored as HMACs. PKCE S256 keeps the verifier on the phone; the app compares the callback `state` in constant time before exchanging the code.
- Access tokens last 15 minutes; refresh tokens last 30 days and rotate on every use. Replaying a rotated token revokes the session family. A failed refresh with 401 clears the local link; a network failure keeps it.
- Re-linking a device revokes any previous mobile session for that device, so an orphaned token family cannot outlive the link the owner sees on the phone.
- Link approval verifies that the device belongs to the signed-in user. A wrong `state` does not clear a legitimate pending link; only expiry or a server error does.
- Recovery requires a link at least seven days old, verifies the password server-side, and revokes all web and other mobile sessions. It is not available from a pairing token and does not change the password.
- Unlink clears local tokens before the best-effort server logout, so an unreachable server cannot leave a usable refresh token behind.
- Schema adds `mobile_sessions`, `mobile_link_codes`, `users.mfa_enrollment_required`, and `users.mfa_reset_at` in migration `drizzle/0003_lethal_gravity.sql`.

### Verification

- `npm run typecheck`, `npm run lint`, `npm test` (7 files, 49 tests), and `npm run build` — pass.
- `npm audit` — 0 vulnerabilities.
- `./gradlew :app:testDebugUnitTest :app:lintRelease :app:assembleRelease -PbeaconBaseUrl=https://beacon.example.com` — pass; 15 Android unit tests.
- Release APK: versionCode 5, versionName 0.1.4, signed with the existing Beacon key, and scanned for personal strings before publication.

---

## 0.1.3 — 2026-10-29

### Added

- Geofences can be created for the current location and deleted from the Android app. The device token is scoped to one device, and the server caps a device at 20 fences.
- Automatic check-in adapts to the cached fence geometry: `low` 60/30, `balanced` 60/15, `high` 30/15 minutes inside/outside a fence. Fixed intervals are obeyed exactly.
- Opt-in **Lock on SIM removal** using device admin. A READY→ABSENT transition calls `lockNow()`; it is a deterrent, not a remote wipe.

### Changed

- Runtime device configuration now includes fence geometry so the app can schedule without another request.

### Fixed

- Leaving lost mode now restores periodic work instead of leaving the phone with no scheduled check-in.
- SIM-state reads no longer crash on devices that lack telephony support.

### Security

- Removed the unused `READ_PHONE_STATE` permission. Android exposes SIM state to the manifest receiver without it.
- Fence names and geometry stay in app-private storage with backups disabled.

---

## 0.1.2 — 2026-10-28

### Added

- In-app Android updates: the paired server exposes `/api/app/update`, the app checks it every 12 hours and from Settings, and the APK is accepted only after an HTTPS download, SHA-256 match, package/version check, and signing-certificate match against the installed app.
- Update card and one-tap system installer flow. Sideloaded builds still require Android's install confirmation.

---

## 0.1.1 — 2026-10-28

### Added

- User-selectable check-in interval: Automatic or a fixed 1, 2, 5, 15, 30, or 60 minutes. Intervals under 15 minutes use a foreground service; the rest use WorkManager.
- Opt-in screenshots while secure-by-default `FLAG_SECURE` remains on.
- Immediate queue flush when connectivity returns or the SIM state changes.

### Fixed

- Protection card overlap on the Android home screen.
- Dashboard map worker loading.

---

## 0.1.0 — 2026-10-24

The first self-hosted release: a complete web dashboard, device API, and native Android client. Source-complete and build-verified; not independently audited. Read [docs/LIMITATIONS.md](docs/LIMITATIONS.md) before production use.

### Added

#### Web dashboard

- Next.js 15 App Router application with a warm bone/ink design system, light/dark/system themes, and a responsive app shell.
- Marketing, pricing-free landing, security, privacy, terms, and status pages.
- Dashboard with device list, live map, location history, activity feed, commands, geofences, photos, and settings.
- MapLibre GL JS with free OpenFreeMap `positron` and `dark` styles; no map API key. "Open in Google Maps" hand-off for directions.
- PWA metadata, install prompt, icons, and Open Graph image.
- Generated brand mark, favicon set, and app icons from `npm run icons`.

#### Accounts and authentication

- Email/password signup with Argon2id hashing via `hash-wasm`.
- Email verification with 24-hour single-use tokens and resend limits.
- Password reset with 60-minute single-use tokens; all other sessions are revoked on reset.
- Opaque 256-bit sessions stored as HMAC-SHA-256 hashes, with `HttpOnly`, `Secure`, `SameSite=Lax`, and `__Host-` cookies in production.
- Session listing, revocation, and "sign out everywhere".
- TOTP MFA with replay protection, email OTP, and ten single-use recovery codes.
- Pending-MFA challenge tokens that are short-lived and attempt-limited.
- Password change flow that verifies the current password and revokes other sessions.
- Account data export as JSON and cascading account deletion.
- Security notification emails for password, MFA, and new-login events.

#### Devices and tracking

- One-use, 10-minute pairing codes with HMAC storage and atomic consumption.
- QR code and `beacon://pair` deep link generation.
- Per-device bearer tokens, HMAC-hashed at rest, with immediate revocation.
- Batched location ingest with per-point UUID deduplication, coordinate validation, timestamp checks, and a 200-point/256 KB limit.
- Last-known location preserved when a device is offline.
- Heartbeat with battery, charging, network, SIM state, app version, and Android version.
- Runtime device configuration: tracking profile, lost mode, offline threshold, and encrypted SMS fallback number.
- Commands: locate, ring, lock, lost mode on/off, owner message, sync, and photo request; 24-hour expiry and acknowledgement states.
- Geofences with enter/exit evaluation, baseline suppression, deduplicated events, and optional email alerts.
- Offline, low-battery, and SIM-change alerts with per-device cooldowns and user opt-in.
- Device activity feed, location range filters, and CSV/JSON export.

#### Photos

- Foreground, user-mediated photo request flow; no covert camera.
- Device upload with JPEG magic-byte validation, 1.5 MB cap, 24-hour capture window, and command binding.
- AES-256-GCM encryption at rest with per-device AAD.
- Dashboard Photos tab with polling, lightbox, authenticated download, and delete.
- Per-device cap of 20 photos and 30-day retention.

#### Email

- Provider abstraction for Relay and Resend with per-user priority: relay-first, resend-first, relay-only, resend-only.
- One retry on retryable statuses (`408`, `425`, `429`, `5xx` and network errors), then failover to the next configured provider. Failover also occurs after a permanent rejection, unless a single-provider mode is selected.
- Inline-styled HTML and plain-text templates for verification, reset, security, MFA, geofence, offline, low-battery, SIM-change, test, and account-deletion messages.
- Delivery log with provider, status, latency, and truncated error; 90-day retention.
- Development logging when no provider is configured, disabled in production.

#### Security and operations

- AES-256-GCM field encryption with context-bound AAD for TOTP secrets, SMS numbers, FCM tokens, and photos.
- Database-backed fixed-window rate limits for auth, pairing, ingest, heartbeat, commands, photos, and test email.
- Trusted-origin and JSON content-type checks on state-changing requests.
- Strict CSP with a per-request nonce and `strict-dynamic`; HSTS, `nosniff`, frame denial, and a restrictive permissions policy.
- Append-only audit log with hashed IPs and user agents; configurable retention.
- Maintenance cron for expired sessions, tokens, pairing codes, rate limits, commands, locations, photos, email logs, geofence events, and audit rows, plus offline alerts.
- Health endpoints: `/api/health/live` and `/api/health`.
- Environment validation at boot with ranges for retention and session policy.
- `vercel.json` daily cron, GitHub Actions CI, and Dependabot configuration.

#### Android

- Native Kotlin 2.2.21 / Jetpack Compose app for Android 8.0+ (API 26), targeting API 36.
- Pairing screen with manual code, server override, and deep-link/QR prefill.
- Home screen with protection checklist, queue status, last sync, lost mode, and manual locate/sync.
- WorkManager periodic tracking with low/balanced/high profiles (60/30/15 minutes).
- Lost-mode foreground location service with 30-second updates, 2-minute command polling, alarm, and persistent notice.
- Encrypted SQLite offline queue (5,000-point cap, 200-point batches, ordered upload, duplicate-safe).
- Android Keystore AES-GCM for the device token, queue payloads, SMS number, and owner message.
- Commands for locate, sync, ring, lost mode, message, lock (device admin), and photo request.
- User-mediated camera capture with EXIF rotation, downsampling, JPEG compression, and temp-file cleanup.
- AndroidX `ExifInterface` for metadata parsing, avoiding the platform parser's known bugs on older releases.
- Blocking release lint (`abortOnError`) and a lint step in CI.
- Optional SMS fallback with a 15-minute floor and 10-minute fix-age limit.
- Boot and package-replacement receiver; scheduler rehydration; lost-mode restart.
- HTTPS-only `HttpURLConnection` client with no redirects, cookies, or token logging.
- `FLAG_SECURE` release builds, backups disabled, and a minimal exported surface.
- Optional release signing from `android/keystore.properties`.

#### Documentation

- `README.md`, `IMPLEMENTATION_PLAN.md`, and docs for architecture, threat model, API, deployment, Android, email, operations, limitations, and roadmap.
- Security policy, contribution guide, code of conduct, third-party notices, and AGPL-3.0-or-later license.
- `.env.example` with generation commands and placeholders only.
- Sanitized examples throughout; no production domain, email, or credential in the repository.

### Security notes

- Device tokens, session tokens, pairing codes, email tokens, and recovery codes are stored only as keyed hashes.
- TOTP secrets, SMS numbers, FCM tokens, and photos use AES-256-GCM with unique AAD contexts.
- All device traffic is HTTPS with redirect rejection; the app trusts only system CAs.
- The repository contains no personal domain or credential. Local integration notes are ignored.
- Known residual risks are documented in [SECURITY.md](SECURITY.md) and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md). No independent audit has been performed.

### Verification

- `npm run typecheck` — pass.
- `npm run lint` — pass.
- `npm test` — 40 tests across 5 files.
- `npm run build` — pass, 58 routes.
- `./gradlew :app:assembleDebug :app:assembleRelease` — pass; release APK is unsigned without `keystore.properties`.
- `./gradlew :app:lintRelease` — pass; 0 errors, 36 warnings.
- Emulator (API 36.1, Pixel 7): pairing, home, photo request, and lost-mode screens render without a crash.

### Known limitations

- FCM is not wired into the Android app; command latency is bounded by periodic sync or lost mode.
- No live-database end-to-end tests in CI.
- No Android unit or instrumentation tests yet.
- No physical-device field test or independent security audit.
- Photo uploads have no durable retry queue.
- Offline alerts depend on an external scheduler for sub-daily cadence.

See [docs/LIMITATIONS.md](docs/LIMITATIONS.md) and [docs/ROADMAP.md](docs/ROADMAP.md).
