#!/usr/bin/env bash
# A player that stops as soon as it starts says why, and the third in a row
# raises one alert. On 2026-12-24 mpv.log was empty and nothing said why.
set +e
source "$(dirname "$0")/helpers.sh"
HOME=$(setup_tmp); export HOME
source "$(dirname "$0")/../playback-hub.sh"
set +e
mkdir -p "$(dirname "$CONFIG_FILE")" "$(slot_dir 1)"
echo '{"devices":[{"slot":1,"color":"red"}]}' > "$CONFIG_FILE"
alerts="$HOME/alerts"; : > "$alerts"
dispatch_alert() { echo "$1 $2 $3" >> "$alerts"; }
jl="$(slot_dir 1)/events.jsonl"

printf '%s\n' '(process:1): GLib-GIO-CRITICAL **: assertion failed' 'Playing: a.mp3' \
  '[wind_down] session policy unavailable; stopping playback: no such file' 'Exiting... (Quit)' > "$(slot_dir 1)/mpv.log"
player_died 1 red 0 >/dev/null 2>&1
assert_eq "[wind_down] session policy unavailable; stopping playback: no such file" "$(tail -1 "$jl" | jq -r .reason)" "the script's own error is the reason"
assert_eq "0" "$(tail -1 "$jl" | jq -r .status)" "exit status"
assert_eq "warn" "$(tail -1 "$TELEMETRY_SPOOL" | jq -r .level)" "sent home as a warning"
assert_eq "0" "$(wc -l < "$alerts" | tr -d ' ')" "one is not an alert"

: > "$(slot_dir 1)/mpv.log"
for _ in 1 2 3; do player_died 1 red 1 >/dev/null 2>&1; done
assert_eq "it said nothing" "$(tail -1 "$jl" | jq -r .reason)" "an empty log says so"
assert_eq "4" "$(tail -1 "$jl" | jq -r .in_a_row)" "deaths in a row"
assert_eq "1" "$(wc -l < "$alerts" | tr -d ' ')" "one alert for the streak"
assert_true "grep -q '^error player_dies' '$alerts'" "the alert's name"

# The player is started so that mpv.log can fill, and its script is told where the program is.
src=$(declare -f start_playback)
assert_false "grep -q -- '--no-terminal' <<< \"\$src\"" "messages are kept"
assert_true "grep -q 'wind_down-code=' <<< \"\$src\"" "program folder passed"
teardown_tmp; finish
