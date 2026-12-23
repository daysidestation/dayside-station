#!/usr/bin/env bash
# Repeat modes per slot (off | all | one): set_repeat maps a mode to mpv's loop
# properties over the slot's IPC socket, persists it in the slot dir (.repeat)
# so a restart keeps it, and a cast resets it (no repeat -> all). Profile slots
# refuse. Also: a cast's start item and start_seconds after load.
# Drives the real set_repeat / handle_cmd / mpv_ipc against tests/fake_mpv.py.
# Nothing reaches HA, BlueZ, a real mpv or the network.
set +e
source "$(dirname "$0")/helpers.sh"
HOME=$(setup_tmp); export HOME
TESTS_DIR="$(cd "$(dirname "$0")" && pwd)"

# The IPC helpers shell out to socat. Where it is not installed (a dev box),
# stand in with a few lines of python that do what `socat - UNIX` does here:
# send stdin, half-close, print the answer.
if ! command -v socat >/dev/null 2>&1; then
    mkdir -p "$HOME/bin"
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
    PATH="$HOME/bin:$PATH"; export PATH
fi

source "$TESTS_DIR/../playback-hub.sh"
set +e
shim_flock_if_absent

BASE_DIR="$HOME/hub"; mkdir -p "$BASE_DIR"
CONFIG_FILE="$HOME/config.json"
TELEMETRY_DIR="$HOME/tel"; TELEMETRY_SPOOL="$TELEMETRY_DIR/spool.jsonl"

cat > "$CONFIG_FILE" <<'EOF'
{"queue_base":"http://ds.test/api/v1/queue/plex/",
 "devices":[
  {"slot":5,"color":"test-a","mac":"mac-test-5","name":"speaker-test","class":"private"},
  {"slot":6,"color":"test-p","mac":"mac-test-6","name":"profile-test","class":"private",
   "wind_down":{"fallback_queue":"1"}},
  {"slot":7,"color":"test-b","mac":"mac-test-7","name":"speaker-idle","class":"private"}
 ]}
EOF

SLOT=5
dir="$(slot_dir "$SLOT")"; mkdir -p "$dir"
sock="$dir/mpv-socket"
FAKE_LOG="$HOME/fake_mpv.log"
FMPID=""
start_fake() { # [fake_mpv args...]
    rm -f "$FAKE_LOG"
    python3 "$TESTS_DIR/fake_mpv.py" "$sock" --log "$FAKE_LOG" "$@" &
    FMPID=$!
    for _ in $(seq 1 50); do [[ -S "$sock" ]] && break; sleep 0.1; done
}
stop_fake() { [[ -n "$FMPID" ]] && { kill "$FMPID" 2>/dev/null; wait "$FMPID" 2>/dev/null; }; FMPID=""; }
trap 'stop_fake' EXIT

prop() { mpv_get_prop "$sock" "$1"; }
last_evt() { grep "\"evt\":\"$2\"" "$(slot_dir "$1")/events.jsonl" 2>/dev/null | tail -1; }

# --- default: a slot that never set repeat is `all` (today's behaviour) -------
assert_eq "all" "$(repeat_mode "$SLOT")" "default mode is all"
assert_eq "--loop-playlist=inf" "$(repeat_launch_flags all | tr '\n' ' ' | sed 's/ $//')" \
    "all launches mpv exactly as before (--loop-playlist=inf only)"
assert_eq "--loop-playlist=no --loop-file=inf" "$(repeat_launch_flags one | tr '\n' ' ' | sed 's/ $//')" \
    "one launches with loop-file inf, playlist not looped"
assert_eq "--loop-playlist=no --keep-open=yes" "$(repeat_launch_flags off | tr '\n' ' ' | sed 's/ $//')" \
    "off launches with no loop and keep-open (pause at the end, do not exit)"
assert_true "declare -f start_playback | grep -q repeat_launch_flags" \
    "start_playback builds its loop flags from the persisted mode"

# --- live mapping over IPC, one mode at a time ----------------------------------
start_fake --playlist /c/100.mp3,/c/200.mp3 --pos 0
assert_true "[[ -S '$sock' ]]" "fake mpv socket came up"

