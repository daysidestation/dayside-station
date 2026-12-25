#!/usr/bin/env bash
# A cast starts after ONE track: the start track (else track 1) is the only
# download before mpv starts; the rest download behind it in play order (the
# tracks after the start first, then the ones before it), and the reconcile
# puts the full list back in queue order around the playing track.
# Drives the real start_playback / fetch_and_cache / rebuild_playlist_from_queue
# / spawn_bg_downloader / loadlist_replace_preserving_pos against a fake `mpv`
# on PATH that runs tests/fake_mpv.py. Nothing reaches HA, BlueZ, a real mpv,
# a speaker or the network.
set +e
source "$(dirname "$0")/helpers.sh"
HOME=$(setup_tmp); export HOME
TESTS_DIR="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$HOME/bin"
PATH="$HOME/bin:$PATH"; export PATH

# socat stand-in where it is not installed (same shim as test_repeat.sh).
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

# Every get_cached_path call and every mpv launch, in order.
CALLS="$HOME/calls.log"; export CALLS
FAKE_LOG="$HOME/fake_mpv.log"; export FAKE_LOG
FAKE_MPV="$TESTS_DIR/fake_mpv.py"; export FAKE_MPV

# Fake mpv: records its launch, then serves the playlist it was given.
cat > "$HOME/bin/mpv" <<'SH'
#!/usr/bin/env bash
sock=""; pl=""; start=0
for a in "$@"; do
    case "$a" in
        --input-ipc-server=*) sock="${a#*=}" ;;
        --playlist=*) pl="${a#*=}" ;;
        --playlist-start=*) start="${a#*=}" ;;
    esac
done
echo "mpv_start $*" >> "$CALLS"
entries=$(grep -vE '^[[:space:]]*(#|$)' "$pl" | paste -sd, -)
exec python3 "$FAKE_MPV" "$sock" --playlist "$entries" --pos "$start" --log "$FAKE_LOG" --time-pos 0
SH
chmod +x "$HOME/bin/mpv"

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
   "wind_down":{"fallback_queue":"1"}}
 ]}
EOF

# --- stubs: no network, no BlueZ, no audio --------------------------------
make_queue() { # n [startIndex] -> queue JSON, ids 1..n
    local n="$1" si="${2:-}" i items=""
    for ((i=1; i<=n; i++)); do
        items+="{\"contentId\":\"plex:$i\",\"mediaUrl\":\"/m/$i\",\"title\":\"Track $i\"},"
    done
    if [[ -n "$si" ]]; then echo "{\"items\":[${items%,}],\"startIndex\":$si}"
    else echo "{\"items\":[${items%,}]}"; fi
}
QUEUE_JSON=$(make_queue 12 3)
curl_api() {
    case "$1" in
        *bumper*) echo '{"items":[{"contentId":"plex:900","mediaUrl":"/m/900","title":"Lead-in"}]}' ;;
        *) echo "$QUEUE_JSON" ;;
    esac
}
FAIL_IDS=" "      # ids whose download fails, e.g. " 7 "
NOHOLD=" "       # ids never held by $HOME/hold, e.g. " 4 "
get_cached_path() { # plex_id url name
    echo "gcp $1" >> "$CALLS"
    # Hold the background downloads (never the prime) while $HOME/hold exists,
    # so a test can put mpv at the end of its track before the rest arrive.
    # Ids in $NOHOLD are never held (the track a drift reconcile primes).
    if grep -q '^mpv_start' "$CALLS" 2>/dev/null && [[ "$NOHOLD" != *" $1 "* ]]; then
        local _w; for _w in $(seq 1 100); do [[ -f "$HOME/hold" ]] || break; sleep 0.1; done
    fi
    [[ "$FAIL_IDS" == *" $1 "* ]] && return 1
    echo "$HOME/cache/$1.mp3"
}
resolve_audio_device() { echo "fake-sink"; }
media_control_connected() { return 1; }
start_avrcp_dispatcher() { return 0; }
profile_phase() { echo primary; }

SLOT=5
dir="$(slot_dir "$SLOT")"; mkdir -p "$dir"
sock="$dir/mpv-socket"
TAG="$SLOT"      # a slot number maps the events to slots/5/events.jsonl

ids_of() { grep -vE '^[[:space:]]*(#|$)' "$1" | sed 's|.*/||; s|\.mp3$||' | tr '\n' ' ' | sed 's/ $//'; }
rem_ids() { cut -f1 "$dir/.bg_remaining" 2>/dev/null | tr '\n' ' ' | sed 's/ $//'; }
before_mpv() { awk '/^mpv_start/{exit} {print}' "$CALLS" | tr '\n' ',' | sed 's/,$//'; }
evts() { local n; n=$(grep -c "\"evt\":\"$1\"" "$dir/events.jsonl" 2>/dev/null); echo "${n:-0}"; }
pause_now() { echo '{"command":["get_property","pause"]}' | socat - "$sock" 2>/dev/null | jq -r '.data'; }
wait_evt() { # evt [secs] -> 0 once the event is in events.jsonl
    local _i; for _i in $(seq 1 $(( ${2:-15} * 10 ))); do
        [[ "$(evts "$1")" -gt 0 ]] && return 0; sleep 0.1; done; return 1; }
