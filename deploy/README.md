# VPS deployment templates

These files support both Docker Compose (recommended for low-spec VPS hosts)
and bare-metal systemd setups described in [docs/VPS.md](../docs/VPS.md).

| File | Purpose / Install path |
| --- | --- |
| `../Dockerfile`, `../compose.yml` | Hardened standalone container on `127.0.0.1:8089` reading `.env` |
| `auto-tune.sh` | Generates `compose.override.yml` tuned to host RAM and CPUs |
| `beacon.env.example` | Production `.env` template (copy to `.env`, `chmod 600 .env`) |
| `beacon.service` | Bare-metal Node systemd unit (when not using Docker) |
| `beacon-maintenance.service` | Oneshot maintenance runner (env-configurable path & port) |
| `beacon-maintenance.timer` | Triggers `/api/cron/maintenance` every 10 minutes |
| `beacon-maintenance.sh` | Installs as `/usr/local/bin/beacon-maintenance` |
| `beacon-backup.{service,timer,sh}` | Optional nightly `pg_dump` when self-hosting PostgreSQL |
| `Caddyfile` | Caddy reverse proxy examples (direct TLS or Cloudflare Tunnel) |
| `cloudflare-worker/` | Free Cloudflare Worker edge failover to Neon DB during VPS outages |

Always generate independent secrets and set `chmod 600 .env`.
