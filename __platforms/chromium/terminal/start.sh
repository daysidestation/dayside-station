#!/bin/sh
set -eu
cd "$(dirname "$0")"
: "${STATION_ORIGIN:?}" "${TERMINAL_KEY_FILE:?}" "${STATION_SINK:?}" "${DISPLAY_GUARD:?}"
printf '%s' "$STATION_ORIGIN" | grep -Eq '^https://[a-z0-9.-]+(:[0-9]+)?$' || exit 64
route=$(cat readiness)
if [ "$route" = /screen ]; then
  case "${STATION_SCREEN:-}" in ''|*[!a-zA-Z0-9_-]*) exit 64;; esac
  route=/screen/$STATION_SCREEN
else
  : "${STATION_DEVICE_ID:?}"
fi
# The site's existing read-only mode check remains mandatory.
timeout 5 "$DISPLAY_GUARD" || exit 75
timeout 5 pactl list short sinks | awk -v sink="$STATION_SINK" '$2==sink { ok=1 } END {exit !ok}' || exit 75
curl -q --silent --max-time 5 --proto '=https' --output /dev/null --write-out '%{http_code}' \
  "$STATION_ORIGIN$route" | grep -qx 200 || exit 75
export PULSE_SINK="$STATION_SINK"
unset ELECTRON_RUN_AS_NODE NODE_OPTIONS ELECTRON_ENABLE_LOGGING
exec ./electron
