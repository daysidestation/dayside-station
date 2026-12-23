#!/usr/bin/env bash
# Prewarm (cmd prewarm): a speaker someone has picked gets its link warmed and
# its first track cached, and never sounds. Drives the real handle_cmd /
# prewarm_slot / kick_reconnect / get_cached_path / cache_download with a fake
# busctl (BlueZ), fake HTTP (curl_api / curl_api_dump) and tests/fake_mpv.py on
# the slot's socket. Nothing reaches HA, BlueZ, a real mpv or the network.
set +e
source "$(dirname "$0")/helpers.sh"
HOME=$(setup_tmp); export HOME
TESTS_DIR="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$HOME/bin"; PATH="$HOME/bin:$PATH"; export PATH

# socat stand-in where it is not installed (as test_repeat.sh): fake_mpv is
# reached only to prove nothing reaches it.
if ! command -v socat >/dev/null 2>&1; then
    cat > "$HOME/bin/socat" <<'PY'
#!/usr/bin/env python3
import socket, sys
path = sys.argv[-1]
if path.startswith("UNIX-CONNECT:"):
    path = path[len("UNIX-CONNECT:"):]
data = sys.stdin.buffer.read()
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
try:
    s.connect(path)
except OSError:
    sys.exit(1)
s.sendall(data)
s.shutdown(socket.SHUT_WR)
s.settimeout(2.0)
out = b""
try:
    while True:
        chunk = s.recv(4096)
        if not chunk:
            break
        out += chunk
except socket.timeout:
    pass
sys.stdout.buffer.write(out)
PY
    chmod +x "$HOME/bin/socat"
fi

# Fake busctl: Connected reads $HOME/bt/<path-basename> ("true"/"false");
# Connect is logged to $BUSCTL_LOG and takes $CONNECT_SEC seconds. A binary,
# because kick_reconnect runs it under `timeout`.
BUSCTL_LOG="$HOME/busctl.log"; export BUSCTL_LOG
mkdir -p "$HOME/bt"
cat > "$HOME/bin/busctl" <<'SH'
#!/usr/bin/env bash
# args: --system get-property org.bluez <path> <iface> <prop> | --system call org.bluez <path> <iface> <method>
path="$4"; key="${path##*/}"
case "$2" in
    get-property)
        [[ "$6" == Connected ]] && { [[ "$(cat "$HOME/bt/$key" 2>/dev/null)" == true ]] && echo "b true" || echo "b false"; }
        [[ "$6" == Paired ]] && echo "b true"
        ;;
    call)
        echo "$6 $key" >> "$BUSCTL_LOG"
        sleep "${CONNECT_SEC:-0}"
        ;;
esac
exit 0
SH
chmod +x "$HOME/bin/busctl"

source "$TESTS_DIR/../playback-hub.sh"
set +e
shim_flock_if_absent

BASE_DIR="$HOME/hub"; mkdir -p "$BASE_DIR"
CACHE_DIR="$BASE_DIR/cache"
CONFIG_FILE="$HOME/config.json"
TELEMETRY_DIR="$HOME/tel"; TELEMETRY_SPOOL="$TELEMETRY_DIR/spool.jsonl"
API_BASE="http://ds.test"; API_FALLBACK_BASE=""

cat > "$CONFIG_FILE" <<'EOF'
{"queue_base":"http://ds.test/api/v1/queue/plex/",
 "devices":[
  {"slot":5,"color":"test-a","mac":"mac-test-5","name":"speaker-test","class":"public"},
  {"slot":6,"color":"test-p","mac":"mac-test-6","name":"profile-test","class":"private",
   "wind_down":{"fallback_queue":"1"}},
  {"slot":7,"color":"test-b","mac":"mac-test-7","name":"speaker-private","class":"private"}
 ]}
EOF

# BlueZ object per MAC: the basename is what the fake busctl keys on.
device_path_for_mac() { echo "/org/bluez/hci0/dev_${1}"; }
link_up()   { echo true  > "$HOME/bt/dev_$1"; }
link_down() { echo false > "$HOME/bt/dev_$1"; }

