#!/bin/sh
set -eu
umask 077

# Load .env (preferred) or fall back to .env.production for legacy installs.
if [ -n "${BEACON_ENV_FILE:-}" ] && [ -f "$BEACON_ENV_FILE" ]; then
  ENV_FILE="$BEACON_ENV_FILE"
elif [ -f /srv/apps/beacon/.env ]; then
  ENV_FILE="/srv/apps/beacon/.env"
elif [ -f /opt/beacon/.env ]; then
  ENV_FILE="/opt/beacon/.env"
else
  ENV_FILE="/opt/beacon/.env.production"
fi

if [ ! -r "$ENV_FILE" ]; then
  echo "Environment file not readable: $ENV_FILE" >&2
  exit 1
fi

# Extract CRON_SECRET safely (last matching definition wins) without sourcing
# `.env`, so unquoted spaces or shell metacharacters elsewhere never break cron.
CRON_SECRET="$(awk '
  /^[[:space:]]*(export[[:space:]]+)?CRON_SECRET[[:space:]]*=/ {
    sub(/^[^=]*=[[:space:]]*/, "");
    sub(/\r$/, "");
    sub(/[[:space:]]*$/, "");
    if ((substr($0, 1, 1) == "\"" && substr($0, length($0), 1) == "\"") ||
        (substr($0, 1, 1) == "\047" && substr($0, length($0), 1) == "\047")) {
      $0 = substr($0, 2, length($0) - 2);
    }
    found = $0;
  }
  END { if (found != "") print found; }
' "$ENV_FILE")"

if [ -z "$CRON_SECRET" ]; then
  echo "CRON_SECRET is missing in $ENV_FILE" >&2
  exit 1
fi

INTERNAL_URL="${BEACON_INTERNAL_URL:-http://127.0.0.1:3000}"

# Supply Authorization via curl's stdin config so CRON_SECRET never appears in
# process command-line arguments (`ps`).
ESCAPED_SECRET="$(printf '%s' "$CRON_SECRET" | sed 's/\\/\\\\/g; s/"/\\"/g')"
printf 'header = "Authorization: Bearer %s"\n' "$ESCAPED_SECRET" | exec /usr/bin/curl \
  --fail \
  --silent \
  --show-error \
  --max-time 55 \
  --config - \
  "${INTERNAL_URL}/api/cron/maintenance"
