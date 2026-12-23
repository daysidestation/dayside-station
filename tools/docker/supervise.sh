#!/bin/sh
# Keep one command running: supervise.sh <command> [args...]
#
# When the command ends by itself it is started again. When the container is
# stopped, the command gets the stop signal and STOP_GRACE_SECONDS to save what
# it still holds, then it is ended and this script exits. The default stays
# inside the 10 seconds Docker allows before it kills everything.
grace=${STOP_GRACE_SECONDS:-8}
child=
stopping=

stop() {
    [ -z "$stopping" ] || return 0
    stopping=1
    [ -z "$child" ] || kill -TERM "$child" 2>/dev/null
}
trap stop TERM INT

while [ -z "$stopping" ]; do
    "$@" &
    child=$!
    # A stop that arrived while the command was starting has not reached it yet.
    [ -z "$stopping" ] || kill -TERM "$child" 2>/dev/null
    wait "$child"
    status=$?
    [ -z "$stopping" ] || break
    echo "[Supervisor] The app ended with status $status. Starting it again." >&2
    child=
    sleep 1
done

waited=0
while [ -n "$child" ] && kill -0 "$child" 2>/dev/null && [ "$waited" -lt "$grace" ]; do
    sleep 1
    waited=$((waited + 1))
done
if [ -n "$child" ] && kill -0 "$child" 2>/dev/null; then
    kill -KILL "$child" 2>/dev/null
fi
exit 0
