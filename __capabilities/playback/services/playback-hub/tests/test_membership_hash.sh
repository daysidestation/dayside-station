#!/usr/bin/env bash
# Unit E: queue_membership_hash is a stable, order-sensitive hash of the
# ordered contentIds. Same items -> same hash; reorder/add/remove -> different;
# empty/invalid JSON -> stable non-crashing value.
set +e
source "$(dirname "$0")/helpers.sh"
HOME=$(setup_tmp); export HOME
source "$(dirname "$0")/../playback-hub.sh"
set +e   # production script enables `set -euo pipefail`; restore lenient mode

q() { # ids... -> queue JSON with those contentIds in order
    local items="" id
    for id in "$@"; do
        items+="{\"contentId\":\"$id\",\"mediaUrl\":\"/m/$id\",\"title\":\"T$id\"},"
    done
    echo "{\"items\":[${items%,}]}"
}

a=$(queue_membership_hash "$(q plex:1 plex:2 plex:3)")
b=$(queue_membership_hash "$(q plex:1 plex:2 plex:3)")
assert_eq "$a" "$b" "same items in same order -> same hash"
assert_eq "12" "${#a}" "hash is 12 chars"

# Reordered -> different
c=$(queue_membership_hash "$(q plex:3 plex:2 plex:1)")
assert_false "[[ '$a' == '$c' ]]" "reordered items -> different hash"

# Added item -> different
d=$(queue_membership_hash "$(q plex:1 plex:2 plex:3 plex:4)")
assert_false "[[ '$a' == '$d' ]]" "added item -> different hash"

# Removed item -> different
e=$(queue_membership_hash "$(q plex:1 plex:2)")
assert_false "[[ '$a' == '$e' ]]" "removed item -> different hash"

# Empty items -> stable, non-crashing value (and equal across calls)
e1=$(queue_membership_hash '{"items":[]}')
e2=$(queue_membership_hash '{"items":[]}')
assert_eq "$e1" "$e2" "empty queue hashes stably"
assert_eq "12" "${#e1}" "empty queue hash is 12 chars"

# Invalid JSON -> stable, non-crashing value (jq error suppressed; empty stream)
i1=$(queue_membership_hash 'not json at all')
i2=$(queue_membership_hash 'not json at all')
assert_eq "$i1" "$i2" "invalid json hashes stably"
# Empty-stream and invalid-json both hash the empty input -> equal to each other.
assert_eq "$e1" "$i1" "empty and invalid both hash the empty contentId stream"

# Final fix wave, item 4: a shuffled cast's queue is reshuffled on every fetch,
# so its membership is the SET of ids ("set" mode).
s1=$(queue_membership_hash "$(q plex:1 plex:2 plex:3)" set)
s2=$(queue_membership_hash "$(q plex:3 plex:1 plex:2)" set)
assert_eq "$s1" "$s2" "set mode: same ids reshuffled -> same hash"
assert_eq "12" "${#s1}" "set mode: hash is 12 chars"
s3=$(queue_membership_hash "$(q plex:3 plex:1 plex:2 plex:4)" set)
assert_false "[[ '$s1' == '$s3' ]]" "set mode: added item -> different hash"
s4=$(queue_membership_hash "$(q plex:3 plex:1)" set)
assert_false "[[ '$s1' == '$s4' ]]" "set mode: removed item -> different hash"
assert_false "[[ '$a' == '$c' ]]" "ordered mode (default) still sees a reorder"

# The mode follows the queue URL: a URL that asks for shuffle hashes the set.
assert_eq "set" "$(membership_hash_mode 'http://x/api/v1/queue/plex/1?shuffle=true')" "shuffle=true URL -> set"
assert_eq "set" "$(membership_hash_mode 'http://x/q/1?start=plex%3A4&shuffle=true')" "shuffle=true after another param -> set"
assert_eq "set" "$(membership_hash_mode 'http://x/q/1?shuffle=1')" "shuffle=1 -> set"
assert_eq "ordered" "$(membership_hash_mode 'http://x/q/1?shuffle=false')" "shuffle=false -> ordered"
assert_eq "ordered" "$(membership_hash_mode 'http://x/q/1')" "no shuffle -> ordered"
assert_eq "ordered" "$(membership_hash_mode 'http://x/q/1?noshuffle=true')" "a param that only ends in shuffle -> ordered"

teardown_tmp; finish
