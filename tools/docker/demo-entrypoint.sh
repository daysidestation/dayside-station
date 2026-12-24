#!/bin/sh
# Creates the demo household on first start, then starts the server as usual.
#
# The household's activity (today's budget, meals, workouts, notes) only makes
# sense if it follows the clock, so the generator runs once before the server
# starts and again every 15 minutes. It adds what has "happened" since and
# leaves visitors' own entries alone. The server knows nothing about
# the generator.
set -e
cd /usr/src/app

if [ -z "$(ls -A data 2>/dev/null)" ]; then
    bash tools/config/demo/render.sh demo-household data
elif [ ! -f data/demo-seed.marker ]; then
    echo "[Demo] The data folder holds a household that is not the demo. Not starting." >&2
    exit 1
fi
mkdir -p media
chown -R node:node data media

# Which process is which, so that a retake can stop them. Kept in the container, not in the data.
export DEMO_RUN_DIR=/tmp/demo-run
mkdir -p "$DEMO_RUN_DIR"
chown node:node "$DEMO_RUN_DIR"

# If the container stopped in the middle of a retake, this finishes it.
demo-moment finish

refresh() {
    demo-moment refresh "$@" || echo "[Demo] Some of today's activity could not be written. See the error above." >&2
}

refresh
while sleep 900; do refresh --server-running; done &
keep_running() {
    while true; do
        su-exec node sh tools/docker/demo-bin/helper "$1" || true
        sleep 10
    done
}
# Visitors have no fingerprint reader, so this touches one for them at the bank.
keep_running demo-finger-reader.mjs &
# Vouchers and agendas are printed; this printer takes every job.
keep_running demo-receipt-printer.mjs &
# The front door and the harbor, drawn for the time of day.
keep_running demo-cameras.mjs &
# Life triage answers mail and to-dos; this is the mailbox and the list.
keep_running demo-mail-and-todos.mjs &
# The Feed Reader reads from a FreshRSS server. This is a small one of our own.
keep_running demo-feed-server.mjs &
# The gym's MQTT broker, and somebody at the punching bag now and then.
keep_running demo-gym-sensors.mjs &

# The server is started through demo-bin/node, which first moves a prepared retake in.
PATH="/usr/src/app/tools/docker/demo-bin:$PATH" exec /usr/src/app/entrypoint.sh
