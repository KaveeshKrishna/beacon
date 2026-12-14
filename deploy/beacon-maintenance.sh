#!/bin/sh
set -eu

# The timer runs as the beacon user, which owns this 0600 file.
. /opt/beacon/.env.production

exec /usr/bin/curl \
  --fail \
  --silent \
  --show-error \
  --max-time 55 \
  -H "Authorization: Bearer ${CRON_SECRET}" \
  http://127.0.0.1:3000/api/cron/maintenance
