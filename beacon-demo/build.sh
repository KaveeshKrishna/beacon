#!/usr/bin/env bash
#
# Build the public, fully fabricated static demo of Beacon.
#
# Never modifies production src/, .next/, or the running beacon-web container.
# Copies the repo source into a temporary directory, drops src/app/api/,
# applies client-only demo swaps from src/lib/demo/swap/, builds with
# NEXT_PUBLIC_DEMO_MODE=1 (`output: "export"`), verifies zero private leaks
# and that demo shims shipped inside _next/, then publishes beacon-demo/dist/.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
NODE_MODULES="${BEACON_DEMO_NODE_MODULES:-$ROOT/node_modules}"

if [ ! -d "$NODE_MODULES" ]; then
  echo "Error: node_modules not found at $NODE_MODULES" >&2
  exit 1
fi

if [ ! -f "$ROOT/public/maplibre/maplibre-gl-worker.js" ]; then
  echo "-> Copying MapLibre worker into public/maplibre/"
  ( cd "$ROOT" && node scripts/copy-maplibre-worker.mjs )
fi

if [ ! -f "$HERE/assets/photos/photo-01.jpg" ]; then
  echo "-> Generating synthetic placeholder evidence photos"
  node "$HERE/generate-photos.mjs"
fi

TMP="$(mktemp -d)"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

echo "-> Copying project source into scratch build dir"
mkdir -p "$TMP/app"
cp -a "$ROOT/src" "$TMP/app/src"
cp -a "$ROOT/public" "$TMP/app/public"
cp -a "$ROOT/package.json" "$ROOT/package-lock.json" "$ROOT/next.config.ts" "$ROOT/tsconfig.json" "$ROOT/postcss.config.mjs" "$TMP/app/"
[ -f "$ROOT/next-env.d.ts" ] && cp -a "$ROOT/next-env.d.ts" "$TMP/app/"
ln -s "$NODE_MODULES" "$TMP/app/node_modules"

mkdir -p "$TMP/app/public/demo-assets/photos"
cp -a "$HERE/assets/photos/"*.jpg "$TMP/app/public/demo-assets/photos/"

cd "$TMP/app"

echo "-> Applying demo swaps (production src/ is never touched)"
rm -rf src/app/api
rm -f src/app/sitemap.ts
rm -f src/middleware.ts

cp src/lib/demo/swap/env-stub.ts src/lib/env.ts
cp src/lib/demo/swap/root-layout.tsx src/app/layout.tsx
cp src/lib/demo/swap/home-page.tsx src/app/page.tsx
cp src/lib/demo/swap/site-header.tsx src/components/marketing/site-header.tsx
cp src/lib/demo/swap/theme-toggle.tsx src/components/ui/theme-toggle.tsx
cp src/lib/demo/swap/app-shell.tsx src/components/app/app-shell.tsx
cp src/lib/demo/swap/app-layout.tsx src/app/app/layout.tsx
cp src/lib/demo/swap/overview-page.tsx src/app/app/page.tsx
cp src/lib/demo/swap/activity-page.tsx src/app/app/activity/page.tsx
cp src/lib/demo/swap/pair-page.tsx src/app/app/pair/page.tsx
cp src/lib/demo/swap/link-device-page.tsx src/app/app/link-device/page.tsx
cp src/lib/demo/swap/reconnect-page.tsx src/app/app/reconnect/page.tsx
cp src/lib/demo/swap/device-detail-page.tsx "src/app/app/devices/[id]/page.tsx"
cp src/lib/demo/swap/DeviceDetailClient.tsx "src/app/app/devices/[id]/DeviceDetailClient.tsx"
cp src/lib/demo/swap/settings-profile-page.tsx src/app/app/settings/page.tsx
cp src/lib/demo/swap/settings-security-page.tsx src/app/app/settings/security/page.tsx
cp src/lib/demo/swap/settings-notifications-page.tsx src/app/app/settings/notifications/page.tsx
cp src/lib/demo/swap/settings-email-page.tsx src/app/app/settings/email/page.tsx
cp src/lib/demo/swap/settings-data-page.tsx src/app/app/settings/data/page.tsx
cp src/lib/demo/swap/auth-layout.tsx "src/app/(auth)/layout.tsx"
cp src/lib/demo/swap/login-page.tsx "src/app/(auth)/login/page.tsx"
cp src/lib/demo/swap/signup-page.tsx "src/app/(auth)/signup/page.tsx"
cp src/lib/demo/swap/mfa-page.tsx "src/app/(auth)/mfa/page.tsx"
cp src/lib/demo/swap/mfa-setup-page.tsx "src/app/(auth)/mfa/setup/page.tsx"
cp src/lib/demo/swap/reset-password-page.tsx "src/app/(auth)/reset-password/page.tsx"
cp src/lib/demo/swap/verify-email-page.tsx "src/app/(auth)/verify-email/page.tsx"
cp src/lib/demo/swap/robots.ts src/app/robots.ts
cp src/lib/demo/swap/manifest.ts src/app/manifest.ts

