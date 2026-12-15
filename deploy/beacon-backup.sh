#!/bin/sh
set -eu
umask 077

if [ -n "${BEACON_ENV_FILE:-}" ] && [ -f "$BEACON_ENV_FILE" ]; then
  ENV_FILE="$BEACON_ENV_FILE"
elif [ -f /srv/apps/beacon/.env ]; then
  ENV_FILE="/srv/apps/beacon/.env"
elif [ -f /opt/beacon/.env ]; then
  ENV_FILE="/opt/beacon/.env"
else
  ENV_FILE="/opt/beacon/.env.production"
fi

extract_env() {
  key="$1"
  awk -v k="$key" '
    {
      line = $0;
      sub(/\r$/, "", line);
      if (match(line, "^[[:space:]]*(export[[:space:]]+)?" k "[[:space:]]*=")) {
        val = substr(line, RLENGTH + 1);
        sub(/^[[:space:]]*/, "", val);
        sub(/[[:space:]]*$/, "", val);
        if ((substr(val, 1, 1) == "\"" && substr(val, length(val), 1) == "\"") ||
            (substr(val, 1, 1) == "\047" && substr(val, length(val), 1) == "\047")) {
          val = substr(val, 2, length(val) - 2);
        }
        print val;
        exit;
      }
    }
  ' "$ENV_FILE"
}

DATABASE_URL="$(extract_env DATABASE_URL)"
if [ -z "$DATABASE_URL" ]; then
  echo "DATABASE_URL is missing in $ENV_FILE" >&2
  exit 1
fi

CFG_BACKUP_DIR="$(extract_env BEACON_BACKUP_DIR)"
backup_dir="${BEACON_BACKUP_DIR:-${CFG_BACKUP_DIR:-/var/backups/beacon}}"
install -d -m 700 "$backup_dir"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$backup_dir/beacon-$stamp.dump"

/usr/bin/pg_dump "$DATABASE_URL" \
  --format=custom \
  --no-owner \
  --file="$file"

# Keep two weeks of local dumps. Copy them off the VPS as well.
find "$backup_dir" -type f -name 'beacon-*.dump' -mtime +14 -delete

printf 'Wrote %s\n' "$file"
