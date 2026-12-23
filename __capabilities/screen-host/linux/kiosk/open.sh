#!/bin/sh
# Bring the app back, from the desktop icon. Start it if it is not running.
curl -sf -m 5 -X POST --unix-socket /run/dayside-kiosk/control.sock http://terminal/show >/dev/null \
  || systemctl restart dayside-kiosk.service