out=$(set_repeat "$SLOT" one "$SLOT"); rc=$?
assert_eq "0" "$rc" "set_repeat one applied"
assert_eq "one" "$(cat "$dir/.repeat")" "one persisted in .repeat"
assert_eq "inf" "$(prop loop-file)" "one -> loop-file=inf"
assert_eq "no" "$(prop loop-playlist)" "one -> loop-playlist=no"
assert_eq "no" "$(prop keep-open)" "one -> keep-open=no"
assert_true "grep -q '\"set_property\",\"loop-file\",\"inf\"' '$FAKE_LOG'" "loop-file sent as set_property"
assert_true "last_evt $SLOT repeat.set | grep -q '\"mode\":\"one\"'" "repeat.set event carries mode"
assert_eq "one" "$(repeat_mode "$SLOT")" "repeat_mode reads .repeat back"

set_repeat "$SLOT" off "$SLOT" >/dev/null; rc=$?
assert_eq "0" "$rc" "set_repeat off applied"
assert_eq "no" "$(prop loop-file)" "off -> loop-file=no"
assert_eq "no" "$(prop loop-playlist)" "off -> loop-playlist=no"
assert_eq "yes" "$(prop keep-open)" "off -> keep-open=yes (ends paused, mpv stays up)"
assert_eq "off" "$(cat "$dir/.repeat")" "off persisted"

set_repeat "$SLOT" all "$SLOT" >/dev/null; rc=$?
assert_eq "0" "$rc" "set_repeat all applied"
assert_eq "no" "$(prop loop-file)" "all -> loop-file=no"
assert_eq "inf" "$(prop loop-playlist)" "all -> loop-playlist=inf"
assert_eq "no" "$(prop keep-open)" "all -> keep-open=no"
assert_eq "all" "$(cat "$dir/.repeat")" "all persisted"

# --- a bad mode is refused and changes nothing ------------------------------
set_repeat "$SLOT" one "$SLOT" >/dev/null
out=$(set_repeat "$SLOT" forever "$SLOT"); rc=$?
assert_eq "1" "$rc" "bad mode refused"
assert_eq "bad_request" "$out" "bad mode reason"
assert_eq "one" "$(cat "$dir/.repeat")" "bad mode leaves .repeat alone"
assert_eq "inf" "$(prop loop-file)" "bad mode leaves mpv alone"

# --- a garbage .repeat reads as all ----------------------------------------
echo "sideways" > "$(slot_dir 7)/.repeat" 2>/dev/null || { mkdir -p "$(slot_dir 7)"; echo "sideways" > "$(slot_dir 7)/.repeat"; }
assert_eq "all" "$(repeat_mode 7)" "garbage .repeat reads as all"
rm -f "$(slot_dir 7)/.repeat"

# --- no player: persisted only, applied at the next mpv start ----------------
out=$(set_repeat 7 one 7); rc=$?
assert_eq "0" "$rc" "set_repeat with no mpv still succeeds (persisted)"
assert_eq "one" "$(cat "$(slot_dir 7)/.repeat")" "persisted with no mpv"
assert_eq "one" "$(repeat_mode 7)" "read back for the next mpv start"

# --- profile slot refuses -----------------------------------------------------
out=$(set_repeat 6 one 6); rc=$?
assert_eq "1" "$rc" "profile slot refuses repeat"
assert_eq "not_supported" "$out" "profile slot reason"
assert_false "[[ -f '$(slot_dir 6)/.repeat' ]]" "profile slot writes no .repeat"

# --- `cmd repeat` -------------------------------------------------------------
res=$(handle_cmd repeat test-a off 2>/dev/null | tail -1)
assert_eq '["test-a"]' "$(jq -c '.applied' <<< "$res")" "cmd repeat applied"
assert_eq "off" "$(cat "$dir/.repeat")" "cmd repeat persisted"
assert_eq "yes" "$(prop keep-open)" "cmd repeat reached mpv"
res=$(handle_cmd repeat test-p one 2>/dev/null | tail -1)
assert_eq "not_supported" "$(jq -r '.skipped[0].reason' <<< "$res")" "cmd repeat on a profile slot -> not_supported"
res=$(handle_cmd repeat test-a sideways 2>/dev/null | tail -1)
assert_eq "bad_request" "$(jq -r '.skipped[0].reason' <<< "$res")" "cmd repeat bad mode -> bad_request"
assert_eq "off" "$(cat "$dir/.repeat")" "bad cmd repeat leaves the mode"

# --- a cast resets repeat: none -> all; carried -> that mode -------------------
set_repeat "$SLOT" one "$SLOT" >/dev/null
res=$(handle_cmd play test-a 461309 2>/dev/null | tail -1)
assert_eq '["test-a"]' "$(jq -c '.applied' <<< "$res")" "play applied"
assert_eq "all" "$(cat "$dir/.repeat")" "a cast with no repeat after one ends at all"
assert_eq "no" "$(prop loop-file)" "the reset reached the live mpv (loop-file)"
assert_eq "inf" "$(prop loop-playlist)" "the reset reached the live mpv (loop-playlist)"