stop_mpv() {
    local p; p=$(cat "$dir/mpv.pid" 2>/dev/null)
    [[ -n "$p" ]] && { kill "$p" 2>/dev/null; sleep 0.3; }
    rm -f "$dir/mpv.pid" "$sock"
}
reset_slot() {
    stop_mpv
    local p; p=$(cat "$dir/downloader.pid" 2>/dev/null); [[ -n "$p" ]] && kill "$p" 2>/dev/null
    rm -rf "$dir"; mkdir -p "$dir"
    rm -f "$CALLS" "$FAKE_LOG" "$HOME/hold"
    FAIL_IDS=" "; NOHOLD=" "
}
trap 'stop_mpv' EXIT

# =====================================================================
# Step 1 (brief): 12-id queue, start = id 4 -> one prime call, for 4; the
# background list is 5, 6, ... 12, then 1-3.
# =====================================================================
reset_slot
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:4"
fetch_and_cache "$SLOT" "$TAG" "$(armed_queue_url "$SLOT")" false >/dev/null 2>&1; rc=$?
assert_eq "0" "$rc" "step1: fetch_and_cache succeeds"
assert_eq "gcp 4" "$(tr '\n' ',' < "$CALLS" | sed 's/,$//')" "step1: exactly one download before mpv, for the start track"
assert_eq "4" "$(ids_of "$dir/playlist.m3u")" "step1: the first playlist is the start track alone"
assert_eq "5 6 7 8 9 10 11 12 1 2 3" "$(rem_ids)" "step1: the rest download in play order after the start, then the ones before it"
assert_eq "1" "$LAZY_PRIME_COUNT" "step1: LAZY_PRIME_COUNT is 1"

# The start is found by its id even when the backend gave no startIndex.
reset_slot
QUEUE_JSON=$(make_queue 12)
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:4"
fetch_and_cache "$SLOT" "$TAG" "$(armed_queue_url "$SLOT")" false >/dev/null 2>&1
assert_eq "4" "$(ids_of "$dir/playlist.m3u")" "step1b: no startIndex from the backend -> the hub finds the start id"
assert_eq "5 6 7 8 9 10 11 12 1 2 3" "$(rem_ids)" "step1b: background order follows the start"
assert_eq "1 2 3 4 5 6 7 8 9 10 11 12" "$(tr '\n' ' ' < "$dir/.playlist_order" | sed 's/ $//')" "step1b: queue order recorded for the restore"
QUEUE_JSON=$(make_queue 12 3)

# =====================================================================
# (a)+(b)+(c) cold path, repeat off, start = 4, start_seconds 30: mpv starts
# on the one track; it reaches its end (keep-open: paused at EOF) before the
# rest arrive; the reconcile then plays on, in queue order, from track 4.
# =====================================================================
reset_slot
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:4" false 30
echo off > "$dir/.repeat"
touch "$HOME/hold"
start_playback "$SLOT" "$TAG" "mac-test-5" "$(armed_queue_url "$SLOT")" false true true "" "$(cast_id_of "$SLOT")" >/dev/null 2>&1
assert_eq "gcp 4" "$(before_mpv)" "a: one download before mpv start, for the start track"
assert_true "grep -q -- '--playlist-start=0' '$CALLS'" "a: mpv starts at index 0 (the start track)"
assert_true "grep -q -- '--keep-open=yes' '$CALLS'" "a: off launches keep-open (ends paused, mpv stays up)"
assert_eq "4" "$(mpv_current_plexid "$sock")" "a: the start track is playing"
assert_eq "1" "$(mpv_playlist_count "$sock")" "a: mpv began with the one primed track"
assert_eq "0" "$(evts cast.start_not_found)" "c: no false cast.start_not_found"
assert_true "grep -q '\"evt\":\"cast.start_index\".*\"track\":\"0\"' '$dir/events.jsonl'" "c: cast.start_index found at 0"
# start_seconds: the one-shot seek lands on the start track.
wait_evt cast.start_seek 5
assert_true "grep -q '\"seek\",30,\"absolute\"' '$FAKE_LOG'" "c: start_seconds seek sent"
assert_true "grep '\"evt\":\"cast.start_seek\"' '$dir/events.jsonl' | grep -q '\"result\":\"ok\"'" "c: start_seconds seek ok on the start track"
# The single track ends before the downloads: paused at EOF.
mpv_ipc "$sock" '{"command":["set_property","eof-reached",true]}' >/dev/null
mpv_ipc "$sock" '{"command":["set_property","pause",true]}' >/dev/null
rm -f "$HOME/hold"
wait_evt reconcile.loadlist 20
assert_true "wait_evt reconcile.loadlist 1" "a: the reconcile ran after the downloads"
assert_eq "1" "$(evts reconcile.unpause)" "a: off + paused at EOF -> the reconcile unpauses"
assert_eq "false" "$(pause_now)" "a: playing on after the reconcile (not stalled)"
assert_eq "1" "$(grep -c '^mpv_start' "$CALLS")" "a: no respawn (one mpv start)"
assert_true "grep -qxF '[\"set_property\",\"start\",\"none\"]' '$FAKE_LOG'" "a: the resume place is for the first track only"
assert_true "grep -qxF '[\"set_property\",\"playlist-start\",\"auto\"]' '$FAKE_LOG'" "a: a later list begins at its own first track"
assert_eq "12" "$(mpv_playlist_count "$sock")" "b: mpv holds all 12 after the reconcile"
assert_eq "4" "$(mpv_current_plexid "$sock")" "b: the current track is still 4 (no restart, no jump)"
assert_eq "3" "$(mpv_get_prop "$sock" playlist-pos)" "b: current position is 4's queue index (prev = 3, next = 5)"
assert_eq "1 2 3 4 5 6 7 8 9 10 11 12" "$(ids_of "$dir/playlist.m3u")" "b: list order after the reconcile is the queue order"
# The list is changed around the ended track, which is then let go: never reopened.
mv=$(grep -n '\["playlist-move",0,4\]' "$FAKE_LOG" | tail -1 | cut -d: -f1)
up=$(grep -n '\["set_property","pause",false\]' "$FAKE_LOG" | tail -1 | cut -d: -f1)
assert_true "[[ -n '$mv' && -n '$up' ]] && (( mv < up ))" "b: the list goes in around 4, then unpause"
assert_false "grep -q '\"replace\"' '$FAKE_LOG'" "b: 4 is not opened again"
assert_false "[[ -f '$dir/.playlist_order' ]]" "b: order file consumed by the restore"

