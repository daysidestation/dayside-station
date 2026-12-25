#!/usr/bin/env bash
# A new list never moves the playing track, and a resume position never reaches the
# tracks after it. The fake player opens files the way mpv does (see fake_mpv.py).
set +e
source "$(dirname "$0")/helpers.sh"
HOME=$(setup_tmp); export HOME
source "$(dirname "$0")/../playback-hub.sh"
set +e
dir="$HOME/playback-hub/slots/0"; mkdir -p "$dir"; sock="$dir/mpv-socket"; FMPID=""
start_fake() {
    stop_fake; : > "$HOME/fake.log"
    python3 "$(dirname "$0")/fake_mpv.py" "$sock" --log "$HOME/fake.log" "$@" & FMPID=$!
    for _ in $(seq 1 50); do [[ -S "$sock" ]] && break; sleep 0.1; done
}
stop_fake() { [[ -n "$FMPID" ]] && { kill "$FMPID"; wait "$FMPID"; } 2>/dev/null; FMPID=""; }
trap 'stop_fake' EXIT
list() { { echo '#EXTM3U'; printf '/c/%s.mp3\n' "$@"; } > "$dir/playlist.m3u"; }
held() { mpv_ipc "$sock" '{"command":["get_property","playlist"]}' | jq -r '[.data[].filename | sub(".*/"; "") | sub(".mp3"; "")] | join(" ")'; }

for case in "1 2 3:2:5 1 3 4:2" "1 2 3:2:3 1 2 4:0" "2:0:2 5 6:0" "1 2:1:7 8 2:2" "1 2 3:0:1:0"; do
    IFS=: read -r had at now want <<< "$case"
    start_fake --playlist "$(printf '/c/%s.mp3,' $had | sed 's/,$//')" --pos "$at" --time-pos 95.5
    id=$(mpv_current_plexid "$sock"); list $now
    loadlist_replace_preserving_pos 0 0
    assert_eq "$now" "$(held)" "[$case] mpv holds the new list"
    if [[ " $now " == *" $id "* ]]; then
        assert_eq "95.5" "$(mpv_get_prop "$sock" time-pos)" "[$case] the playing track kept its place"
        assert_eq "$want" "$(mpv_get_prop "$sock" playlist-pos)" "[$case] and has its new number"
        assert_false "grep -q '\"replace\"' '$HOME/fake.log'" "[$case] without being opened again"
    fi
done

# Two updates and an arriving track at once leave one copy of each.
for _ in 1 2 3; do
    start_fake --playlist /c/1.mp3,/c/2.mp3 --pos 1 --time-pos 95.5; list 1 2 3
    loadlist_replace_preserving_pos 0 0 & a=$!; with_list_lock 0 append_track "$dir" Four /c/4.mp3 & b=$!
    loadlist_replace_preserving_pos 0 0 & c=$!
    wait "$a" "$b" "$c"
    assert_eq "1 2 3 4" "$(held)" "updates take turns"
done

# A resumed track, then the next one.
start_fake --playlist /c/1.mp3,/c/2.mp3 --time-pos 0
mpv_ipc "$sock" '{"command":["set_property","start","+95.5"]}' >/dev/null
mpv_ipc "$sock" '{"command":["set_property","playlist-pos",0]}' >/dev/null
release_start_position "$sock"
assert_eq "95.5" "$(mpv_get_prop "$sock" time-pos)" "the resumed track begins at its place"
mpv_ipc "$sock" '{"command":["set_property","playlist-pos",1]}' >/dev/null; sleep 0.2
assert_eq "0" "$(mpv_get_prop "$sock" time-pos | sed 's/\.0*$//')" "the next one begins at its start"

stop_fake; teardown_tmp; finish