# Drop force-dynamic from static informational pages in demo export.
for f in src/app/privacy/page.tsx src/app/security/page.tsx src/app/terms/page.tsx; do
  sed -i '/export const dynamic = "force-dynamic";/d' "$f"
done

# Replace hard server redirects with client-side demo equivalents in scratch copy.
node -e '
const fs = require("fs");
function patch(file, from, to) {
  const src = fs.readFileSync(file, "utf8");
  if (!src.includes(from)) {
    throw new Error(`Expected snippet not found in ${file}: ${from}`);
  }
  fs.writeFileSync(file, src.replace(from, to));
}
patch(
  "src/components/app/settings/data-privacy-panel.tsx",
  "window.location.assign(\"/api/account/export\");",
  "void import(\"@/lib/demo/selectors\").then((m) => m.downloadDemoExport());"
);
patch(
  "src/components/app/settings/security-settings.tsx",
  "window.location.assign(\"/login\");",
  "router.replace(\"/login\");"
);
patch(
  "src/components/auth/mfa-setup-form.tsx",
  "window.location.assign(\"/login\");",
  "router.replace(\"/login\");"
);
patch(
  "src/components/app/link-device-panel.tsx",
  "window.location.assign(result.redirectUrl);",
  "/* Demo build: suppress beacon:// protocol handoff in browser. */"
);
patch(
  "src/components/app/reconnect-panel.tsx",
  "window.location.assign(result.redirectUrl);",
  "/* Demo build: suppress beacon:// protocol handoff in browser. */"
);
'

rm -rf src/lib/demo/swap

echo "-> Building static export (NEXT_PUBLIC_DEMO_MODE=1)"
NEXT_PUBLIC_DEMO_MODE=1 \
NEXT_TELEMETRY_DISABLED=1 \
NEXT_PUBLIC_DEMO_URL="${NEXT_PUBLIC_DEMO_URL:-https://demo.beacon.example.com}" \
NEXT_PUBLIC_CONTACT_EMAIL="${NEXT_PUBLIC_CONTACT_EMAIL:-security@beacon.invalid}" \
NEXT_PUBLIC_OPERATOR_NAME="${NEXT_PUBLIC_OPERATOR_NAME:-Beacon Interactive Demo}" \
NEXT_PUBLIC_GITHUB_URL="${NEXT_PUBLIC_GITHUB_URL:-}" \
NEXT_PUBLIC_APK_URL="${NEXT_PUBLIC_APK_URL:-}" \
NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=768}" \
  npx next build

echo "-> Verifying demo bundle integrity"
if ! grep -rq "maya.demo@beacon.invalid" out/_next/; then
  echo "Error: demo fixtures marker not found in out/_next/" >&2
  exit 1
fi
if ! grep -rq "demo-assets/photos/photo-01.jpg" out/_next/; then
  echo "Error: demo photo asset marker not found in out/_next/" >&2
  exit 1
fi
if grep -rnlE "DATABASE_URL=|ENCRYPTION_KEY=|AUTH_SECRET=|CRON_SECRET=|postgres(ql)?://|AGENTS\.local\.md" out/ --exclude="maplibre-gl-worker.js"; then
  echo "Error: potential secret or private file reference detected in out/" >&2
  exit 1
fi
if [ -n "${BEACON_DEMO_FORBIDDEN_REGEX:-}" ]; then
  if grep -rnlE "$BEACON_DEMO_FORBIDDEN_REGEX" out/ --exclude="maplibre-gl-worker.js"; then
    echo "Error: BEACON_DEMO_FORBIDDEN_REGEX matched in out/" >&2
    exit 1
  fi
fi

echo "-> Publishing to $HERE/dist"
rm -rf "$HERE/dist"
cp -r out "$HERE/dist"

echo "Built Beacon demo successfully:"
du -sh "$HERE/dist"