# =====================================================================
# (a) all / one: the same late reconcile never unpauses (unchanged).
# =====================================================================
for mode in all one; do
    reset_slot
    arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:4"
    echo "$mode" > "$dir/.repeat"
    touch "$HOME/hold"
    start_playback "$SLOT" "$TAG" "mac-test-5" "$(armed_queue_url "$SLOT")" false true true "" "$(cast_id_of "$SLOT")" >/dev/null 2>&1
    assert_eq "gcp 4" "$(before_mpv)" "a/$mode: one download before mpv start"
    mpv_ipc "$sock" '{"command":["set_property","eof-reached",true]}' >/dev/null
    mpv_ipc "$sock" '{"command":["set_property","pause",true]}' >/dev/null
    rm -f "$HOME/hold"
    wait_evt reconcile.loadlist 20
    assert_eq "0" "$(evts reconcile.unpause)" "a/$mode: the reconcile does not unpause"
    assert_eq "true" "$(pause_now)" "a/$mode: pause left as it was"
    assert_eq "4" "$(mpv_current_plexid "$sock")" "a/$mode: still on track 4"
    assert_eq "12" "$(mpv_playlist_count "$sock")" "a/$mode: full list reconciled"
    assert_eq "1" "$(grep -c '^mpv_start' "$CALLS")" "a/$mode: no respawn"
done

# =====================================================================
# (d) no start: track 1 primed, everything else after it in order.
# =====================================================================
reset_slot
arm_slot "$SLOT" "461309" "" "" "api"
QUEUE_JSON=$(make_queue 12)
start_playback "$SLOT" "$TAG" "mac-test-5" "$(armed_queue_url "$SLOT")" false true true "" "$(cast_id_of "$SLOT")" >/dev/null 2>&1
assert_eq "gcp 1" "$(before_mpv)" "d: no start -> one download before mpv, track 1"
assert_eq "1" "$(mpv_current_plexid "$sock")" "d: track 1 plays"
assert_eq "0" "$(evts cast.start_not_found)" "d: no start, no not-found"
wait_evt reconcile.loadlist 20
assert_eq "gcp 1,gcp 2,gcp 3,gcp 4,gcp 5,gcp 6,gcp 7,gcp 8,gcp 9,gcp 10,gcp 11,gcp 12" \
    "$(grep '^gcp' "$CALLS" | tr '\n' ',' | sed 's/,$//')" "d: downloads in queue order"
assert_eq "1 2 3 4 5 6 7 8 9 10 11 12" "$(ids_of "$dir/playlist.m3u")" "d: list in queue order"
assert_eq "0" "$(mpv_get_prop "$sock" playlist-pos)" "d: still on track 1"
QUEUE_JSON=$(make_queue 12 3)

# =====================================================================
# (e) a background download that fails: skipped as before, the rest play.
# =====================================================================
reset_slot
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:4"
FAIL_IDS=" 7 "
start_playback "$SLOT" "$TAG" "mac-test-5" "$(armed_queue_url "$SLOT")" false true true "" "$(cast_id_of "$SLOT")" >/dev/null 2>&1
wait_evt reconcile.loadlist 20
assert_eq "1" "$(evts bg.skip)" "e: the failed track is skipped (bg.skip)"
assert_eq "1 2 3 4 5 6 8 9 10 11 12" "$(ids_of "$dir/playlist.m3u")" "e: the rest in queue order"
assert_eq "4" "$(mpv_current_plexid "$sock")" "e: still on track 4"

