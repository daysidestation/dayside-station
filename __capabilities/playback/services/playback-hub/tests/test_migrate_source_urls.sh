#!/usr/bin/env bash
set +e
source "$(dirname "$0")/helpers.sh"
HOME=$(setup_tmp); export HOME
source "$(dirname "$0")/../playback-hub.sh"
set +e
file_size_bytes() { wc -c < "$1" 2>/dev/null | tr -d ' ' || echo 0; }
mkdir -p "$CACHE_DIR"
head -c 10 /dev/zero > "$(cache_path 111)"
head -c 10 /dev/zero > "$(cache_path 222)"
cache_meta_write 111 10 "" "${API_BASE}/api/v1/proxy/plex/stream/111"
cache_meta_write 222 10 "" "${API_BASE}/api/v1/stream/plex:222"

out=$(migrate_source_urls 2>&1)
assert_eq "${API_BASE}/api/v1/stream/plex:111" "$(cache_meta_get 111 source_url)" "old stream route rewritten"
assert_eq "${API_BASE}/api/v1/stream/plex:222" "$(cache_meta_get 222 source_url)" "new route left alone"
assert_eq "10" "$(cache_meta_get 111 content_length)" "other fields kept"
assert_eq "1" "$(echo "$out" | grep -c 'cache.source_url_migrated')" "migration logged once"
out2=$(migrate_source_urls 2>&1)
assert_eq "0" "$(echo "$out2" | grep -c 'cache.source_url_migrated')" "second run is a no-op"
teardown_tmp; finish
