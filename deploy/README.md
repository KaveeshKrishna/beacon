# VPS deployment templates

These files are used by [docs/VPS.md](../docs/VPS.md). They assume:

- Ubuntu 24.04 or Debian 12
- the application at `/opt/beacon`, owned by the `beacon` user
- PostgreSQL on `127.0.0.1:5432`
- Caddy terminating TLS on ports 80/443
- Node.js 22 from NodeSource (the distribution package is too old), with `npm`
  at `/usr/bin/npm`

| File | Installed as |
| --- | --- |
| `beacon.service` | `/etc/systemd/system/beacon.service` |
| `beacon-maintenance.service` | `/etc/systemd/system/beacon-maintenance.service` |
| `beacon-maintenance.timer` | `/etc/systemd/system/beacon-maintenance.timer` |
| `beacon-maintenance.sh` | `/usr/local/bin/beacon-maintenance` |
| `beacon-backup.service` | `/etc/systemd/system/beacon-backup.service` |
| `beacon-backup.timer` | `/etc/systemd/system/beacon-backup.timer` |
| `beacon-backup.sh` | `/usr/local/bin/beacon-backup` |
| `Caddyfile` | `/etc/caddy/Caddyfile` |
| `beacon.env.example` | `/opt/beacon/.env.production` |

Do not copy `beacon.env.example` unchanged. Generate independent secrets and
replace every `CHANGE_ME` value.