# =====================================================================
# (c) the start track's own download fails: the next one plays, and the log
# says the start was not ready, not that it is missing from the queue.
# =====================================================================
reset_slot
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:4"
FAIL_IDS=" 4 "
fetch_and_cache "$SLOT" "$TAG" "$(armed_queue_url "$SLOT")" false >/dev/null 2>&1
assert_eq "gcp 4,gcp 5" "$(tr '\n' ',' < "$CALLS" | sed 's/,$//')" "c2: the start failed, the next track primes instead"
assert_eq "5" "$(ids_of "$dir/playlist.m3u")" "c2: playlist begins at the track after the start"
assert_eq "0" "$(cast_start_index "$SLOT" "$TAG" 2>/dev/null)" "c2: plays from the first primed track"
assert_eq "0" "$(evts cast.start_not_found)" "c2: no cast.start_not_found for a start that is in the queue"
assert_eq "1" "$(evts cast.start_not_ready)" "c2: cast.start_not_ready logged instead"
# A start that is in no queue at all is still reported as not found.
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:999"
assert_eq "0" "$(cast_start_index "$SLOT" "$TAG" 2>/dev/null)" "c2: unknown start -> track 1"
assert_eq "1" "$(evts cast.start_not_found)" "c2: unknown start -> cast.start_not_found"

# =====================================================================
# A lead-in bumper still leaves the start track primed (bumper + start).
# =====================================================================
reset_slot
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:4"
fetch_and_cache "$SLOT" "$TAG" "$(armed_queue_url "$SLOT")" false "http://ds.test/bumper/1" >/dev/null 2>&1
assert_eq "900 4" "$(ids_of "$dir/playlist.m3u")" "bumper: lead-in then the start track"
assert_eq "1" "$(cast_start_index "$SLOT" "$TAG" 2>/dev/null)" "bumper: start found at 1"
assert_eq "5 6 7 8 9 10 11 12 1 2 3" "$(rem_ids)" "bumper: rest follows the start"

# =====================================================================
# Profile (wind-down) slots still prime everything, as before.
# =====================================================================
d6="$(slot_dir 6)"; rm -rf "$d6"; mkdir -p "$d6"; rm -f "$CALLS"
rebuild_playlist_from_queue 6 profile-test "$(make_queue 12)" false >/dev/null 2>&1
assert_eq "12" "$(grep -c '^gcp' "$CALLS")" "profile: all 12 primed synchronously"
assert_eq "1 2 3 4 5 6 7 8 9 10 11 12" "$(ids_of "$d6/playlist.m3u")" "profile: full list in order"
assert_false "[[ -f '$d6/.bg_remaining' ]]" "profile: nothing left for the background"

# =====================================================================
# Fix round 1, I-1: the membership tick. A cast whose start is not track 1
# must not drift against itself (its own rotation), and a real drift keeps the
# playing track instead of restarting at track 1.
# =====================================================================
cold_cast_held() { # start a cold cast on 4 with every other download held
    reset_slot
    QUEUE_JSON=$(make_queue 12 3)
    arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:4"
    touch "$HOME/hold"
    start_playback "$SLOT" "$TAG" "mac-test-5" "$(armed_queue_url "$SLOT")" false true true "" "$(cast_id_of "$SLOT")" >/dev/null 2>&1
    rm -f "$FAKE_LOG"
}
loadlists() { local n; n=$(grep -c '"loadlist"' "$FAKE_LOG" 2>/dev/null); echo "${n:-0}"; }

# Unchanged queue: no drift, nothing reloaded, 4 keeps playing.
cold_cast_held
assert_eq "4" "$(mpv_current_plexid "$sock")" "I-1: cast playing 4 with the rest held"
membership_tick >/dev/null 2>&1
assert_eq "0" "$(evts playlist.drift)" "I-1: the cast's own rotation is not a drift"
assert_eq "0" "$(loadlists)" "I-1: no loadlist from the tick"
assert_eq "4" "$(mpv_current_plexid "$sock")" "I-1: still on 4 after the tick"
rm -f "$HOME/hold"; wait_evt reconcile.loadlist 20

