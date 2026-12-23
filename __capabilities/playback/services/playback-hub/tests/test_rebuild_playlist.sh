#!/usr/bin/env bash
# Unit D2: rebuild_playlist_from_queue primes LAZY_PRIME_COUNT, records the rest
# to .bg_remaining, and preserves queue order (shuffle=false path).
set +e
source "$(dirname "$0")/helpers.sh"
HOME=$(setup_tmp); export HOME
source "$(dirname "$0")/../playback-hub.sh"
set +e   # production script enables `set -euo pipefail`; restore lenient mode

# Portable size check for macOS dev (stat -c is GNU-only).
file_size_bytes() { wc -c < "$1" 2>/dev/null | tr -d ' ' || echo 0; }

# Stub get_cached_path: echo a deterministic fake central path per id, no I/O.
# (The real one would hit the network; we test rebuild's ordering/partitioning.)
get_cached_path() { echo "/fake/cache/$1.mp3"; return 0; }

SLOT=0
dir="$HOME/playback-hub/slots/$SLOT"
mkdir -p "$dir"

# This file tests the prime/remainder partition and field extraction with FIVE
# primed (the script's value until 2026-12-22, now 1: test_prime_one.sh covers
# the shipped value). Pinned here so the partition cases keep their shape.
LAZY_PRIME_COUNT=5
# Build an 8-item queue.
make_queue() { # n -> prints items JSON
    local n="$1" i items=""
    for ((i=1; i<=n; i++)); do
        items+="{\"contentId\":\"plex:$((100*i))\",\"mediaUrl\":\"/m/$((100*i))\",\"title\":\"Track $i\"},"
    done
    echo "{\"items\":[${items%,}]}"
}

# === Case 1: N (8) > LAZY_PRIME_COUNT (5), shuffle=false ===
qjson=$(make_queue 8)
rebuild_playlist_from_queue "$SLOT" "$SLOT" "$qjson" false; rc=$?
assert_eq "0" "$rc" "rebuild returns 0 when primed>0"

# playlist.m3u should have exactly LAZY_PRIME_COUNT path lines.
primed_lines=$(grep -c '^/fake/cache/' "$dir/playlist.m3u")
assert_eq "5" "$primed_lines" "playlist has exactly LAZY_PRIME_COUNT primed entries"

# Ordering: first primed path must be id 100 (queue order, no shuffle).
first_path=$(grep '^/fake/cache/' "$dir/playlist.m3u" | head -1)
assert_eq "/fake/cache/100.mp3" "$first_path" "first primed entry is queue-order track 1"
fifth_path=$(grep '^/fake/cache/' "$dir/playlist.m3u" | sed -n '5p')
assert_eq "/fake/cache/500.mp3" "$fifth_path" "fifth primed entry is queue-order track 5"

# .bg_remaining should have exactly N - prime = 3 lines, each 3 tab fields,
# in queue order starting at track 6 (id 600).
assert_true "[[ -f '$dir/.bg_remaining' ]]" ".bg_remaining exists"
rem_lines=$(wc -l < "$dir/.bg_remaining" | tr -d ' ')
assert_eq "3" "$rem_lines" ".bg_remaining has N - prime lines"

# Column count: split first line on tab, expect 3 fields (plex_id, url, title).
first_assert_eq "5" "$(wc -l <<< "$titles" | tr -d ' ')" "a row with no media address is left out"
assert_eq "0" "$(cat "$dir/playlist.m3u" "$dir/.bg_remaining" 2>/dev/null | grep -c 'No url')" "and its title does not land on another row"

# === Case 5: shuffle keeps id, url and title together ===
# macOS has no coreutils shuf; the hub (Linux) does.
command -v shuf >/dev/null 2>&1 || shuf() { awk 'BEGIN{srand()}{print rand()"\t"$0}' | sort -n | cut -f2-; }
rm -f "$dir/playlist.m3u" "$dir/.bg_remaining"
qjson=$(make_queue 8)
rebuild_playlist_from_queue "$SLOT" "$SLOT" "$qjson" true; rc=$?
assert_eq "0" "$rc" "rebuild returns 0 when shuffled"
mismatch=$(paste -d' ' <(grep '^#EXTINF' "$dir/playlist.m3u" | sed 's/.*Track //') \
                       <(grep '^/fake/cache/' "$dir/playlist.m3u" | sed 's|.*/||; s|\.mp3||') \
           | awk '$1*100 != $2' | wc -l | tr -d ' ')
assert_eq "0" "$mismatch" "each shuffled title sits with its own id"
mismatch=$(awk -F'\t' '{ t=$3; sub(/Track /,"",t); if (t*100 != $1 || $2 != "'"${API_BASE}"'/m/" $1) print }' "$dir/.bg_remaining" | wc -l | tr -d ' ')
assert_eq "0" "$mismatch" "each shuffled remaining row keeps its own url and title"

# === Case 6: a 350-track queue is extracted in seconds, not minutes ===
rm -f "$dir/playlist.m3u" "$dir/.bg_remaining"
qjson=$(make_queue 350)
t0=$(date +%s)
rebuild_playlist_from_queue "$SLOT" "$SLOT" "$qjson" true; rc=$?
elapsed=$(( $(date +%s) - t0 ))
assert_eq "0" "$rc" "rebuild returns 0 for 350 tracks"
assert_true "[[ $elapsed -le 5 ]]" "350-track rebuild took ${elapsed}s (limit 5s)"
rem_lines=$(wc -l < "$dir/.bg_remaining" | tr -d ' ')
assert_eq "345" "$rem_lines" "350 - LAZY_PRIME_COUNT rows remain"

teardown_tmp; finish
