#!/bin/sh
set -eu
# Run against a real packaged Linux terminal ZIP. Only the dependencies
# of the launcher are simulated. Never execute the packaged runtime here.
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
unzip -qo "$1" start.sh readiness -d "$scratch"
cd "$scratch"
export STATION_SCREEN=example STATION_DEVICE_ID=fixture
export PATH="$PWD:$PATH" STATION_ORIGIN=https://fixture.test STATION_SINK=fixture DISPLAY_GUARD="$PWD/guard" TERMINAL_KEY_FILE="$PWD/key"
printf '#!/bin/sh\nshift\nexec "$@"\n' > timeout
printf '#!/bin/sh\n[ "$BLOCK" != guard ]\n' > guard
printf '#!/bin/sh\n[ "$BLOCK" = sink ] || echo 0 fixture xyz\n' > pactl
printf '#!/bin/sh\n[ "$BLOCK" = network ] || echo 200\n' > curl
printf '#!/bin/sh\n[ "$PULSE_SINK" = fixture ] && echo ready\n' > electron
chmod +x timeout guard pactl curl electron
for i in guard sink network; do
 if BLOCK=$i ./start.sh; then exit 1; else [ "$?" -eq 75 ]; fi
 echo "$i refused"
done
BLOCK=none ./start.sh | grep -x ready