# A real drift (track 13 added) while 4 plays: reconciles, 4 survives, and the
# order comes back to the queue order once the downloads finish.
cold_cast_held
mpv_ipc "$sock" '{"command":["seek",42,"absolute"]}' >/dev/null
rm -f "$FAKE_LOG"
QUEUE_JSON=$(make_queue 13 3)
NOHOLD=" 4 "
membership_tick >/dev/null 2>&1
assert_eq "1" "$(evts playlist.drift)" "I-1b: a changed queue is a drift"
assert_eq "4" "$(ids_of "$dir/playlist.m3u")" "I-1b: the drift rebuild primes the playing track"
assert_eq "4" "$(mpv_current_plexid "$sock")" "I-1b: 4 survives the drift reconcile"
assert_true "grep '\"evt\":\"reconcile.loadlist\"' '$dir/events.jsonl' | tail -1 | grep -q '\"cur_track_survived\":\"true\"'" "I-1b: cur_track_survived true"
assert_eq "42" "$(mpv_get_prop "$sock" time-pos)" "I-1b: 4 keeps its place (not restarted)"
assert_eq "5 6 7 8 9 10 11 12 13 1 2 3" "$(rem_ids)" "I-1b: the rest download after the playing track"
assert_eq "1" "$(grep -c '^mpv_start' "$CALLS")" "I-1b: no respawn"
rm -f "$HOME/hold"
for _ in $(seq 1 100); do [[ "$(mpv_playlist_count "$sock")" == 13 && "$(mpv_get_prop "$sock" playlist-pos)" == 3 ]] && break; sleep 0.2; done
assert_eq "1 2 3 4 5 6 7 8 9 10 11 12 13" "$(ids_of "$dir/playlist.m3u")" "I-1b: queue order restored"
assert_eq "13" "$(mpv_playlist_count "$sock")" "I-1b: mpv holds the new queue"
assert_eq "3" "$(mpv_get_prop "$sock" playlist-pos)" "I-1b: mpv reloaded in queue order, still on 4"
assert_eq "4" "$(mpv_current_plexid "$sock")" "I-1b: still 4"
rm -f "$FAKE_LOG"
membership_tick >/dev/null 2>&1
assert_eq "1" "$(evts playlist.drift)" "I-1b: the next tick sees no drift (baseline is the new queue)"

# A real drift that removed the playing track: nothing to keep, so it plays the
# new queue from its first track (the only case that restarts).
cold_cast_held
QUEUE_JSON='{"items":[{"contentId":"plex:20","mediaUrl":"/m/20","title":"T20"},{"contentId":"plex:21","mediaUrl":"/m/21","title":"T21"}]}'
NOHOLD=" 20 "
membership_tick >/dev/null 2>&1
assert_eq "1" "$(evts playlist.drift)" "I-1c: drift logged"
assert_eq "20" "$(mpv_current_plexid "$sock")" "I-1c: the playing track is gone -> first track of the new queue"
assert_true "grep '\"evt\":\"reconcile.loadlist\"' '$dir/events.jsonl' | tail -1 | grep -q '\"cur_track_survived\":\"false\"'" "I-1c: cur_track_survived false"
assert_false "[[ -f '$dir/.playlist_order' ]]" "I-1c: no order file when nothing was rotated"
rm -f "$HOME/hold"; wait_evt bg.complete 20

# =====================================================================
# Fix round 1, M-1: an .mp3 start id still gets its start_seconds seek.
# =====================================================================
reset_slot
QUEUE_JSON=$(make_queue 12 3)
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "4.mp3" false 25
start_playback "$SLOT" "$TAG" "mac-test-5" "$(armed_queue_url "$SLOT")" false true true "" "$(cast_id_of "$SLOT")" >/dev/null 2>&1
wait_evt cast.start_seek 5
assert_eq "4" "$(mpv_current_plexid "$sock")" "M-1: .mp3 start id plays 4"
assert_true "grep -q '\"seek\",25,\"absolute\"' '$FAKE_LOG'" "M-1: .mp3 start id gets its start_seconds seek"
assert_true "grep '\"evt\":\"cast.start_seek\"' '$dir/events.jsonl' | grep -q '\"result\":\"ok\"'" "M-1: start_seek ok"
wait_evt reconcile.loadlist 20

# =====================================================================
# Fix round 1, M-3: if the id lookup's jq fails, the backend's startIndex stands.
# =====================================================================
reset_slot
QUEUE_JSON=$(make_queue 12 3)
arm_slot "$SLOT" "461309" "" "" "api" false "" "" "plex:4"
jq() { [[ "$*" == *'as $ids'* ]] && return 5; command jq "$@"; }
fetch_and_cache "$SLOT" "$TAG" "$(armed_queue_url "$SLOT")" false >/dev/null 2>&1
unset -f jq
assert_eq "4" "$(ids_of "$dir/playlist.m3u")" "M-3: jq failure keeps the backend startIndex (4 primed)"
assert_eq "5 6 7 8 9 10 11 12 1 2 3" "$(rem_ids)" "M-3: rest in play order"

# =====================================================================
# Final fix wave, item 1: a drift reconcile reads the playing track BEFORE it
# stops the downloader or drops .playlist_order. An empty read while mpv is up
# (a socat timeout, a file switch) is retried once; still empty, the tick is
# skipped, so a working speaker is never restarted at track 1.
# =====================================================================
RECONCILE_CUR_RETRY_S=0
eval "real_mpv_current_plexid() $(declare -f mpv_current_plexid | tail -n +2)"
EMPTY_READS="$HOME/empty_reads"
mpv_current_plexid() { # the first $(cat $EMPTY_READS) reads come back empty
    local n; n=$(cat "$EMPTY_READS" 2>/dev/null || echo 0)
    if [[ "$n" =~ ^[0-9]+$ ]] && (( n > 0 )); then
        echo $(( n - 1 )) > "$EMPTY_READS"; return 0
    fi
    real_mpv_current_plexid "$@"
}

