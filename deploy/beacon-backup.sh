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

if [ ! -r "$ENV_FILE" ]; then
  echo "Environment file not readable: $ENV_FILE" >&2
  exit 1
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
        found = val;
      }
    }
    END { if (found != "") print found; }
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

pgpass_tmp=""
dump_tmp=""
cleanup() {
  [ -n "$pgpass_tmp" ] && rm -f "$pgpass_tmp"
  [ -n "$dump_tmp" ] && rm -f "$dump_tmp"
}
trap cleanup EXIT INT TERM

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$backup_dir/beacon-$stamp.dump"
dump_tmp="$file.tmp"
CONN_URI="$DATABASE_URL"

if command -v python3 >/dev/null 2>&1; then
  pgpass_tmp="$(mktemp)"
  chmod 600 "$pgpass_tmp"
  CONN_URI="$(DB_URL="$DATABASE_URL" PGPASS_PATH="$pgpass_tmp" python3 - <<'PYEOF'
import os, urllib.parse

raw = os.environ["DB_URL"]
u = urllib.parse.urlsplit(raw)
if u.password is None:
    print(raw)
else:
    host = u.hostname or "*"
    port = str(u.port or 5432)
    db = (u.path or "/").lstrip("/") or "*"
    user = urllib.parse.unquote(u.username or "*")
    pw = urllib.parse.unquote(u.password)
    esc = lambda s: s.replace("\\", "\\\\").replace(":", "\\:")
    with open(os.environ["PGPASS_PATH"], "w", encoding="utf-8") as fh:
        fh.write(f"{esc(host)}:{port}:{esc(db)}:{esc(user)}:{esc(pw)}\n")
        fh.write(f"*:*:*:{esc(user)}:{esc(pw)}\n")
    safe_user = urllib.parse.quote(user, safe="")
    netloc = f"{safe_user}@{host}" + (f":{u.port}" if u.port else "")
    print(urllib.parse.urlunsplit((u.scheme, netloc, u.path, u.query, u.fragment)))
PYEOF
  )"
  export PGPASSFILE="$pgpass_tmp"
fi

run_dump() {
  /usr/bin/pg_dump "$CONN_URI" \
    --format=custom \
    --no-owner \
    --file="$dump_tmp"
  mv -f "$dump_tmp" "$file"
  dump_tmp=""
}

if command -v flock >/dev/null 2>&1; then
  exec 9>"$backup_dir/.backup.lock"
  flock -n 9 || {
    echo "Another beacon-backup run is already in progress." >&2
    exit 1
  }
fi

run_dump

# Keep two weeks of local dumps. Copy them off the VPS as well.
find "$backup_dir" -type f -name 'beacon-*.dump' -mtime +14 -delete

printf 'Wrote %s\n' "$file"