handle_cmd play test-a 461309 --repeat one >/dev/null 2>&1
assert_eq "one" "$(cat "$dir/.repeat")" "a cast carrying repeat one sets one"
assert_eq "inf" "$(prop loop-file)" "cast repeat one reached mpv"

handle_cmd play test-a 461309 --repeat sideways >/dev/null 2>&1
assert_eq "all" "$(cat "$dir/.repeat")" "an invalid cast repeat is ignored (slot resets to all)"
assert_true "last_evt $SLOT repeat.ignored | grep -q sideways" "invalid cast repeat is logged"

# A cast to a slot that is not playing persists for the coming mpv start.
set_repeat 7 one 7 >/dev/null
handle_cmd play test-b 461309 >/dev/null 2>&1
assert_eq "all" "$(cat "$(slot_dir 7)/.repeat")" "cast resets an idle slot too"

# --- start_seconds rides on the arm; invalid is ignored ------------------------
handle_cmd play test-a 461309 --start plex:200 --start-seconds 42.5 >/dev/null 2>&1
assert_eq "42.5" "$(armed_field "$SLOT" start_seconds)" "start_seconds armed"
handle_cmd play test-a 461309 --start-seconds -3 >/dev/null 2>&1
assert_eq "" "$(armed_field "$SLOT" start_seconds)" "negative start_seconds ignored"
handle_cmd play test-a 461309 --start-seconds soon >/dev/null 2>&1
assert_eq "" "$(armed_field "$SLOT" start_seconds)" "non-number start_seconds ignored"

# --- the cast's start item: found -> its index; missing -> track 1 + event ----
cat > "$dir/playlist.m3u" <<'EOF'
#EXTM3U
#EXTINF:-1,A
/c/100.mp3
#EXTINF:-1,B
/c/200.mp3
#EXTINF:-1,C
/c/300.mp3
EOF
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:300"
assert_eq "2" "$(cast_start_index "$SLOT" "$SLOT")" "start found -> its index"
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:999"
assert_eq "0" "$(cast_start_index "$SLOT" "$SLOT")" "start not in the playlist -> track 1"
assert_true "last_evt $SLOT cast.start_not_found | grep -q 'plex:999'" "cast.start_not_found logged"
arm_slot "$SLOT" "461309" "" "" "api"
assert_eq "" "$(cast_start_index "$SLOT" "$SLOT")" "no start -> nothing to say"

# --- start_seconds: seek once the start item is playing, then forget it ---------
stop_fake
start_fake --playlist /c/100.mp3,/c/200.mp3,/c/300.mp3 --pos 1 --time-pos 0
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:200" false 42.5
cast_seek_start_seconds "$SLOT" "$SLOT" 3
assert_true "grep -q '\"seek\",42.5,\"absolute\"' '$FAKE_LOG'" "seeks to start_seconds on the start item"
assert_eq "" "$(armed_field "$SLOT" start_seconds)" "start_seconds is one-shot (cleared after the seek)"
assert_true "last_evt $SLOT cast.start_seek | grep -q '\"result\":\"ok\"'" "cast.start_seek ok logged"

# Start item not playing within the wait: no seek into another track.
rm -f "$FAKE_LOG"; stop_fake
start_fake --playlist /c/100.mp3,/c/200.mp3 --pos 0 --time-pos 0
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:200" false 30
cast_seek_start_seconds "$SLOT" "$SLOT" 1
assert_false "grep -q '\"seek\"' '$FAKE_LOG'" "no seek while another track plays"
assert_true "last_evt $SLOT cast.start_seek | grep -q '\"result\":\"timeout\"'" "timeout logged"

# No start named: start_seconds applies to the first track.
rm -f "$FAKE_LOG"; stop_fake
start_fake --playlist /c/100.mp3,/c/200.mp3,/c/300.mp3 --pos 0 --time-pos 0
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "" false 7
cast_seek_start_seconds "$SLOT" "$SLOT" 3
assert_true "grep -q '\"seek\",7,\"absolute\"' '$FAKE_LOG'" "no start -> seek on track 1"

# Nothing armed: a no-op.
rm -f "$FAKE_LOG"
disarm_slot "$SLOT"
cast_seek_start_seconds "$SLOT" "$SLOT" 1
assert_false "grep -q '\"seek\"' '$FAKE_LOG' 2>/dev/null" "no arm -> no seek"

stop_fake
teardown_tmp; finish