# Empty twice with a live mpv: nothing is touched.
cold_cast_held
mpv_ipc "$sock" '{"command":["seek",42,"absolute"]}' >/dev/null
dl_pid=$(cat "$dir/downloader.pid" 2>/dev/null)
order_before=$(cat "$dir/.playlist_order" 2>/dev/null)
rm -f "$FAKE_LOG"
QUEUE_JSON=$(make_queue 13 3)
NOHOLD=" 4 "
echo 2 > "$EMPTY_READS"
membership_tick >/dev/null 2>&1
assert_eq "1" "$(evts playlist.drift)" "W1a: the drift is seen"
assert_true "grep '\"evt\":\"reconcile.skip\"' '$dir/events.jsonl' | grep -q '\"reason\":\"no_current\"'" "W1a: reconcile.skip reason=no_current"
assert_eq "0" "$(loadlists)" "W1a: no loadlist"
assert_true "[[ -n '$dl_pid' ]] && kill -0 '$dl_pid' 2>/dev/null" "W1a: the downloader is not killed"
assert_eq "$dl_pid" "$(cat "$dir/downloader.pid" 2>/dev/null)" "W1a: downloader.pid untouched"
assert_eq "$order_before" "$(cat "$dir/.playlist_order" 2>/dev/null)" "W1a: .playlist_order untouched"
assert_eq "4" "$(ids_of "$dir/playlist.m3u")" "W1a: no rebuild"
assert_eq "0" "$(evts bg.superseded)" "W1a: no bg.superseded"
assert_eq "4" "$(mpv_current_plexid "$sock")" "W1a: 4 still playing"
assert_false "grep -q '\"seek\",0' '$FAKE_LOG' 2>/dev/null" "W1a: no restart"
assert_true "{ exec 9>'$dir/playback.lock'; flock -n 9; r=\$?; exec 9>&-; [[ \$r == 0 ]]; }" "W1a: the playback lock is released"
rm -f "$HOME/hold"; wait_evt bg.complete 20

# Empty once, then the id: reconciles around the playing track.
cold_cast_held
mpv_ipc "$sock" '{"command":["seek",42,"absolute"]}' >/dev/null
rm -f "$FAKE_LOG"
QUEUE_JSON=$(make_queue 13 3)
NOHOLD=" 4 "
echo 1 > "$EMPTY_READS"
membership_tick >/dev/null 2>&1
assert_eq "0" "$(grep '"evt":"reconcile.skip"' "$dir/events.jsonl" | grep -c '"reason":"no_current"')" "W1b: no skip when the retry answers"
assert_eq "4" "$(ids_of "$dir/playlist.m3u")" "W1b: the rebuild leads with the playing track"
assert_eq "4" "$(mpv_current_plexid "$sock")" "W1b: 4 survives"
assert_eq "42" "$(mpv_get_prop "$sock" time-pos)" "W1b: 4 keeps its place"
rm -f "$HOME/hold"; wait_evt bg.complete 20
for _ in $(seq 1 50); do [[ "$(mpv_playlist_count "$sock")" == 13 ]] && break; sleep 0.2; done

# mpv answers that nothing is loaded (playlist-pos -1): nothing playing, so the
# rebuild starts at track 1 as before.
cold_cast_held
mpv_ipc "$sock" '{"command":["set_property","playlist-pos",-1]}' >/dev/null
QUEUE_JSON=$(make_queue 13 3)
NOHOLD=" 1 "
echo 0 > "$EMPTY_READS"
membership_tick >/dev/null 2>&1
assert_eq "0" "$(grep '"evt":"reconcile.skip"' "$dir/events.jsonl" | grep -c '"reason":"no_current"')" "W1c: nothing loaded -> no skip"
assert_eq "1" "$(ids_of "$dir/playlist.m3u")" "W1c: nothing loaded -> rebuild from track 1"
rm -f "$HOME/hold"; wait_evt bg.complete 20

# No socket: today's behavior (rebuild from track 1).
cold_cast_held
stop_mpv
QUEUE_JSON=$(make_queue 13 3)
NOHOLD=" 1 "
reconcile_slot_membership "$SLOT" "$TAG" "$(armed_queue_url "$SLOT")" false >/dev/null 2>&1
assert_eq "1" "$(evts playlist.drift)" "W1d: drift logged"
assert_eq "0" "$(grep '"evt":"reconcile.skip"' "$dir/events.jsonl" | grep -c '"reason":"no_current"')" "W1d: no socket -> no no_current skip"
assert_eq "1" "$(ids_of "$dir/playlist.m3u")" "W1d: no socket -> rebuild from track 1"
rm -f "$HOME/hold"; wait_evt bg.complete 20
rm -f "$EMPTY_READS"

