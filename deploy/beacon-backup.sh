#!/bin/sh
set -eu
umask 077

. /opt/beacon/.env.production

backup_dir="${BEACON_BACKUP_DIR:-/var/backups/beacon}"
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
