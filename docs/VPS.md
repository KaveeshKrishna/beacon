# VPS Deployment

This is the complete install and operations guide for running Beacon on a
single Linux VPS with **Node.js 22, PostgreSQL, Caddy, and systemd**. It does
not use Vercel, Neon, Docker, or an external scheduler.

If you are moving an existing Beacon deployment off Vercel + Neon, read
[§13](#13-migrating-from-an-existing-vercel--neon-deployment) before you start.
Reusing the existing `ENCRYPTION_KEY` and `AUTH_SECRET` is what preserves
encrypted data, sessions, and device pairings.

> **Audience:** a competent operator or an AI agent following the commands
> literally. Every command is run on the VPS as a normal sudo-capable user
> unless it says otherwise. Replace `beacon.example.com` with your domain and
> every `CHANGE_ME` value with a generated secret.

---

## 1. What you are building

```
Internet
   │  HTTPS 443
   ▼
Caddy  ── automatic TLS, reverse proxy ──▶  127.0.0.1:3000
                                              │
                                              ▼
                                      Next.js 15 (systemd)
                                              │
                                              ▼
                                      PostgreSQL 15+
                                       127.0.0.1:5432

systemd timers:
  beacon-maintenance.timer  every 10 minutes  → /api/cron/maintenance
  beacon-backup.timer       daily 03:30       → pg_dump
```

Only Caddy is exposed. PostgreSQL and the Node process listen on loopback.
Caddy obtains and renews the TLS certificate. The maintenance timer supplies
the `CRON_SECRET`; no external cron service is required.

### Host requirements

| Resource | Minimum | Recommended |
| --- | --- | --- |
| OS | Ubuntu 24.04 LTS or Debian 12 | Ubuntu 24.04 LTS |
| CPU | 1 vCPU | 2 vCPU |
| RAM | 1 GB + 2 GB swap | 2 GB |
| Disk | 10 GB | 20 GB SSD |
| Network | Public IPv4, ports 80/443 reachable | IPv4 + IPv6 |

A 1 GB host can build Next.js only with swap. The guide adds swap if needed.
PostgreSQL, the app, photos, and backups are all on this host; plan disk
accordingly. Photos are capped at 20 per device and 30 days, and locations are
retained for `LOCATION_RETENTION_DAYS` (90 by default).

### Before you begin

1. Point an **A record** (and **AAAA** if you have IPv6) for your domain at the
   VPS public address. Caddy cannot issue a certificate until DNS resolves.
2. Confirm ports **22, 80, and 443** are open in both the host firewall and any
   cloud provider firewall.
3. Have a password manager ready for `AUTH_SECRET`, `ENCRYPTION_KEY`,
   `CRON_SECRET`, the database password, and the Android keystore.
4. If you already run Beacon on Vercel, have the existing `AUTH_SECRET` and
   `ENCRYPTION_KEY` available. Do **not** generate new ones unless you intend
   to sign everyone out and make encrypted fields unreadable.

---

## 2. Prepare the host

```bash
sudo apt update
sudo apt full-upgrade -y
sudo apt install -y git curl ca-certificates gnupg ufw nano jq
```

### Create the application user

```bash
sudo useradd --system --user-group --home-dir /opt/beacon --shell /usr/sbin/nologin beacon
sudo mkdir -p /opt/beacon
sudo chown beacon:beacon /opt/beacon
```

The service runs as `beacon`, not as root. The `nologin` shell only blocks
interactive login; `sudo -u beacon <command>` still works.

### Firewall

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status
```

Do **not** open `3000`, `8089`, or `5432`. The app binds to `127.0.0.1` (`8089` in Docker or `3000` bare-metal) and PostgreSQL listens only on loopback. If you use Cloudflare Tunnel (`Option B` in `deploy/Caddyfile`) instead of direct public TLS, close `80/tcp` and `443/tcp` as well and bind Caddy Option B to `127.0.0.1`.

### Optional swap for a 1 GB host

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h
```

---

## 3. Install Node.js 22

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node --version   # must be v22.x or newer
npm --version
```

The systemd unit assumes `npm` is at `/usr/bin/npm`. If `which npm` prints a
different path, edit `deploy/beacon.service` before installing it.

---

## 4. Install PostgreSQL

```bash
sudo apt install -y postgresql postgresql-contrib
sudo systemctl enable --now postgresql
sudo systemctl status postgresql --no-pager
psql --version
```

Beacon needs PostgreSQL 15 or newer. Ubuntu 24.04 installs 16 and Debian 12
installs 15. If you are migrating an existing Neon database, read
[§13.3](#133-dump-the-neon-database) first: the dump must match the source
server's major version.

### Create the database and role

Generate a URL-safe password first:

```bash
DB_PASSWORD="$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))")"
[ -n "$DB_PASSWORD" ] || { echo 'DB_PASSWORD is empty; run the generator again' >&2; exit 1; }
echo "$DB_PASSWORD"
```

Store it in your password manager. Keep using the same shell for the next
command, or re-export `DB_PASSWORD`; the SQL below interpolates it. Then create
the role and database:

```bash
sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'beacon') THEN
    CREATE ROLE beacon LOGIN PASSWORD '$DB_PASSWORD';
  ELSE
    ALTER ROLE beacon WITH LOGIN PASSWORD '$DB_PASSWORD';
  END IF;