# =====================================================================
# Final fix wave, item 2: only the cold-path waiters resume an `off` cast that
# ended paused at EOF. A drift reconcile, a bumper drop or a stall revalidate
# on a finished `off` cast leaves it paused.
# =====================================================================
finished_off_cast() { # off cast of 12, all in mpv, paused at EOF on the last track
    # Earlier sections leave cold-path waiters polling for .bg_done (up to
    # 120 s); one would answer this cast's .bg_done with its own resume. Reap them.
    pkill -P $$ 2>/dev/null; sleep 0.3
    reset_slot
    QUEUE_JSON=$(make_queue 12)
    arm_slot "$SLOT" "461309" "" "" "api"
    echo off > "$dir/.repeat"
    start_playback "$SLOT" "$TAG" "mac-test-5" "$(armed_queue_url "$SLOT")" false true true "" "$(cast_id_of "$SLOT")" >/dev/null 2>&1
    wait_evt reconcile.loadlist 20
    for _ in $(seq 1 50); do [[ "$(mpv_playlist_count "$sock")" == 12 ]] && break; sleep 0.2; done
    mpv_ipc "$sock" '{"command":["set_property","playlist-pos",11]}' >/dev/null
    mpv_ipc "$sock" '{"command":["set_property","eof-reached",true]}' >/dev/null
    mpv_ipc "$sock" '{"command":["set_property","pause",true]}' >/dev/null
    rm -f "$FAKE_LOG"
}

# Drift: track 1 removed from the queue while the finished cast sits at EOF.
finished_off_cast
u0=$(evts reconcile.unpause)
QUEUE_JSON='{"items":['$(for i in 2 3 4 5 6 7 8 9 10 11 12; do printf '{"contentId":"plex:%s","mediaUrl":"/m/%s","title":"Track %s"},' $i $i $i; done | sed 's/,$//')']}'
l0=$(evts reconcile.loadlist)
membership_tick >/dev/null 2>&1
assert_eq "1" "$(evts playlist.drift)" "W2a: the drift is reconciled"
for _ in $(seq 1 100); do (( $(evts reconcile.loadlist) >= l0 + 2 )) && break; sleep 0.1; done
assert_true "(( \$(evts reconcile.loadlist) >= l0 + 2 ))" "W2a: the drift and its reorder reload both ran"
assert_eq "$u0" "$(evts reconcile.unpause)" "W2a: drift on a finished off cast does not unpause"
assert_eq "true" "$(pause_now)" "W2a: still paused at the end"
assert_eq "12" "$(mpv_current_plexid "$sock")" "W2a: still on the last track"

# Bumper drop on a finished off cast.
finished_off_cast
u0=$(evts reconcile.unpause)
echo 1 > "$dir/.bumper_pending"
drop_bumper_if_passed "$SLOT" "$TAG" >/dev/null 2>&1
assert_eq "1" "$(evts bumper.dropped)" "W2b: the bumper drop reloaded"
assert_eq "$u0" "$(evts reconcile.unpause)" "W2b: bumper drop does not unpause"
assert_eq "true" "$(pause_now)" "W2b: still paused"

# A stall revalidate's reload (the plain two-argument call) does not unpause.
finished_off_cast
u0=$(evts reconcile.unpause)
loadlist_replace_preserving_pos "$SLOT" "$TAG" >/dev/null 2>&1
assert_eq "$u0" "$(evts reconcile.unpause)" "W2c: a plain reload does not unpause"
assert_eq "true" "$(pause_now)" "W2c: still paused"

# =====================================================================
# Follow-up: a drift or refresh reload resumes an `off` cast whose track ended
# before the next one arrived (resume_eof_if_more), through the real callers.
# =====================================================================
wait_count() { # evt n -> 0 once evt has been logged n times
    local _i; for _i in $(seq 1 200); do (( $(evts "$1") >= $2 )) && return 0; sleep 0.1; done; return 1; }
unpause_more() { local n; n=$(grep '"evt":"reconcile.unpause"' "$dir/events.jsonl" 2>/dev/null | grep -c '"reason":"repeat_off_eof_more"'); echo "${n:-0}"; }
playing_off_cast() { # pos -> off cast of 12, all in mpv, playing entry `pos`
    pkill -P $$ 2>/dev/null; sleep 0.3
    reset_slot
    QUEUE_JSON=$(make_queue 12)
    arm_slot "$SLOT" "461309" "" "" "api"
    echo off > "$dir/.repeat"
    start_playback "$SLOT" "$TAG" "mac-test-5" "$(armed_queue_url "$SLOT")" false true true "" "$(cast_id_of "$SLOT")" >/dev/null 2>&1
    wait_evt reconcile.loadlist 20
    for _ in $(seq 1 50); do [[ "$(mpv_playlist_count "$sock")" == 12 ]] && break; sleep 0.2; done
    mpv_ipc "$sock" "{\"command\":[\"set_property\",\"playlist-pos\",$1]}" >/dev/null
    rm -f "$FAKE_LOG"
}
at_eof() {
    mpv_ipc "$sock" '{"command":["set_property","eof-reached",true]}' >/dev/null
    mpv_ipc "$sock" '{"command":["set_property","pause",true]}' >/dev/null
}