# Fake HTTP. A queue URL answers a two-track queue whose startIndex is 1 for a
# `start=` URL; a media URL is logged and written as a valid audio body.
HTTP_LOG="$HOME/http.log"
curl_api() {
    echo "queue $1" >> "$HTTP_LOG"
    local si=0; [[ "$1" == *start=* ]] && si=1
    case "$1" in
        *queue/plex/900*) echo '{"items":[{"contentId":"plex:900","mediaUrl":"/media/900.mp3","title":"Solo"}]}' ;;
        *) printf '{"startIndex":%s,"items":[{"contentId":"plex:101","mediaUrl":"/media/101.mp3","title":"One"},{"contentId":"plex:102","mediaUrl":"/media/102.mp3","title":"Two"}]}\n' "$si" ;;
    esac
}
curl_api_dump() { # url body hdrs
    echo "media $1" >> "$HTTP_LOG"
    head -c 4096 /dev/zero > "$2"; : > "$3"
}
media_fetches() { cat "$HTTP_LOG" 2>/dev/null | grep -c '^media '; }
connects() { cat "$BUSCTL_LOG" 2>/dev/null | grep -c '^Connect '; }

reset_slot() { # slot
    rm -rf "$(slot_dir "$1")" "$CACHE_DIR"; mkdir -p "$(slot_dir "$1")"
    rm -f "$HTTP_LOG" "$BUSCTL_LOG"
}
wait_for() { # cond [tenths]
    local i; for i in $(seq 1 "${2:-50}"); do eval "$1" && return 0; sleep 0.1; done; return 1
}
# Under the daemon's own `set -euo pipefail` (the script runs `cmd` with it).
answer() { ( set -euo pipefail; handle_cmd prewarm "$@" ) 2>/dev/null | tail -n1; }

# --- 1. a public speaker with no link: one Connect, first track cached -------
reset_slot 5; link_down mac-test-5
out=$(answer test-a)
assert_eq '["test-a"]' "$(jq -c '.applied' <<< "$out")" "down: applied"
assert_eq "connecting" "$(jq -r '.link' <<< "$out")" "down: link connecting"
assert_eq "false" "$(jq -r '.caching' <<< "$out")" "down, no queue known: nothing to cache"
assert_eq "false" "$(jq -r '.deduped' <<< "$out")" "down: not deduped"
wait_for '[[ "$(connects)" == 1 ]]'
assert_eq "1" "$(connects)" "down: exactly one Connect"
assert_eq "0" "$(media_fetches)" "down, no queue: no fetch"

# --- 2. content_id given: that queue's start track is cached in the background
reset_slot 5; link_down mac-test-5
out=$(answer test-a plex:900)
assert_eq "true" "$(jq -r '.caching' <<< "$out")" "content_id: caching"
wait_for '[[ -f "$CACHE_DIR/900.mp3" ]]'
assert_true '[[ -f "$CACHE_DIR/900.mp3" ]]' "content_id: its track is cached"
assert_eq "1" "$(media_fetches)" "content_id: one media fetch"
wait_for '[[ "$(connects)" == 1 ]]'
assert_eq "1" "$(connects)" "content_id, down: one Connect"
assert_false '[[ -f "$(slot_dir 5)/playlist.m3u" || -f "$(slot_dir 5)/.armed.json" ]]' \
    "prewarm writes no playlist and arms nothing"

# --- 3. a container: only its start item, never the rest ---------------------
reset_slot 5; link_up mac-test-5
out=$(answer test-a plex:555)
assert_eq "connected" "$(jq -r '.link' <<< "$out")" "up: link connected"
wait_for '[[ -f "$CACHE_DIR/101.mp3" ]]'
sleep 0.3
assert_true '[[ -f "$CACHE_DIR/101.mp3" && ! -f "$CACHE_DIR/102.mp3" ]]' "container: track 1 only"
assert_eq "0" "$(connects)" "up: no Connect, only the cache fetch"

# --- 4. a second call within 10 s is a no-op ----------------------------------
reset_slot 5; link_down mac-test-5
answer test-a plex:900 >/dev/null
wait_for '[[ -f "$CACHE_DIR/900.mp3" ]]'; wait_for '[[ "$(connects)" == 1 ]]'
out=$(answer test-a plex:900)
assert_eq "true" "$(jq -r '.deduped' <<< "$out")" "second call: deduped"
assert_eq "false" "$(jq -r '.caching' <<< "$out")" "second call: no caching"
assert_eq '["test-a"]' "$(jq -c '.applied' <<< "$out")" "second call: still applied"
sleep 0.3
assert_eq "1" "$(connects)" "second call: no second Connect"
assert_eq "1" "$(media_fetches)" "second call: no second fetch"
# ...and past the window it warms again.
echo $(( $(date +%s) - 11 )) > "$(slot_dir 5)/.prewarm_at"
out=$(answer test-a)
assert_eq "false" "$(jq -r '.deduped' <<< "$out")" "after 10 s: not deduped"
wait_for '[[ "$(connects)" == 2 ]]'
assert_eq "2" "$(connects)" "after 10 s: a new Connect"

