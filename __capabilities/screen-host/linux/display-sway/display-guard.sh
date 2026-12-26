#!/bin/bash
# Start the desktop session again when Sway has not answered for a minute.
set -u
. "$(dirname "$0")/display.sh"
missed=0
while true; do
  if display_env; then missed=0; else missed=$((missed + 1)); fi
  if [ "$missed" -ge 6 ]; then
    echo "Sway is not running; restarting the login screen"
    systemctl restart display-manager.service
    missed=0
    sleep 120
  fi
  sleep 10
done