END
\$\$;
SQL

sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='beacon'" \
  | grep -q 1 || sudo -u postgres createdb -O beacon beacon
```

Verify the exact connection string the app will use:

```bash
PGPASSWORD="$DB_PASSWORD" psql \
  "postgresql://beacon@127.0.0.1:5432/beacon?sslmode=disable" \
  -c 'select current_database(), current_user, now();'
```

If this fails, fix PostgreSQL authentication before continuing. Typical causes
are a wrong password or a `pg_hba.conf` without a `host ... 127.0.0.1/32
scram-sha-256` line. The default Debian/Ubuntu configuration already has one.

PostgreSQL stays on loopback. `sslmode=disable` is correct for a local socket
or loopback TCP connection. If you move the database to another host, use
`sslmode=require` (or stronger) and a firewall rule that allows only the app.

---

## 5. Install Caddy

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
  | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
  | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install -y caddy
```

Do not configure Caddy yet. Finish the application first, then install the
site configuration in [§8](#8-enable-https-with-caddy).

---

## 6. Install Beacon

```bash
sudo -u beacon -H git clone https://github.com/KaveeshKrishna/beacon.git /opt/beacon
sudo -u beacon -H git -C /opt/beacon log -1 --oneline
sudo -u beacon -H bash -lc 'cd /opt/beacon && npm ci'
```

`-H` sets `HOME=/opt/beacon` for the command. Without it, `sudo -u` may leave
`HOME` pointing at your own account, and npm fails with `EACCES` while writing
its cache.

`npm ci` uses the committed lockfile and runs the MapLibre worker copy step.
If the clone fails because `/opt/beacon` is not empty, move the existing
contents aside rather than deleting them.

### Generate the three secrets

Run these on the VPS. Each command prints one line; store each value in the
password manager immediately.

```bash
node -e "console.log('AUTH_SECRET=' + require('crypto').randomBytes(32).toString('base64'))"
node -e "console.log('ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('base64'))"
node -e "console.log('CRON_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
```

- `AUTH_SECRET` signs session tokens, device tokens, pairing codes, email
  tokens, and hashed IPs. Changing it invalidates every session and device
  pairing.
- `ENCRYPTION_KEY` must decode to exactly 32 bytes. It encrypts TOTP secrets,
  SMS numbers, FCM tokens, and photo bytes. **Back it up offline.** Losing it
  makes those fields permanently unreadable.
- `CRON_SECRET` authenticates the maintenance timer.

### Create the production environment file

Use `.env` in your app directory (for both Docker Compose and bare-metal systemd; `.env.production` remains supported by `drizzle.config.ts` and maintenance scripts for older installs):

```bash
cp deploy/beacon.env.example .env
nano .env
chmod 600 .env
```

Fill at least these values:

| Variable | Value |
| --- | --- |
| `APP_URL` | `https://beacon.example.com` — the exact final origin, no trailing slash |
| `TRUSTED_PROXY` | `forwarded` (direct Caddy) or `cloudflare` (behind Cloudflare Tunnel) |
| `SITE_MODE` | `private` for personal/family dashboards, or `public` for marketing root |
| `DATABASE_URL` | Local Postgres or Neon `-pooler` URL (`?sslmode=require`) |
| `DATABASE_DRIVER` | Omit for Neon URLs, or set `postgres` for local PostgreSQL |
| `DATABASE_POOL_MAX` | Optional; omit to auto-tune from RAM/CPU (`src/lib/runtime-profile.ts`) |
| `AUTH_SECRET` | generated base64 value |
| `ENCRYPTION_KEY` | the other generated base64 value |
| `CRON_SECRET` | generated hex value |
| `EMAIL_*`, `RESEND_*` | see [§10](#10-email-and-the-first-account) |
| `NEXT_PUBLIC_APK_URL` | the APK link, see [§11](#11-android-apk-and-in-app-updates) |
| `NEXT_PUBLIC_GITHUB_URL` | your source URL, for AGPL compliance |
| `NEXT_PUBLIC_OPERATOR_NAME` | your name or project name |
| `NEXT_PUBLIC_CONTACT_EMAIL` | an address you actually monitor |

Docker Compose deployment (recommended for low-spec VPS hosts or keeping Neon DB):

```bash
./deploy/auto-tune.sh
docker compose up -d --build
```

`deploy/auto-tune.sh` reads `/proc/meminfo` and `nproc` and writes `compose.override.yml` with conservative memory, swap, CPU, and Node heap limits matched to your machine. If you run PostgreSQL on the same VPS host alongside Docker (`compose.yml` uses a bridge network), point Docker's `DATABASE_URL` at the host bridge/gateway (`host.docker.internal` with `extra_hosts`) or switch to `postgres` on Docker rather than `127.0.0.1`.

Keep `ALLOW_SIGNUPS=true` for now. You will close it after creating your
account.

In `deploy/beacon.env.example`, `NEXT_PUBLIC_APK_URL` points at
`https://github.com/OWNER/beacon/releases/latest/download/beacon.apk` (replace `OWNER` with your GitHub username or fork). If you prefer hosting the APK locally under `/downloads/beacon.apk` instead of GitHub Releases, complete [§11 Option B](#11-android-apk-and-in-app-updates) before building.

> **Build-time values:** every `NEXT_PUBLIC_*` value is inlined during
> `npm run build`. Changing one later requires a rebuild, not just a restart.
> Server-only values (`DATABASE_URL`, secrets, `BEACON_ANDROID_*`) are read at
> runtime and only need a restart.

### Apply migrations

```bash
sudo -u beacon -H bash -lc 'cd /opt/beacon && npm run db:migrate'
```

`drizzle.config.ts` loads `.env.local`, then `.env`, then `.env.production`.
The command applies migrations `0000` through `0005` in order. Confirm as the
database superuser, so this works in a fresh shell:

```bash
sudo -u postgres psql -d beacon \
  -c "select count(*) from information_schema.tables where table_schema='public';"
```

You should see `20`. Drizzle's journal table lives in the `drizzle` schema and
is not part of that count. A failure here usually means `DATABASE_URL` in `.env` is still the example value, or `drizzle.config.ts` is not finding the file.

> **Never use `npm run db:push` on a production database.** It is a development
> convenience and can drop columns. Use `db:migrate`.

### Build

```bash
sudo -u beacon -H bash -lc 'cd /opt/beacon && npm run build'
```

If the build is killed on a 1 GB host, add the swap from [§2](#optional-swap-for-a-1-gb-host)
or run:

```bash
sudo -u beacon -H bash -lc 'cd /opt/beacon && NODE_OPTIONS=--max-old-space-size=2048 npm run build'
```

The build must complete without a live database connection. The app connects
lazily on the first request.

---

## 7. Run Beacon under systemd

```bash
sudo cp /opt/beacon/deploy/beacon.service /etc/systemd/system/beacon.service
sudo systemctl daemon-reload
sudo systemctl enable --now beacon.service
sudo systemctl status beacon.service --no-pager
```

Check the local listener and health endpoint:

```bash
ss -ltnp | grep 3000          # must be 127.0.0.1:3000, not 0.0.0.0:3000
curl -fsS http://127.0.0.1:3000/api/health/live
curl -fsS http://127.0.0.1:3000/api/health
```

`/api/health/live` returns `{"status":"ok"}`. `/api/health` also runs
`SELECT 1` and returns `{"status":"ok"}` when the database is reachable. A
`503 degraded` means the app is running but cannot reach PostgreSQL; check
`journalctl -u beacon -n 100 --no-pager`.

Useful service commands:

```bash
sudo systemctl restart beacon
sudo systemctl stop beacon
journalctl -u beacon -f
journalctl -u beacon -n 200 --no-pager
```

---

## 8. Enable HTTPS with Caddy

Install the site configuration:

```bash
sudo cp /opt/beacon/deploy/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile      # replace beacon.example.com; change 8089 -> 3000 if using bare-metal Node
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl restart caddy
sudo systemctl status caddy --no-pager
```

Watch the certificate issuance:

```bash
journalctl -u caddy -f
```

Then, from another machine:

```bash
curl -I https://beacon.example.com/api/health/live
curl -fsS https://beacon.example.com/api/health
```

The first request may take a few seconds while Caddy obtains the certificate.
If it fails, confirm DNS, ports 80/443, and that no other service is using
those ports. Caddy stores certificates under `/var/lib/caddy`; they renew
automatically. Do not copy the Vercel deployment's certificate or configure a
manual certificate unless you have a specific reason.

The supplied Caddyfile overwrites `X-Real-IP` and `X-Forwarded-For` with the
observed peer address. That is what makes `TRUSTED_PROXY=forwarded` safe. If
you put Cloudflare or another proxy in front of Caddy, the observed peer is
that proxy, not the real client; either disable the extra proxy or configure
trusted proxies deliberately. Never expose port 3000 directly while
`TRUSTED_PROXY=forwarded`.

---

## 9. Schedule maintenance and backups

### Maintenance every 10 minutes

The maintenance route deletes expired sessions and codes, applies retention,
expires stale commands, retries geofence emails, and sends offline alerts.
Offline alerts are only timely if this runs frequently.

```bash
sudo cp /opt/beacon/deploy/beacon-maintenance.sh /usr/local/bin/beacon-maintenance
sudo chmod 755 /usr/local/bin/beacon-maintenance
sudo cp /opt/beacon/deploy/beacon-maintenance.service /etc/systemd/system/
# For Docker Compose installs (port 8089) or paths outside /opt/beacon, uncomment
# and adjust BEACON_ENV_FILE and BEACON_INTERNAL_URL in /etc/systemd/system/beacon-maintenance.service.
sudo cp /opt/beacon/deploy/beacon-maintenance.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now beacon-maintenance.timer
```

Run it once and inspect the JSON response:

```bash
sudo systemctl start beacon-maintenance.service
sudo journalctl -u beacon-maintenance.service -n 30 --no-pager
```

A healthy response looks like:

```json
{"ok":true,"data":{"ranAt":"...","alertsSent":0,"geofenceRetries":0}}
```

A `503` means `CRON_SECRET` is unset in `.env`; a `401` means the
secret does not match. The timer runs at `:00`, `:10`, `:20`, and so on. Change
`OnCalendar` in `deploy/beacon-maintenance.timer` if you prefer another
cadence.

### Daily database backup

```bash
sudo cp /opt/beacon/deploy/beacon-backup.sh /usr/local/bin/beacon-backup
sudo chmod 755 /usr/local/bin/beacon-backup
sudo cp /opt/beacon/deploy/beacon-backup.service /etc/systemd/system/
sudo cp /opt/beacon/deploy/beacon-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now beacon-backup.timer
sudo systemctl start beacon-backup.service
sudo journalctl -u beacon-backup.service -n 30 --no-pager
ls -lh /var/backups/beacon/
```

The script writes a compressed custom-format dump and keeps 14 days locally.
**Copy the dumps off the VPS** with `restic`, `rclone`, `scp`, or your backup
provider. A backup on the same disk is not a disaster-recovery plan.

Back up `ENCRYPTION_KEY` separately. A database dump without the key cannot
decrypt TOTP secrets, SMS numbers, FCM tokens, or photos. A dump without
`AUTH_SECRET` still contains the data, but every session and device pairing is
invalidated.

Test a restore into a scratch database at least once:

```bash
sudo -u postgres dropdb --if-exists beacon_restore
sudo -u postgres createdb -O beacon beacon_restore

# Run pg_restore as root so it can read the 0700 backup file, but connect as
# the beacon role so the restored tables stay owned by the application user.
# Extract DATABASE_URL safely with `awk` rather than `. .env` in case other
# lines contain unquoted spaces.
sudo sh -c 'DB_URL=$(awk -F= "/^DATABASE_URL=/{v=\$0; sub(/^[^=]*=/,\"\",v); gsub(/^[\"\047]|[\"\047]\$/,\"\",v); print v; exit}" /opt/beacon/.env)
  pg_restore --no-owner \
    --dbname="${DB_URL%/*}/beacon_restore?sslmode=disable" \
    /var/backups/beacon/beacon-YYYYMMDDTHHMMSSZ.dump'

sudo -u postgres psql -d beacon_restore -c 'select count(*) from users;'
```

For a real restore, stop Beacon, restore over the `beacon` database with
`--clean --if-exists`, and start Beacon again. Keep the old dump until you have
signed in and fetched a photo:

```bash
sudo systemctl stop beacon
sudo sh -c 'DB_URL=$(awk -F= "/^DATABASE_URL=/{v=\$0; sub(/^[^=]*=/,\"\",v); gsub(/^[\"\047]|[\"\047]\$/,\"\",v); print v; exit}" /opt/beacon/.env)
  pg_restore --clean --if-exists --no-owner --dbname="$DB_URL" \
    /var/backups/beacon/beacon-YYYYMMDDTHHMMSSZ.dump'
sudo systemctl start beacon
```

---

## 10. Email and the first account

Email is optional to boot the server but required for a usable deployment:
verification links, password resets, and alerts all use it. Without a provider,
account creation still inserts the user, but the verification email fails in
the background and the account cannot pair a device until it is verified.

### Option A — Resend (recommended)

1. Create a [Resend](https://resend.com) account.
2. Add a sending domain or subdomain and publish the SPF/DKIM records Resend
   shows. Add DMARC when the domain is yours.
3. Create an API key with send permission.
4. Set in `.env`:

```dotenv
EMAIL_PROVIDER_PRIORITY=resend_first
EMAIL_FROM="Beacon <no-reply@mail.example.com>"
RESEND_API_KEY=re_...
RESEND_FROM="Beacon <no-reply@mail.example.com>"
EMAIL_DEV_LOG=false
```

5. Restart Beacon:

```bash
sudo systemctl restart beacon
```

6. Sign in and use **Settings → Email delivery → Send test message**.

See [EMAIL.md](EMAIL.md) for Relay, failover, and deliverability details.

### Option B — no email provider (bootstrap only)

For a private single-user instance, create the account in the browser and then
mark it verified in SQL:

```bash
sudo -u postgres psql -d beacon \
  -c "update users set email_verified_at = now() where email = 'you@example.com';"
```

Sign in, pair the phone, then set `ALLOW_SIGNUPS=false` and restart. Password
reset and email alerts will not work until a provider is configured. Manual SQL
is not a substitute for email recovery.

### Create the account and close registration

1. Open `https://beacon.example.com/signup`.
2. Create the account and verify the email (or use the SQL above).
3. Sign in, create a pairing code, and install the Android app.
4. Set `ALLOW_SIGNUPS=false` (and `SITE_MODE=private` if you want Sign In directly on `/`) in `.env`.
5. Restart:

```bash
sudo systemctl restart beacon
```

`ALLOW_SIGNUPS` is read at runtime, so no rebuild is needed. Existing sessions
and devices are unaffected.

---

## 11. Android APK and in-app updates

The server does not build Android APKs. You can serve the existing release APK
or build a new one on a machine with JDK 17 and Android SDK 36.

### Option A — use the published release (simplest)

Set these in `.env`:

```dotenv
NEXT_PUBLIC_APK_URL=https://github.com/KaveeshKrishna/beacon/releases/latest/download/beacon.apk
BEACON_ANDROID_UPDATE_MANIFEST_URL=https://api.github.com/repos/KaveeshKrishna/beacon/releases/latest
```

To automate signed APK releases cleanly via GitHub Actions instead of building locally on your workstation or VPS, configure `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` (and optional `ANDROID_GOOGLE_SERVICES_JSON` for FCM) in **Repository Secrets**, plus `BEACON_BASE_URL` (for example `https://beacon.example.com`) in **Repository Variables** — pushes to tags like `v0.2.2` automatically test, lint, sign, checksum, and publish `beacon.apk` + `beacon.apk.sha256` via `.github/workflows/release-android.yml`.

Then rebuild, because `NEXT_PUBLIC_APK_URL` is a build-time value:

```bash
sudo -u beacon -H bash -lc 'cd /opt/beacon && npm run build'
sudo systemctl restart beacon
```

The update route fetches the GitHub `releases/latest` response, reads the
`beacon.apk` and `beacon.apk.sha256` assets, and caches the result for 15
minutes. GitHub's unauthenticated API is rate-limited; if that becomes a
problem, use the explicit variables below instead.

### Option B — host the APK on the VPS

```bash
sudo -u beacon mkdir -p /opt/beacon/public/downloads
# Copy the signed APK to /opt/beacon/public/downloads/beacon.apk
sudo -u beacon sha256sum /opt/beacon/public/downloads/beacon.apk
```

Set:

```dotenv
NEXT_PUBLIC_APK_URL=https://beacon.example.com/downloads/beacon.apk
BEACON_ANDROID_VERSION=0.2.2
BEACON_ANDROID_APK_URL=https://beacon.example.com/downloads/beacon.apk
BEACON_ANDROID_APK_SHA256=<the 64-character sha256 output>
```

Rebuild and restart. The file is served from `public/`; replacing it later does
not require a rebuild as long as the URL stays the same. If the version
changes, update `BEACON_ANDROID_VERSION` and the hash, then restart.

Verify the endpoint:

```bash
curl -fsS https://beacon.example.com/api/app/update | jq .
```

It must return `enabled: true`, the intended `versionName`, the matching
`sha256`, and an HTTPS `apkUrl`.

### Building a new APK

Use the instructions in [ANDROID.md](ANDROID.md) and [DEPLOYMENT.md](DEPLOYMENT.md#5-build-and-publish-the-android-app).

> **Signing key warning:** Android only accepts an update signed by the same
> key as the installed app. The release keystore (`android/beacon-release.jks`)
> and `android/keystore.properties` are git-ignored and are **not** in the
> repository. If you rebuild on a new machine, copy them securely from the old
> build machine first. If the key is lost, existing installs cannot update;
> users must uninstall and reinstall, which erases the local queue and pairing.

### Existing devices and a new domain

The Android app stores the server URL from pairing. If you move the server to a
new hostname, existing devices keep calling the old host until they are
re-paired or reconnected against the new URL. The cleanest migration is to
keep the same hostname (for example, `beacon.example.com`) and point its DNS at
the VPS. If the hostname must change, plan to re-pair every device.

---

## 12. Monitoring and routine checks

### Health

```bash
curl -fsS https://beacon.example.com/api/health/live
curl -fsS https://beacon.example.com/api/health
```

Monitor `/api/health/live` every minute and `/api/health` every five minutes
from an external uptime service. Alert after three consecutive `/api/health`
failures, not one; a database restart can produce a single `503`.

### Logs

```bash
journalctl -u beacon -f
journalctl -u caddy -f
journalctl -u beacon-maintenance.service -n 50 --no-pager
journalctl -u beacon-backup.service -n 50 --no-pager
```

The application logger redacts keys that look like tokens, passwords, secrets,
and authorization headers, but logs are still sensitive. Do not paste full
request bodies or coordinates into issues.

### Timers and disk

```bash
systemctl list-timers --all | grep beacon
df -h
du -sh /var/backups/beacon /opt/beacon/public/downloads
```

### Weekly

- Confirm the maintenance timer ran and the JSON response is plausible.
- Check `/api/health` and `journalctl -u beacon` for errors.
- Review email failures in the dashboard or `email_logs`.
- Check database size and backup freshness.

### Monthly

- Apply OS updates, then `npm ci`, tests, and a production build.
- Verify a backup restore into a scratch database.
- Review audit actions for unexpected account, MFA, device, or reconnect events.
- Test one device: locate, ring, lost mode, photo.

### Quarterly

- Rotate `CRON_SECRET` and provider keys.
- Review session and device counts.
- Re-read [THREAT_MODEL.md](THREAT_MODEL.md).
- Verify the Android release keystore backup.

See [OPERATIONS.md](OPERATIONS.md) for incident response, key rotation, and
retention details.

---

## 13. Migrating from an existing Vercel + Neon deployment

This is the recommended cutover if you already have users, devices, or
history. Do it during a quiet period. The Android app queues fixes locally, so
a short server outage does not lose them.

### 13.1 Keep the same hostname

The least disruptive move is to keep the existing hostname and point its DNS
at the VPS. Then:

- `APP_URL` stays the same.
- Existing browser sessions keep working if `AUTH_SECRET` is unchanged.
- Existing device tokens keep working if `AUTH_SECRET` is unchanged.
- The Android app does not need to be re-paired.

If you must change the hostname, every Android device must be re-paired or
reconnected to the new URL. Plan for that explicitly.

### 13.2 Copy the secrets, not new ones

From Vercel → **Settings → Environment Variables**, copy:

- `AUTH_SECRET`
- `ENCRYPTION_KEY`
- any `EMAIL_*`, `RELAY_*`, `RESEND_*`, `FCM_*`, and `NEXT_PUBLIC_*` values you
  want to keep

Put the same `AUTH_SECRET` and `ENCRYPTION_KEY` into the VPS `.env`. `CRON_SECRET` can be regenerated because only the scheduler uses it. You can also keep `DATABASE_URL` pointing directly at Neon PostgreSQL (and optionally deploy [`deploy/cloudflare-worker/`](../deploy/cloudflare-worker/README.md)) instead of dumping/restoring onto local PostgreSQL if your VPS uses an intermittent home ISP connection.

If you generate a new `AUTH_SECRET`, every user must sign in again and every
device must be re-paired. If you generate a new `ENCRYPTION_KEY`, TOTP secrets,
SMS numbers, FCM tokens, and photos become unreadable. Do not do either unless
you accept that outcome.

### 13.3 Dump the Neon database

**Check the version first.** Run `select version();` against Neon. `pg_dump`
must be the same or a newer major version than the server, and the target
PostgreSQL should be the same or newer than the dump. Ubuntu 24.04 ships
PostgreSQL 16; if Neon runs 17, install `postgresql-17` and
`postgresql-client-17` from the
[PGDG repository](https://www.postgresql.org/download/linux/ubuntu/) before
dumping, or run a version-17 `pg_dump` on another machine. Restoring a
version-17 dump into a version-16 server is not supported.

Use the **direct** (non-pooler) Neon connection string. If the project has
exceeded its quota, connections may fail; restore from an existing dump or
temporarily raise the plan to take one.

```bash
pg_dump "$NEON_DIRECT_URL" \
  --format=custom \
  --no-owner \
  --file=beacon-neon.dump
```

Do not include `--clean`; you are restoring into an empty database.

### 13.4 Restore into the VPS database

On the VPS, after PostgreSQL and the `beacon` role exist. Stop Beacon first; an
open connection would make `dropdb` fail:

```bash
sudo systemctl stop beacon
sudo -u postgres dropdb --if-exists beacon
sudo -u postgres createdb -O beacon beacon

# Connect as the beacon role, not postgres, so restored objects are owned by
# the application user. Run the command as root so it can read a dump stored
# under /root or another restricted directory.
sudo sh -c 'DB_URL=$(awk -F= "/^DATABASE_URL=/{v=\$0; sub(/^[^=]*=/,\"\",v); gsub(/^[\"\047]|[\"\047]\$/,\"\",v); print v; exit}" /opt/beacon/.env)
  pg_restore --no-owner --dbname="$DB_URL" /path/to/beacon-neon.dump'
```

If you already ran migrations into `beacon`, drop and recreate it before the
restore, or restore into a fresh database and point `DATABASE_URL` at it.
`pg_restore` reports errors for objects that already exist; a restore into the
freshly created database should finish without them.

Run the migrations once to confirm the schema journal is current:

```bash
sudo -u beacon -H bash -lc 'cd /opt/beacon && npm run db:migrate'
```

Then verify as the database superuser and start Beacon:

```bash
sudo -u postgres psql -d beacon \
  -c "select count(*) from users; select count(*) from devices; select count(*) from locations;"
sudo systemctl start beacon
```

### 13.5 Cut over

1. Stop the Vercel deployment or disable its cron so two servers cannot write
   to different databases.
2. Point DNS at the VPS (if keeping the same hostname).
3. Confirm Beacon is running (`systemctl status beacon --no-pager`).
4. Confirm `/api/health`, sign in, and check a device's last location.
5. Confirm `/api/app/update` still returns the intended APK.
6. Keep the Neon project and the Vercel deployment read-only for a few days as
   a rollback path.
7. Remove the old `CRON_SECRET` from the external scheduler once the VPS timer
   is confirmed.

### 13.6 What survives

| Data | Survives with the same `AUTH_SECRET` / `ENCRYPTION_KEY`? |
| --- | --- |
| Users, locations, geofences, commands, audit logs | Yes |
| Passwords | Yes |
| Browser sessions | Yes with the same `AUTH_SECRET` and hostname |
| Device pairings and bearer tokens | Yes with the same `AUTH_SECRET` |
| TOTP secrets, SMS numbers, FCM tokens, photos | Yes with the same `ENCRYPTION_KEY` |
| Android app's server URL | Yes only if the hostname stays the same |

---

## 14. Upgrades and rollback

### Upgrade

```bash
# 1. Back up first.
sudo systemctl start beacon-backup.service

# 2. Stop the app.
sudo systemctl stop beacon

# 3. Update the code.
sudo -u beacon -H git -C /opt/beacon pull --ff-only
sudo -u beacon -H git -C /opt/beacon log -1 --oneline

# 4. Install, build, then migrate. Building first means a failed build leaves
#    the database untouched and the previous schema intact.
sudo -u beacon -H bash -lc 'cd /opt/beacon && npm ci && npm run build && npm run db:migrate'

# 5. Start and verify.
sudo systemctl start beacon
sudo systemctl status beacon --no-pager
curl -fsS http://127.0.0.1:3000/api/health
```

Read [CHANGELOG.md](../CHANGELOG.md) before every upgrade. Migrations are
forward-only; if a migration fails, do not start the new code. Restore the
backup or fix the migration first.

### Rollback

```bash
sudo systemctl stop beacon
sudo -u beacon -H git -C /opt/beacon checkout <previous-commit>
sudo -u beacon -H bash -lc 'cd /opt/beacon && npm ci && npm run build'
sudo systemctl start beacon
```

If the previous release requires an older schema, restore the matching
database backup. Do not point old code at a schema it does not understand.

---

## 15. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `Invalid environment configuration` at startup | Missing or malformed variable | Compare `.env` with `deploy/beacon.env.example`; `ENCRYPTION_KEY` must decode to 32 bytes |
| `502 Bad Gateway` from Caddy | Container/Node process not running | `docker compose ps` or `systemctl status beacon`; check loopback port (`8089` / `3000`) |
| Caddy cannot obtain a certificate | DNS not pointing at the VPS, or ports 80/443 blocked | `dig +short your.domain`; open ports in host and cloud firewalls; `journalctl -u caddy` |
| Login redirects in a loop | `APP_URL` host differs from the browser host | Set `APP_URL` to the exact HTTPS origin and restart |
| `403 origin_rejected` | Request came from a different origin, or the proxy headers are wrong | Use the canonical host; set `TRUSTED_PROXY=cloudflare` behind Cloudflare Tunnel or `forwarded` behind direct Caddy |
| `ECONNREFUSED 127.0.0.1:5432` | PostgreSQL is down or not listening | `systemctl status postgresql`; `ss -ltnp \| grep 5432` |
| `password authentication failed for user "beacon"` | Wrong password or `pg_hba.conf` | Reset the role password; verify the `psql` command from §4 |
| `DATABASE_DRIVER` error or Neon-specific failure | App is trying the Neon HTTP driver against a local database | Set `DATABASE_DRIVER=postgres` for local Postgres, or omit for `*.neon.tech` |
| `npm run db:migrate` cannot find `DATABASE_URL` | `.env` missing or unreadable | `ls -la .env`; run inside app directory; check `drizzle.config.ts` |
| Build killed with `Killed` or out of memory | 1–3 GB host without swap or uncapped build | Add swap or run `NODE_OPTIONS=--max-old-space-size=1024 npm run build` (handled automatically in `Dockerfile`) |
| `EACCES` writing `.next` | Files owned by the wrong user | `sudo chown -R beacon:beacon /opt/beacon` |
| Maintenance returns `503` | `CRON_SECRET` unset | Set it in `.env` and restart Beacon so the route reloads it |
| Maintenance returns `401` | Scheduler secret mismatch | Update `.env`; rerun the service |
| Email never arrives | No provider, unverified domain, or wrong key | Check **Settings → Email delivery**, `email_logs`, and `journalctl -u beacon` |
| `/api/app/update` returns `enabled:false` | No update source configured, or the manifest/assets failed to parse | Set `BEACON_ANDROID_UPDATE_MANIFEST_URL` or the explicit triple; confirm `beacon.apk` and `beacon.apk.sha256` |
| The app still offers the old version | Response cached for 300 s; upstream cached for 900 s | Wait up to 15 minutes, or restart after changing explicit variables |
| Update download fails integrity check | APK and hash do not match, or the APK was signed with a different key | Regenerate the hash, replace both, and verify the signing certificate |
| `git pull` refuses because of local changes | Someone edited tracked files on the server | `git status`; move the changes aside; do not blindly reset production |

For incidents and key rotation, see [OPERATIONS.md](OPERATIONS.md).

---

## 16. Verification checklist

Copy this into the handoff ticket and tick every item.

- [ ] `node --version` is v22 or newer.
- [ ] `psql` connects to `beacon` as the `beacon` role.
- [ ] `npm run db:migrate` completes and reports the current migration.
- [ ] `npm run build` completes without a database connection.
- [ ] `systemctl is-active beacon caddy` returns `active` for both.
- [ ] `ss -ltnp` shows Node on `127.0.0.1:3000`, PostgreSQL on `127.0.0.1:5432`, and Caddy on `*:443`.
- [ ] `curl https://your.domain/api/health/live` returns `200`.
- [ ] `curl https://your.domain/api/health` returns `200` and `{"status":"ok"}`.
- [ ] `systemctl list-timers --all | grep beacon` shows both timers.
- [ ] A manual `beacon-maintenance.service` run returns `200` with JSON.
- [ ] A manual `beacon-backup.service` run creates a dump.
- [ ] The first account is created and verified.
- [ ] `ALLOW_SIGNUPS=false` is set and Beacon has been restarted.
- [ ] A physical Android device pairs, uploads a fix, and appears in the dashboard.
- [ ] `/api/app/update` returns the intended version and SHA-256.
- [ ] `ENCRYPTION_KEY` and the database password are in the password manager.
- [ ] The Android keystore is backed up in two places (if you build the app).
- [ ] Only ports 22, 80, and 443 are open.
- [ ] A backup has been copied off the VPS.

---

## 17. Handoff notes for an AI agent

If you are an AI agent taking over this repository:

1. Read `AGENTS.md` first, then this file, then `.env.example` and the files in
   `deploy/`.
2. Do not invent a different deployment stack. The repository is designed for
   a standard Node.js host with PostgreSQL. The supplied systemd and Caddy
   templates are the supported path.
3. Set `DATABASE_DRIVER=postgres` for a self-hosted PostgreSQL. The app infers
   `neon` only for `*.neon.tech` URLs; an explicit value avoids surprises.
4. Use `npm run db:migrate`, never `db:push`, on a database with real data.
5. Preserve `ENCRYPTION_KEY` and `AUTH_SECRET` when migrating. Generating new
   ones is destructive in different ways; read [§13.2](#132-copy-the-secrets-not-new-ones).
6. Preserve the Android signing key. It is not in the repository. A new key
   cannot update an installed app.
7. Keep `TRUSTED_PROXY=forwarded` only while Caddy is the only path to the app.
   Bind Node to `127.0.0.1`, not `0.0.0.0`.
8. `NEXT_PUBLIC_*` values are build-time. Rebuild after changing them.
9. Back up before every upgrade and test one restore.
10. Do not commit `.env`, `.env.production`, the keystore, APKs, `google-services.json`, dumps, or personal domains.
