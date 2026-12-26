#!/bin/bash
# Start the desktop session again when Sway has not answered for a minute.
set -u
. "$(dirname "$0")/display.sh"
# Somebody signed in to another desktop here. A login screen is not somebody,
# and a Sway that hangs still has its process.
elsewhere() {
  [ "$(loginctl show-session "$(loginctl show-seat seat0 -p ActiveSession --value)" -p Class --value 2>/dev/null)" = user ] &&
    ! pgrep -u "${XDG_RUNTIME_DIR##*/}" -x sway >/dev/null
}
# Signing in takes a while after a start.
sleep 120
missed=0
while true; do
  if display_env || elsewhere; then missed=0; else missed=$((missed + 1)); fi
  if [ "$missed" -ge 6 ]; then
    echo "Sway is not running; restarting the login screen"
    systemctl restart display-manager.service
    missed=0
    sleep 120
  fi
  sleep 10
done
