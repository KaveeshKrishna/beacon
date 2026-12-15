# Cloudflare Worker Edge Failover (Optional)

If your Beacon database lives on **Neon PostgreSQL** while the Next.js server
runs at home behind a Cloudflare Tunnel (`cloudflared`), a home Wi-Fi or power
loss makes your origin temporarily unreachable.

Deploying this lightweight Worker on `<your-domain>/api/device/*` solves that:

1. **Normal operation:** Every request proxies straight to your home VPS with
   no behavior change (geofence alerts, low-battery emails, photo uploads, and
   dashboard actions all run on your VPS).
2. **During a home outage (HTTP 502/503/52x or timeout):** The Worker falls
   back directly to Neon DB via HTTP (`@neondatabase/serverless`) for:
   - `POST /api/device/locations` — persists location batches into `locations`
   - `POST /api/device/heartbeat` — updates `devices.last_seen_at` & telemetry
   - `GET /api/device/commands` — delivers pending dashboard commands
   - `POST /api/device/commands/ack` — marks delivered commands acknowledged

This keeps **all paired devices (including existing `v0.1.9` APKs)** reporting
live locations into Neon DB while your home server is offline. You do **not**
need to store `ENCRYPTION_KEY` in Cloudflare; secrets like SMS numbers, TOTP, and
photos remain isolated to your home VPS.

## Free-tier setup

Cloudflare Workers Free includes 100,000 requests/day. Beacon's low-battery
check-ins typically use under a few hundred requests/day per family.

1. Ensure your domain DNS record in Cloudflare is **Proxied** (orange cloud) and
   your Tunnel points to your VPS.
2. Install dependencies & deploy from `deploy/cloudflare-worker/`:

   ```bash
   cd deploy/cloudflare-worker
   npm install
   ```

   **Authenticate Wrangler (choose based on your machine):**

   - **On a headless Linux VPS (SSH / no desktop browser):** `npx wrangler login` fails with `Missing file or directory: xdg-open` because it tries to open a browser locally. Use a Cloudflare **API Token** instead:
     1. In any browser on your PC, open **Cloudflare Dashboard -> My Profile -> API Tokens -> Create Token**.
     2. Click **Use template** on **"Edit Cloudflare Workers"** (under Account Resources select your account; under Zone Resources select your domain's zone -> **Continue to summary -> Create Token**).
     3. Back on your VPS terminal:
        ```bash
        export CLOUDFLARE_API_TOKEN="paste-your-token-here"
        npx wrangler whoami
        ```
   - **On Windows / macOS with a browser:** simply run `npx wrangler login`.

   Then upload the two secrets and deploy the Worker:

   ```bash
   npx wrangler secret put DATABASE_URL   # your Neon *-pooler URL
   npx wrangler secret put AUTH_SECRET    # exact AUTH_SECRET from your VPS .env
   npx wrangler deploy
   ```

   *(If the host OS ships Node `< 22.19.0`, run `wrangler` inside `node:22-alpine` instead of upgrading host Node:*
   ```bash
   docker run --rm -it -u "$(id -u):$(id -g)" -e HOME=/tmp -e CLOUDFLARE_API_TOKEN \
     -v "$PWD":/app -w /app node:22-alpine sh -c \
     'npx wrangler whoami && npx wrangler secret put DATABASE_URL && npx wrangler secret put AUTH_SECRET && npx wrangler deploy'
   ```
   *@neondatabase/serverless is the only runtime package bundled into the Worker; `wrangler`/`miniflare`/`esbuild` are CLI devDependencies only used during upload.)*

3. In the Cloudflare Dashboard -> **Workers & Pages** -> `beacon-edge-failover`
   -> **Domains** tab -> **+ Add Route**:
   - Route: `beacon.your-domain.com/api/device/*`
   - Failure mode: **Fail open** (optional, or standard Worker routing)

## Testing failover

Temporarily stop the local `beacon` container on your VPS and tap **Sync now**
or **Send location** in the Beacon Android app. Responses during outage include
`X-Beacon-Failover: neon-edge` and locations appear in Neon immediately.