# --- 5. single flight: a Connect already in flight is not doubled ------------
reset_slot 5; link_down mac-test-5
( exec 8>"$(slot_dir 5)/.reconnect.lock"; flock 8; sleep 2 ) &
holder=$!
sleep 0.3
answer test-a >/dev/null
sleep 0.5
assert_eq "0" "$(connects)" "a kick in flight: no second Connect"
wait "$holder" 2>/dev/null
# A cast's own reconnect ladder running for the slot: left to it.
reset_slot 5; link_down mac-test-5
sleep 30 & ladder=$!
echo "$ladder" > "$(slot_dir 5)/.cast_reconnect.pid"
out=$(answer test-a)
sleep 0.3
assert_eq "connecting" "$(jq -r '.link' <<< "$out")" "ladder running: connecting"
assert_eq "0" "$(connects)" "ladder running: no Connect from prewarm"
kill "$ladder" 2>/dev/null; wait "$ladder" 2>/dev/null

# --- 6. armed for a cast: only the cache (the armed queue's start), no Connect
reset_slot 5; link_down mac-test-5
echo '{"queue":"555","start":"plex:102","cast_id":"c1"}' > "$(slot_dir 5)/.armed.json"
out=$(answer test-a)
assert_eq "true" "$(jq -r '.caching' <<< "$out")" "armed: caches the armed queue"
wait_for '[[ -f "$CACHE_DIR/102.mp3" ]]'
assert_true '[[ -f "$CACHE_DIR/102.mp3" && ! -f "$CACHE_DIR/101.mp3" ]]' "armed: its start track"
sleep 0.3
assert_eq "0" "$(connects)" "armed: the cast owns the link, no Connect"

# --- 7. playing: only caches, never a word to mpv ----------------------------
reset_slot 5; link_up mac-test-5
sock="$(slot_dir 5)/mpv-socket"; FAKE_LOG="$HOME/fake_mpv.log"; rm -f "$FAKE_LOG"
python3 "$TESTS_DIR/fake_mpv.py" "$sock" --log "$FAKE_LOG" & FMPID=$!
wait_for '[[ -S "$sock" ]]'
echo '{"queue":"555","cast_id":"c2"}' > "$(slot_dir 5)/.armed.json"
answer test-a plex:900 >/dev/null
wait_for '[[ -f "$CACHE_DIR/900.mp3" ]]'
sleep 0.3
assert_eq "" "$(cat "$FAKE_LOG" 2>/dev/null)" "playing: nothing sent to mpv (no loadlist/loadfile/pause)"
assert_eq "0" "$(connects)" "playing: no Connect"
kill "$FMPID" 2>/dev/null; wait "$FMPID" 2>/dev/null

# --- 8. a private slot with no link: not paged (its connect plays its own queue)
reset_slot 7; link_down mac-test-7
out=$(answer test-b plex:900)
assert_eq '["test-b"]' "$(jq -c '.applied' <<< "$out")" "private: applied"
assert_eq "down" "$(jq -r '.link' <<< "$out")" "private: link down, left alone"
wait_for '[[ -f "$CACHE_DIR/900.mp3" ]]'
sleep 0.3
assert_eq "0" "$(connects)" "private: no Connect"
# A speaker handed back to a phone (disconnect) is not grabbed back either.
reset_slot 5; link_down mac-test-5; : > "$(slot_dir 5)/.released"
out=$(answer test-a)
sleep 0.3
assert_eq "down" "$(jq -r '.link' <<< "$out")" "released: link down"
assert_eq "0" "$(connects)" "released: no Connect"

# --- 9. a wind-down profile slot refuses -------------------------------------
reset_slot 6; link_down mac-test-6
out=$(answer test-p)
assert_eq '[]' "$(jq -c '.applied' <<< "$out")" "profile: not applied"
assert_eq "not_supported" "$(jq -r '.skipped[0].reason' <<< "$out")" "profile: not_supported"
sleep 0.3
assert_eq "0" "$(connects)" "profile: no Connect"
assert_eq "0" "$(media_fetches)" "profile: no fetch"

