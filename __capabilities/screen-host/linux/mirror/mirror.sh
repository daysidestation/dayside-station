#!/bin/bash
# Show one output on another. It runs only while both are on: with nowhere to
# go, a full-screen mirror covers the page it is copying.
set -u
. "$(dirname "$0")/../display/display.sh"
: "${KIOSK_OUTPUT:?}" "${MIRROR_TO:?}"
display_wait
pid=
stop() { [ -n "$pid" ] && kill "$pid" 2>/dev/null && wait "$pid" 2>/dev/null; pid=; }
trap 'stop; exit 0' TERM INT
while true; do
  # A new Sway has a new socket. Start again rather than ask the old one.
  display_env || { stop; exit 1; }
  if display_on "$MIRROR_TO" && display_on "$KIOSK_OUTPUT"; then
    if [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; then
      wl-mirror --fullscreen-output "$MIRROR_TO" --fullscreen "$KIOSK_OUTPUT" & pid=$!
      sleep 2
      swaymsg "[app_id=\"at.yrlf.wl_mirror\"] move to output $MIRROR_TO, fullscreen enable" >/dev/null
      # Keys go to the focused window, which must be the page.
      swaymsg '[app_id="dayside-terminal"] focus' >/dev/null
    fi
  else
    stop
  fi
  sleep 3 & wait $!
done
