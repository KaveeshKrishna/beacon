# Beacon — Public Interactive Demo

A zero-backend, fully fabricated static build of Beacon's Next.js 15 web console.

## How It Works

- Built via `bash beacon-demo/build.sh` with `NEXT_PUBLIC_DEMO_MODE=1` (`output: "export"`).
- Never touches production `src/`, `.next/`, or the `beacon-web` Docker container — all file swaps occur inside a temporary `mktemp -d` copy.
- Installs a client-side `fetch` shim (`src/lib/demo/mockServer.ts`) and `EventSource` shim (`src/lib/demo/mockEventSource.ts`) before React hydrates.
- All state (Maya Chen, 3 fabricated Portland, OR devices, geofences, commands, photos, sessions, audit/email logs) lives **strictly in memory** — no `localStorage`, no `sessionStorage`, no cookies. **Every edit reverts cleanly on page refresh** (or via **Reset demo** in the `DEMO` modal).
- Only keyless OpenFreeMap vector map tiles are fetched directly from the visitor's browser; zero requests reach the VPS API or database.

## Build

```bash
free -h && df -h /
bash beacon-demo/build.sh
```

Output lands in `beacon-demo/dist/` (gitignored).

## Serve

Use Caddy (`beacon-demo/Caddyfile.snippet`) directly on the host so the demo uses **0 extra Docker containers**, **0 Node processes**, and **~0 MB runtime RAM**.

To preview locally:

```bash
npx serve beacon-demo/dist
```
