#!/bin/bash
# Wake the second output. The terminal may have put it to sleep.
set -u
. "$(dirname "$0")/../display/display.sh"
# With no desktop there is nothing to wake.
display_env || exit 0
display_power "${KIOSK_SECOND_OUTPUT:?}" on
