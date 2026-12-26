#!/bin/bash
# Recover sound that starts but never advances. Two stalls in a row act, one
# step at a time: the terminal, then the sound server, then say so and stop.
set -u -o pipefail
FILE=${RUNTIME_DIRECTORY:?}/stalls
state=$(curl -sf -m 20 -X POST --unix-socket /run/dayside-kiosk/control.sock http://terminal/sound | jq -r .state) || exit 0
case "$state" in
  ok) echo 0 > "$FILE"; exit 0 ;;
  stalled) ;;
  *) exit 0 ;;
esac
stalls=$(( $(cat "$FILE" 2>/dev/null || echo 0) + 1 ))
echo "$stalls" > "$FILE"
case "$stalls" in
  2) echo "sound is stalled; restarting the terminal"
     systemctl restart dayside-kiosk.service ;;
  4) echo "sound is still stalled; restarting the sound server"
     systemctl --user -M "${DEVICE_USER:?}@.host" restart wireplumber pipewire-pulse pipewire
     systemctl restart dayside-kiosk.service ;;
  6) echo "<3>sound is stalled after both repairs; the machine may need a restart" ;;
esac
