#!/bin/sh
# Creates the demo household on first start, then starts the server as usual.
# The server fills in the activity (see __backend/src/5_composition/demoMode.mjs).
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

exec /usr/src/app/entrypoint.sh
