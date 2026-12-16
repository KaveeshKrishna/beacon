# Operations

This is the runbook for a self-hosted Beacon instance. It covers both supported
layouts: a **VPS** running Node.js, PostgreSQL, Caddy, and systemd
([VPS.md](VPS.md)), and **Vercel + Neon** ([DEPLOYMENT.md](DEPLOYMENT.md)).
Where the two differ, both commands are shown.

Beacon has no admin console. Operational work is done through the host or
provider, SQL, and environment variables. Keep a password manager entry for
every secret and a named owner for each procedure.

---

## 1. Health and monitoring

| Endpoint | Checks | Expected |
| --- | --- | --- |
| `GET /api/health/live` | Process is running | `200 {"status":"ok"}` |
| `GET /api/health` | `SELECT 1` against Postgres | `200 {"status":"ok"}` or `503 {"status":"degraded"}` |

Both are `no-store`. They do not reveal versions, configuration, or error details.

Monitor at least:

- `/api/health/live` every minute from an external uptime service.
- `/api/health` every five minutes. A single `503` can be a database restart or cold start; alert after three consecutive failures.
- Cron success. The maintenance route returns `{ "ranAt": ..., "alertsSent": N, "geofenceRetries": N }`; alert if it has not succeeded in 30 minutes. A rising `geofenceRetries` means geofence emails are failing and the route is still retrying them.
- Email failure rate. Query `email_logs` for a spike in `status = 'failed'`.
- Database storage and connections. Location retention is the main storage driver. On a VPS also watch `DATABASE_POOL_MAX` against PostgreSQL's `max_connections`.

Application logs are the primary diagnostic source:

- **VPS:** `journalctl -u beacon -f` (and `journalctl -u caddy -f` for TLS/proxy errors).
- **Vercel:** the project's Runtime Logs.

The logger redacts keys that look like tokens, passwords, secrets, and authorization headers, but treat all logs as sensitive. Do not paste full request bodies into issues.

### Useful queries

```sql
-- Devices that have not checked in for a day
select id, name, last_seen_at
from devices
where revoked_at is null and last_seen_at < now() - interval '24 hours'
order by last_seen_at nulls first;

-- Email failures in the last 24 hours, grouped by provider and template
select provider, template, count(*)
from email_logs
where status = 'failed' and created_at > now() - interval '24 hours'
group by provider, template
order by count(*) desc;

-- Table sizes (psql or the Neon SQL editor)
select relname, pg_size_pretty(pg_total_relation_size(relid)) as size
from pg_catalog.pg_statio_user_tables
order by pg_total_relation_size(relid) desc;
```

There is no server-side view of the Android queue. A device with a growing local queue looks offline from the server; the app shows the count and the last error.

---

## 2. Maintenance cron

`GET` or `POST /api/cron/maintenance` with:

```http
Authorization: Bearer <CRON_SECRET>
```

The route rejects missing `CRON_SECRET` with `503`, and a wrong token with `401`. The comparison is constant-time. It is safe to call more often than the schedule; cleanup is idempotent.

Each run:

1. Deletes expired sessions, pending MFA challenges, email tokens/codes, pairing codes, mobile link codes, device reconnect codes, rate-limit rows, and expired or revoked mobile sessions.
2. Deletes locations older than `LOCATION_RETENTION_DAYS`.
3. Deletes photos older than 30 days.
4. Deletes email logs older than 90 days, geofence events older than 180 days, and audit logs older than `AUDIT_RETENTION_DAYS`.
5. Marks `pending` and `delivered` commands past `expires_at` as `expired`.
6. Retries geofence emails whose `notified_at` is still null in the last 24 hours, at most 50 per run. Each row is claimed before sending, so overlapping runs do not duplicate an alert.
7. Evaluates offline devices using each device's cadence-aware threshold (`offlineAlertMode`: `"adaptive"` scales dynamically to `max(configured, expectedInterval * 2 + 15)` min — e.g. `135` min for a 60-minute inside-geofence schedule so WorkManager flex and Android Doze delays do not trigger false alerts — while `"fixed"` uses the configured delay strictly) and sends at most one alert per device per 24 hours.