# --- 11. a link hold (Fix / a re-pair owns the link): no Connect, still caches
reset_slot 5; link_down mac-test-5
echo "{\"misses\":0,\"hold_until\":$(( $(date +%s) + 60 ))}" > "$(slot_dir 5)/.link.json"
out=$(answer test-a 900)
assert_eq "held" "$(jq -r '.link' <<< "$out")" "hold: link held"
assert_eq "true" "$(jq -r '.caching' <<< "$out")" "hold: still caches"
wait_for '[[ -f "$CACHE_DIR/900.mp3" ]]'
sleep 0.3
assert_eq "0" "$(connects)" "hold: no Connect"
# A live Fix pairing note holds it too.
reset_slot 5; link_down mac-test-5
echo "{\"state\":\"pairing\",\"until\":$(( $(date +%s) + 60 ))}" > "$(slot_dir 5)/.fix.json"
out=$(answer test-a)
sleep 0.3
assert_eq "held" "$(jq -r '.link' <<< "$out")" "fix pairing: link held"
assert_eq "0" "$(connects)" "fix pairing: no Connect"
# An expired hold and a finished note do not.
reset_slot 5; link_down mac-test-5
echo "{\"hold_until\":$(( $(date +%s) - 5 ))}" > "$(slot_dir 5)/.link.json"
echo "{\"state\":\"pairing\",\"until\":$(( $(date +%s) - 5 ))}" > "$(slot_dir 5)/.fix.json"
out=$(answer test-a)
assert_eq "connecting" "$(jq -r '.link' <<< "$out")" "expired hold: connecting"
wait_for '[[ "$(connects)" == 1 ]]'
assert_eq "1" "$(connects)" "expired hold: one Connect"

# --- 12. --link false (intent time): cache only, never a Connect ---------------
reset_slot 5; link_down mac-test-5
out=$(answer test-a 900 --link false)
assert_eq '["test-a"]' "$(jq -c '.applied' <<< "$out")" "link false: applied"
assert_eq "down" "$(jq -r '.link' <<< "$out")" "link false: reports down, does nothing"
assert_eq "true" "$(jq -r '.caching' <<< "$out")" "link false: caches"
wait_for '[[ -f "$CACHE_DIR/900.mp3" ]]'
sleep 0.5
assert_eq "0" "$(connects)" "link false: no Connect"
# ...a cast's link-true prewarm right after is not deduped by it: one Connect.
out=$(answer test-a 900)
assert_eq "false" "$(jq -r '.deduped' <<< "$out")" "link true after link false: not deduped"
wait_for '[[ "$(connects)" == 1 ]]'
assert_eq "1" "$(connects)" "link true: one Connect"
reset_slot 5; link_up mac-test-5
out=$(answer test-a --link false)
assert_eq "connected" "$(jq -r '.link' <<< "$out")" "link false: reports connected"

# --- 13. dedupe is per content: another item within 10 s is cached ------------
reset_slot 5; link_up mac-test-5
answer test-a 900 >/dev/null
wait_for '[[ -f "$CACHE_DIR/900.mp3" ]]'
out=$(answer test-a 555)
assert_eq "false" "$(jq -r '.deduped' <<< "$out")" "other content: not deduped"
wait_for '[[ -f "$CACHE_DIR/101.mp3" ]]'
assert_true '[[ -f "$CACHE_DIR/101.mp3" ]]' "other content: its track cached"
out=$(answer test-a 555)
assert_eq "true" "$(jq -r '.deduped' <<< "$out")" "same content again: deduped"

# --- 14. no BlueZ object: reported down, nothing kicked -----------------------
reset_slot 5; link_down mac-test-5
device_path_for_mac() { [[ "$1" == mac-test-5 ]] && return 1; echo "/org/bluez/hci0/dev_${1}"; }
out=$(answer test-a)
sleep 0.3
assert_eq "down" "$(jq -r '.link' <<< "$out")" "no BlueZ object: down"
assert_eq "0" "$(connects)" "no BlueZ object: no Connect"
device_path_for_mac() { echo "/org/bluez/hci0/dev_${1}"; }

# --- 10. unknown target / answer stays prompt --------------------------------
out=$(answer test-zz)
assert_eq "unknown_target" "$(jq -r '.skipped[0].reason' <<< "$out")" "unknown target"
reset_slot 5; link_down mac-test-5
CONNECT_SEC=3; export CONNECT_SEC
t0=$(date +%s%N)
out=$(answer test-a plex:900)
ms=$(( ($(date +%s%N) - t0) / 1000000 ))
assert_true "(( ms < 1500 ))" "the answer does not wait on Connect (${ms} ms)"
CONNECT_SEC=0
sleep 3.2

finish; rc=$?
teardown_tmp
exit $rc
