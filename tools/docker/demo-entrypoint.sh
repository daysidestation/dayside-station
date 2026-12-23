#!/bin/sh
# Creates the demo household on first start, then starts the server as usual.
#
# The household's activity (today's budget, meals, workouts, notes) only makes
# sense if it follows the clock, so the generator runs once before the server
# starts and again every 15 minutes. It adds what has "happened" since and
# leaves visitors' own entries alone. The server knows nothing about it.
set -e
cd /usr/src/app

if [ -z "$(ls -A data 2>/dev/null)" ]; then
    VALUES="$(mktemp)"
    {
        echo "HOUSEHOLD_NAME=${DEMO_HOUSEHOLD_NAME:-The Oyl House}"
        echo "TIMEZONE=${DEMO_TIMEZONE:-America/New_York}"
        echo "PUBLIC_HOST=${DEMO_PUBLIC_HOST:-localhost}"
        echo "LAN_HOST=${DEMO_LAN_HOST:-localhost:3111}"
    } > "$VALUES"
    bash tools/config/render-examples.sh demo-household data "$VALUES"
elif [ ! -f data/demo-seed.marker ]; then
    echo "[Demo] The data folder holds a household that is not the demo. Not starting." >&2
    exit 1
fi
mkdir -p media
chown -R node:node data media

generate() {
    su-exec node node --no-warnings tools/config/seed-demo-activity.mjs --data-dir data --media-dir media "$@" \
        || echo "[Demo] Some of today's activity could not be written. See the error above." >&2
}

generate
while sleep 900; do generate --server-running; done &
keep_running() {
    while true; do
        su-exec node node --no-warnings "$1" data || true
        sleep 10
    done
}
# Visitors have no fingerprint reader, so this touches one for them at the bank.
keep_running tools/config/demo-finger-reader.mjs &
# Vouchers and agendas are printed; this printer takes every job.
keep_running tools/config/demo-receipt-printer.mjs &
# The front door and the harbor, drawn for the time of day.
keep_running tools/config/demo-cameras.mjs &
# Life triage answers mail and to-dos; this is the mailbox and the list.
keep_running tools/config/demo-mail-and-todos.mjs &
# The Feed Reader reads from a FreshRSS server. This is a small one of our own.
keep_running tools/config/demo-feed-server.mjs &

exec /usr/src/app/entrypoint.sh
