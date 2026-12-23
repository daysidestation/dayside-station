#!/usr/bin/env bash
# station_curl: the hub's key goes to the station over HTTPS and nowhere else.
set +e
source "$(dirname "$0")/helpers.sh"
HOME=$(setup_tmp); export HOME
source "$(dirname "$0")/../playback-hub.sh"
set +e

CONFIG_FILE="$HOME/config.json"
KEY_FILE="$HOME/hub.key"
API_BASE="https://station.test"
curl() { printf '%s\n' "$*"; }
echo '{"dayside_station":{"base_url":"https://other-name.test/"},"devices":[]}' > "$CONFIG_FILE"

assert_eq "-sf https://station.test/api" "$(station_curl https://station.test/api -sf)" "no key file: no header"
echo 'Authorization: Bearer synthetic' > "$KEY_FILE"
assert_eq "-H @$KEY_FILE -sf https://station.test/api" "$(station_curl https://station.test/api -sf)" "the station gets the key"
assert_eq "-H @$KEY_FILE -sf https://other-name.test/api" "$(station_curl https://other-name.test/api -sf)" "base_url gets the key"
for url in http://station.test/api https://elsewhere.test/api https://station.test.elsewhere.test/api; do
    assert_eq "-sf $url" "$(station_curl "$url" -sf)" "$url gets no key"
done
assert_true '[[ "$(station_curl https://station.test/api -sf)" != *synthetic* ]]' "the key is not on the command line"

teardown_tmp; finish