On a **VPS**, `beacon-maintenance.timer` runs every 10 minutes. On **Vercel**,
`vercel.json` schedules one run per day at 03:00 UTC and Hobby accounts cannot
run more often; add an external scheduler every 5–15 minutes for timely offline
alerts. See [VPS.md](VPS.md#9-schedule-maintenance-and-backups) or
[DEPLOYMENT.md](DEPLOYMENT.md#3-schedule-maintenance).

A run is not transactional. If it fails partway, earlier deletes remain and later steps are skipped. Re-running is safe. The route has `maxDuration = 60`; on a very large database, split cleanup by lowering retention or running the SQL manually.

---

## 3. Retention

| Data | Default retention | Configured by |
| --- | --- | --- |
| Sessions | 30 days after expiry or revocation | Fixed cleanup window; session life is `SESSION_TTL_DAYS` |
| Pending MFA | 10 minutes | Fixed |
| Email tokens | Expiry, then 30 days for used rows |
| Email codes | Expiry | Fixed |
| Pairing codes | Expiry, then 30 days for used rows | Fixed |
| Mobile link codes | 5-minute expiry, then 30 days for used rows | Fixed |
| Device reconnect codes | 10-minute expiry, then 30 days for used rows | Fixed |
| Mobile sessions | 30 days after expiry or revocation | Fixed |
| Rate limits | 2 days | Fixed |
| Locations | `LOCATION_RETENTION_DAYS` (90) | Environment |
| Photos | 30 days | Fixed |
| Email logs | 90 days | Fixed |
| Geofence events | 180 days | Fixed |
| Audit logs | `AUDIT_RETENTION_DAYS` (365) | Environment |

The latest location is not deleted early; retention is based on `recorded_at`, so a device that stops reporting will eventually have its whole history removed. The dashboard will show "no recent location" after that point.

Account deletion cascades devices, locations, geofences, commands, photos, sessions, mobile sessions, mobile link codes, reconnect codes, and tokens. `email_logs.user_id` is set to `null` and the row remains until the 90-day cleanup, so delivery abuse can still be investigated without retaining an account link.

---

## 4. Key management

### `ENCRYPTION_KEY`

Encrypts:

| Field | AAD context |
| --- | --- |
| `users.totp_secret_enc` | `totp:<userId>` |
| `devices.fallback_sms_enc` | `sms:<deviceId>` |
| `devices.fcm_token_enc` | `fcm:<deviceId>` |
| `device_photos.data_enc` | `photo:<deviceId>` |

AES-256-GCM authenticates the context, so a ciphertext cannot be moved between fields. The key must decode to exactly 32 bytes. **There is no built-in rotation command in `v0.2.0`.** Losing the key makes TOTP secrets, SMS numbers, FCM tokens, and photos permanently unreadable; accounts and locations still work.

To rotate:

1. Generate a new 32-byte base64 key.
2. Take a verified database backup.
3. Run a one-off script with both keys available. For each encrypted row, decrypt with the old key and the row's AAD, then re-encrypt with the new key. Preserve the `v1.iv.ciphertext.tag` format.
4. Update `ENCRYPTION_KEY` in `.env` and restart Beacon (`docker compose up -d` or `systemctl restart beacon`), or update it in Vercel and redeploy.
5. Verify TOTP login, a device heartbeat (SMS number), and one photo fetch.
6. Keep the old key offline until the backup expires.

If a rotation is interrupted, some rows remain on the old key. Because there is no key ID in the ciphertext, the app cannot fall back automatically. Run the script to completion before swapping the environment variable, or restore the backup.

### `AUTH_SECRET`

Used for HMAC-SHA-256 of session tokens, device tokens, pairing codes, email tokens, recovery codes, pending-MFA tokens, and hashed IPs. Rotating it invalidates every session and every device token, and makes outstanding verification, reset, pairing, and recovery codes unusable.

Procedure:

1. Announce a maintenance window.
2. Generate a new base64 secret and update `AUTH_SECRET`.
3. Restart Beacon on a VPS, or redeploy on Vercel.
4. Every user must sign in again. Every device must be removed and re-paired.
5. Issue new recovery codes to users who rely on them.

Rotate immediately if the secret is exposed. The security cost of a forced re-pair is lower than leaving forged tokens valid.

### `CRON_SECRET`

Independent of all other secrets. Rotate it and update the scheduler in the same window:

1. Generate a new hex secret.
2. On a VPS, update `.env` (or legacy `.env.production`; the maintenance
   script reads it on every run); on Vercel, update the project and scheduler.
3. Restart or redeploy the app so the route sees the new value.
4. Confirm the next scheduled run returns `200`.

### Provider keys

Rotate Relay and Resend keys from their dashboards. Relay may allow overlapping keys; use a new key, deploy, verify a test email, then revoke the old one. Resend keys are shown once; store them in the password manager.

### Android signing key

The release keystore is not a server secret, but losing it prevents updates to an installed app. Keep two offline copies and the passwords in separate locations. If it is compromised, publish a new application ID or instruct users to uninstall the old app; Android will not accept an update signed by a different key.

---

## 5. Backups and disaster recovery

**VPS:** `beacon-backup.timer` writes a custom-format dump to
`/var/backups/beacon` daily and keeps 14 days locally. Copy the dumps off the
VPS. The units and restore commands are in
[VPS.md](VPS.md#9-schedule-maintenance-and-backups).

**Vercel + Neon:** Neon Free includes a short restore window. Confirm the exact
window in the Neon console and do not assume it is long enough. Take your own
`pg_dump` as well.

- **RPO:** the last successful backup or point-in-time restore point.
- **RTO:** time to restore the database, set `DATABASE_URL`, run migrations
  (normally no-op), and restart or redeploy. Expect 15–60 minutes.

Practice a restore into a separate database:

```bash
pg_dump "$DATABASE_URL" --format=custom --no-owner --file=beacon-backup.dump
pg_restore --clean --if-exists --no-owner --dbname "$RESTORE_URL" beacon-backup.dump
```

Use a direct (non-pooler) connection string for `pg_dump` when possible. After
restoring, verify `/api/health`, sign in, and fetch one device and one photo. A
backup is not proven until a restore is.

Keep offline copies of `ENCRYPTION_KEY` and `AUTH_SECRET`. A database restore without `ENCRYPTION_KEY` loses TOTP, SMS, push, and photos. A restore without `AUTH_SECRET` signs everyone out and requires re-pairing, but preserves data.

---

## 6. Incident response

### Severity

| Level | Example | Response |
| --- | --- | --- |
| Critical | Secret leak, cross-account data access, database compromise | Contain immediately, rotate, notify, preserve evidence |
| High | Auth bypass, mass email failure, device tokens exposed | Same-day containment and rotation |
| Medium | Single-account takeover, spam abuse, cron outage | Investigate and fix within 72 hours |
| Low | Misconfiguration without data exposure, noisy alert | Normal maintenance |

### Steps

1. **Preserve evidence.** Export relevant `audit_logs`, `email_logs`, and the application/proxy logs (`journalctl` on a VPS, Runtime Logs on Vercel) before rotating or deleting anything. Do not copy location data into tickets.
2. **Contain.** Depending on the incident:
   - Set `ALLOW_SIGNUPS=false`.
   - Rotate `AUTH_SECRET` (forces re-login and re-pairing).
   - Rotate `ENCRYPTION_KEY` only with the migration above; otherwise rotate provider keys and `CRON_SECRET`.
   - Revoke sessions for a user:
     ```sql
     update sessions set revoked_at = now()
     where user_id = '<uuid>' and revoked_at is null;
     ```
   - Revoke devices for a user:
     ```sql
     update devices set revoked_at = now()
     where user_id = '<uuid>' and revoked_at is null;
     ```
   - Revoke only one device's mobile app access (Find My and recovery), keeping its tracking token:
     ```sql
     update mobile_sessions set revoked_at = now()
     where device_id = '<uuid>' and revoked_at is null;
     ```
   - Disable a compromised email key at the provider.
3. **Assess.** Determine which accounts, devices, and data classes were affected. Use `audit_logs` (actor, action, target, hashed IP, user agent, time) and provider logs.
4. **Notify.** For a self-hosted instance, the operator is responsible for applicable breach notification law. Do not publish other users' data.
5. **Recover.** Restore from a known-good backup if integrity is in doubt, then force re-authentication.
6. **Review.** Write a short postmortem: cause, impact, detection, response, and the specific change that prevents recurrence. Add a test if the failure was code-level.

### Compromised database

Assume all location history, emails, and encrypted fields are exposed. `ENCRYPTION_KEY` may also be exposed if the attacker reached the environment. Rotate the database credentials, hosting/provider access, SSH keys, and — after restoring integrity — all application secrets. Inform users plainly; do not claim encryption saved data that the attacker could decrypt.

### Abusive tracking report

Beacon is not a covert surveillance product. If an instance is reported as used to track someone without consent:

1. Preserve the report and audit entries.
2. Suspend the account (`users.deleted_at` or revoke sessions/devices) pending review.
3. Do not disclose the reporter to the accused.
4. Follow local law and the operator's published policy.

---

## 7. Routine maintenance

### Geofence events are missing or delayed

1. Check the fence row:

   ```sql
   SELECT id, name, radius_m, last_inside, pending_inside, pending_since,
          last_fix_at, updated_at
   FROM geofences
   WHERE device_id = '<device-uuid>';
   ```

   `pending_inside` set with an old `pending_since` means the first edge reading arrived but no newer fix confirmed it. A stale `last_fix_at` means no accepted fix reached the fence evaluator.

2. Compare the newest device fix with the fence:

   ```sql
   SELECT recorded_at, accuracy_m, latitude, longitude
   FROM locations
   WHERE device_id = '<device-uuid>'
   ORDER BY recorded_at DESC
   LIMIT 5;
   ```

   A fix is ignored for a fence when `accuracy_m > max(40, min(350, radius_m * 0.45))`. A 250 m fence ignores fixes worse than 112.5 m; a 50 m fence ignores anything worse than 40 m. If every recent fix is a coarse network fix, the fence cannot move state. Do not "fix" this by loosening the rule; check that the phone has a usable GPS or Wi-Fi fix.

3. A move between `radius - margin` and `radius + margin` is a deadband, where `margin = min(max(accuracy_m * 1.15, 30), radius_m * 0.35)`. Alternating readings inside that band are intentionally ignored. **Every** crossing (including deep moves — there is no single-fix bypass) requires at least two consecutive consistent fixes separated by at least 20 seconds (`GEOFENCE_CONFIRM_GAP_MS`) and within 150 minutes (`GEOFENCE_PENDING_TTL_MS`). Expect one quick verification fix ~25 seconds after an initial candidate crossing.

4. If the fence was just created or its centre/radius edited, `last_inside`, `pending_inside`, and `last_fix_at` are null and the next accepted fix only establishes a baseline. One more fix is needed before an event can occur.

5. If `geofence_events` has the row but `notified_at` is null, delivery failed. The maintenance cron retries it for 24 hours, at most 50 per run. A rising `geofenceRetries` in the cron response points at the email provider, not at ingest.

6. A device that stops uploading cannot trigger an exit. Check the dashboard's last-seen time and [ANDROID.md](ANDROID.md#check-in-interval-stationary-step-down-and-geofences) for watcher and scheduling conditions. Turning off **Instant fence alerts** on the phone does not stop email alerts — email delivery is controlled only by **Settings → Notifications → Geofence transitions** and each fence's **Notify on enter** / **Notify on exit** switches on the website.

### `Last check-in` updates on `Sync now` without updating `Last fix`

This is expected when no new coordinates are queued: **Last check-in** (`lastSeenAt`) tracks the most recent contact (including `SYNC_NOW` heartbeats), whereas **Last fix** (`lastLocationAt` / latest `locations.recorded_at`) tracks the most recent GPS/location fix. Use **Locate now** (`LOCATE_NOW`) to wake GPS and capture a fresh location fix. **Sync now** deliberately skips GPS to preserve battery while flushing queued points, refreshing telemetry (battery, network, SIM, cadence), and pulling updated config.

### Weekly

- Confirm the cron ran and `alertsSent` and `geofenceRetries` look plausible.
- Check `/api/health` and application/proxy errors.
- Review email failures and provider suppression lists.
- Check the database size trend (Neon console, or `psql`/`du` on a VPS).
- On a VPS, confirm `systemctl list-timers --all | grep beacon` shows both timers.

### Monthly

- Apply dependency updates from Dependabot; run typecheck, lint, tests, and a production build.
- Verify a database backup restore into a scratch database or Neon branch.
- Review audit actions for unexpected admin-level changes (there is no admin role; look for account, MFA, device, and reconnect events).
- Confirm the scheduler is still enabled (systemd timer on a VPS, external scheduler on Vercel).
- Test one device: locate, ring, lost mode, photo.

### Quarterly

- Rotate `CRON_SECRET` and provider keys.
- Review session and device counts against expectations.
- Re-read [THREAT_MODEL.md](THREAT_MODEL.md) and update it for changes.
- Verify the Android release keystore backup.

### Before every release

Follow the upgrade checklist in [DEPLOYMENT.md](DEPLOYMENT.md#6-backups-and-upgrades), the app release checklist in [DEPLOYMENT.md](DEPLOYMENT.md#release-checklist-for-the-app), and the hardening checklist in [SECURITY.md](../SECURITY.md#hardening-checklist).

---

## 8. Capacity and cost control

| Resource | Pressure point | Mitigation |
| --- | --- | --- |
| PostgreSQL storage | Location rows and photos | Lower `LOCATION_RETENTION_DAYS`; photos are capped per device and 30 days |
| PostgreSQL connections | Pool exhaustion | Omit `DATABASE_POOL_MAX` on a VPS so `runtime-profile.ts` auto-sizes (`3`–`10` by RAM/CPU), or keep below PostgreSQL `max_connections` |
| Node process | Photo upload and cron | 1–2 GB RAM is enough for a family instance; the cron route has a 60 s cap |
| Bandwidth | Photo downloads and map tiles | Map tiles come from OpenFreeMap, not your server; photos are the main cost |
| Resend | 3,000/month free | Alert cooldowns and per-user opt-in limit volume |
| OpenFreeMap | Fair use | No prefetching, offline tile packs, or bulk scraping |

On a VPS the Node process is always running; that is expected and is what
removes the serverless cold-start and Neon autosuspend trade-offs. The first
scaling step is more RAM/disk or a larger database, not an architecture change.

---

## 9. Feature flags and emergency switches

Environment variables that can reduce exposure without a code change:

- `ALLOW_SIGNUPS=false` — close registration.
- `EMAIL_DEV_LOG=false` — never log email content outside development.
- `ENABLE_HIBP=false` — stop outbound Have I Been Pwned requests.
- `MAX_DEVICES_PER_USER` — cap pairing.
- `LOCATION_RETENTION_DAYS` and `AUDIT_RETENTION_DAYS` — shorten retention.

There is no global "disable device API" flag. To stop a specific device, revoke it in the dashboard or set `revoked_at` in SQL. To stop all devices, revoke all rows; they will clear their local queues and require re-pairing.
