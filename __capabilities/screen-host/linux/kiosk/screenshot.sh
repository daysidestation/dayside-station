#!/bin/bash
# Photograph the screen as it looks now, keep a local copy, then send it to
# Station if SCREENSHOT_URL is set. Runs as root and captures as the desktop user.
set -u
set -a; . /etc/dayside/device.env; . /etc/dayside/kiosk.env; set +a
DIR=/var/tmp/kiosk-screenshots
HOME_DIR=$(getent passwd "$DEVICE_USER" | cut -d: -f6)
install -d -m 0750 -o "$DEVICE_USER" -g "$DEVICE_USER" "$DIR"
FILE=$DIR/$(date +%Y%m%d-%H%M%S).jpg
HERE=$(dirname "$(readlink -f "$0")")
runuser -u "$DEVICE_USER" -- env HOME="$HOME_DIR" XDG_RUNTIME_DIR="/run/user/$(id -u "$DEVICE_USER")" \
  bash -c '. "$1/../display/display.sh"; display_env; display_capture "$2"' _ "$HERE" "$FILE" || { echo "capture failed"; exit 1; }
echo "captured $FILE"
find "$DIR" -name '*.jpg' -mtime +14 -delete
[ -n "${SCREENSHOT_URL:-}" ] || exit 0

# The image is too large for a command line, so build the request in a file.
BODY=$(mktemp); trap 'rm -f "$BODY"' EXIT
{ printf '{"deviceId":"%s","mimeType":"image/jpeg","timestamp":%s,"imageBase64":"' "$KIOSK_DEVICE" "$(date +%s%3N)"
  base64 -w0 "$FILE"; printf '"}'; } > "$BODY"
# This box's own key for Station, when it was given one. Never over plain HTTP.
KEY=/etc/dayside/garage-keypad.key; AUTH=()
[[ "$SCREENSHOT_URL" == https://* && -r "$KEY" ]] && AUTH=(-H "@$KEY")
curl -sS --fail-with-body --max-time 30 "${AUTH[@]}" -H 'Content-Type: application/json' --data-binary @"$BODY" "$SCREENSHOT_URL" \
  || echo "upload failed; kept the local copy"
