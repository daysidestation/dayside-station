#!/bin/bash
# Switching a television off and on makes X choose its preferred mode, which
# leaves the browser drawing in one corner. Restore the mode only when it drifts.
set -u
OUTPUT=${KIOSK_OUTPUT:-HDMI-1}
MODE=${KIOSK_MODE:-1920x1080}
RATE=${KIOSK_RATE:-60}

while true; do
  line=$(xrandr --query 2>/dev/null | grep -E "^$OUTPUT connected" || true)
  if [ -n "$line" ]; then
    now=$(grep -oE '[0-9]+x[0-9]+\+[0-9]+\+[0-9]+' <<<"$line" | cut -d+ -f1 || true)
    if [ "$now" != "$MODE" ]; then
      echo "$OUTPUT is at ${now:-no mode}; restoring $MODE@$RATE"
      xrandr --output "$OUTPUT" --mode "$MODE" --rate "$RATE" --primary || echo "xrandr failed; will retry"
    fi
  fi
  sleep 5
done