# The immediate drift reload: track 4 already ended (paused at EOF), the queue
# gained a track; the rebuild primes 4 alone and more follows it in the queue.
playing_off_cast 3
at_eof
touch "$HOME/hold"; NOHOLD=" 4 "
QUEUE_JSON=$(make_queue 13)
membership_tick >/dev/null 2>&1
assert_eq "1" "$(evts playlist.drift)" "F1: the drift is reconciled"
assert_eq "1" "$(unpause_more)" "F1: the immediate drift reload resumes (reason=repeat_off_eof_more)"
assert_eq "false" "$(pause_now)" "F1: playing on"
assert_eq "4" "$(mpv_current_plexid "$sock")" "F1: on track 4"
rm -f "$HOME/hold"; wait_count bg.complete 2

# The drift reorder waiter: 4 was playing at the drift, then ended before the
# remainder arrived; the waiter's reload resumes it.
playing_off_cast 3
touch "$HOME/hold"; NOHOLD=" 4 "
QUEUE_JSON=$(make_queue 13)
membership_tick >/dev/null 2>&1
assert_eq "0" "$(unpause_more)" "F2: not at EOF at the drift -> nothing resumed"
at_eof
rm -f "$HOME/hold"
for _ in $(seq 1 150); do [[ "$(unpause_more)" -ge 1 ]] && break; sleep 0.1; done
assert_eq "1" "$(unpause_more)" "F2: the reorder waiter resumes (reason=repeat_off_eof_more)"
assert_eq "false" "$(pause_now)" "F2: playing on"
assert_eq "3" "$(mpv_get_prop "$sock" playlist-pos)" "F2: on 4, in queue order"

# refresh_loop's .bg_done waiter: a refresh reloads the primed track 1, which
# ends before the rest arrive; the waiter resumes it.
playing_off_cast 3
touch "$HOME/hold"; NOHOLD=" 1 "
QUEUE_JSON=$(make_queue 13)
refresh_config_cache() { return 0; }
REFRESH_INTERVAL=0.2
b0=$(evts bg.spawned)
( refresh_loop >/dev/null 2>&1 ) & RL=$!
for _ in $(seq 1 100); do (( $(evts bg.spawned) > b0 )) && break; sleep 0.1; done
assert_true "(( \$(evts bg.spawned) > b0 ))" "F3: the refresh reloaded and started the download"
assert_eq "1" "$(mpv_current_plexid "$sock")" "F3: the refresh put mpv on the primed track 1"
at_eof
rm -f "$HOME/hold"
for _ in $(seq 1 150); do [[ "$(unpause_more)" -ge 1 ]] && break; sleep 0.1; done
assert_eq "1" "$(unpause_more)" "F3: the refresh waiter resumes (reason=repeat_off_eof_more)"
assert_eq "false" "$(pause_now)" "F3: playing on"
kill "$RL" 2>/dev/null; wait "$RL" 2>/dev/null
REFRESH_INTERVAL=300

# =====================================================================
# Final fix wave, item 4: a shuffled cast's queue comes back in a new order on
# every fetch. Its membership is the set of ids: a reshuffle is not a drift; an
# added or removed item is. An unshuffled queue's reorder still is.
# =====================================================================
perm_queue() { # ids... -> queue JSON in that order
    local items="" i
    for i in "$@"; do items+="{\"contentId\":\"plex:$i\",\"mediaUrl\":\"/m/$i\",\"title\":\"Track $i\"},"; done
    echo "{\"items\":[${items%,}]}"
}
reset_slot
QUEUE_JSON=$(perm_queue 5 2 9 1 12 7 3 11 4 8 6 10)
arm_slot "$SLOT" "461309" "" "" "api" false "" true
start_playback "$SLOT" "$TAG" "mac-test-5" "$(armed_queue_url "$SLOT")" false true true "" "$(cast_id_of "$SLOT")" >/dev/null 2>&1
wait_evt bg.complete 20
QUEUE_JSON=$(perm_queue 8 1 3 12 6 10 2 5 9 11 4 7)
membership_tick >/dev/null 2>&1
assert_eq "0" "$(evts playlist.drift)" "W4a: a shuffled cast reshuffled by the backend is not a drift"
QUEUE_JSON=$(perm_queue 8 1 3 12 6 10 2 5 9 11 4 7 13)
membership_tick >/dev/null 2>&1
assert_eq "1" "$(evts playlist.drift)" "W4b: a shuffled cast with an added item drifts"
wait_count bg.complete 2
QUEUE_JSON=$(perm_queue 8 1 3 6 10 2 5 9 11 4 7 13)
membership_tick >/dev/null 2>&1
assert_eq "2" "$(evts playlist.drift)" "W4c: a shuffled cast with a removed item drifts"
wait_count bg.complete 3

reset_slot
QUEUE_JSON=$(make_queue 12)
arm_slot "$SLOT" "461309" "" "" "api"
start_playback "$SLOT" "$TAG" "mac-test-5" "$(armed_queue_url "$SLOT")" false true true "" "$(cast_id_of "$SLOT")" >/dev/null 2>&1
wait_evt bg.complete 20
QUEUE_JSON=$(perm_queue 2 1 3 4 5 6 7 8 9 10 11 12)
membership_tick >/dev/null 2>&1
assert_eq "1" "$(evts playlist.drift)" "W4d: an unshuffled queue reordered is still a drift"
wait_count bg.complete 2

reset_slot
teardown_tmp; finish
