#!/bin/bash
# One look at the television's link, and at most one repair. Run every minute.
# A repair is only for a television that should be on: Home Assistant says so.
set -u
IFS=: read -r STATE HEALTH <<< "${RUNTIME_DIRECTORY:?}"
: "${TV_OUTPUT:?}" "${TV_WANTED:?}" "${TV_POWER_SENSOR:?}" "${HOME_URL:?}" "${HOME_KEY:?}"
NAME=${TV_NAME:-The television}
PORT=$(echo "${SYS:-/sys}"/class/drm/card*-"$TV_OUTPUT")

# What the kiosk tells the station: ok, warn or failed, and why.
say() {
  jq -n --arg at "$(date -Iseconds)" --arg state "$1" --arg detail "$2" \
    '{checked_at: $at, health: {id: "tv-link", state: $state, detail: $detail}}' > "$HEALTH/tv-link.tmp" &&
    mv -f "$HEALTH/tv-link.tmp" "$HEALTH/tv-link.json"
}
home() { curl -sf -m 10 -H @"$HOME_KEY" "$@"; }
state() { home "$HOME_URL/api/states/$1" | jq -r '.state // empty' 2>/dev/null; }
call() { home -X POST -H 'Content-Type: application/json' -d "$2" "$HOME_URL/api/services/$1" >/dev/null || echo "Home Assistant did not take $1"; }
# One notice at a time. The file holds what it is about, and exists once somebody was told.
alerted() { cat "$STATE/alert" 2>/dev/null; }
alert() {
  [ "$(alerted)" != "$1" ] || return 0
  echo "<3>$NAME: $2"
  home -X POST -H 'Content-Type: application/json' "$HOME_URL/api/services/persistent_notification/create" >/dev/null \
    -d "$(jq -nc --arg t "$NAME has no picture" --arg m "$2" '{title: $t, message: $m, notification_id: "dayside_tv_link"}')" &&
    echo "$1" > "$STATE/alert"
}
settle() {
  [ -z "$(alerted)" ] || { call persistent_notification/dismiss '{"notification_id":"dayside_tv_link"}'; rm -f "$STATE/alert"; }
}

link() { cat "$PORT/status" 2>/dev/null || echo unknown; }
# The link can be up while the television sits in standby, so ask what it draws.
power() {
  local watts; watts=$(state "$TV_POWER_SENSOR")
  [[ $watts =~ ^[0-9]+([.][0-9]+)?$ ]] || { echo unknown; return; }
  if [ "${watts%.*}" -ge "${TV_ON_WATTS:-100}" ]; then echo on; else echo standby; fi
}
showing() { [ "$(link)" = connected ] && [ "$(power)" != standby ]; }
# An adapter can stop answering while its port still says connected. A working one
# answers a read of its DisplayPort registers; one that hangs answers nothing.
adapter_hangs() {
  local aux
  [ "$(cat "$PORT/enabled" 2>/dev/null)" = enabled ] || return 1
  for aux in "$PORT"/drm_dp_aux*; do break; done
  aux=${DEV:-/dev}/$(basename "$aux")
  [ -r "$aux" ] && [ "$(timeout 3 head -c 16 "$aux" 2>/dev/null | wc -c)" -eq 0 ]
}

output() {
  runuser -u "${DEVICE_USER:?}" -- env XDG_RUNTIME_DIR="/run/user/$(id -u "$DEVICE_USER")" \
    bash -c '. "$1"; display_env && swaymsg output "$2" "$3"' _ "$(dirname "$0")/../display/display.sh" "$TV_OUTPUT" "$1" >/dev/null 2>&1
}
script() { call script/turn_on "$(jq -nc --arg id "$1" --arg input "${2:-}" '{entity_id: $id} + if $input == "" then {} else {variables: {input: $input}} end')"; }
turn_on() { script "$TV_ON_SCRIPT" "${TV_INPUT:-}"; }
# Our own power cycle can make Home Assistant think somebody turned the television
# off. For five minutes after one, it is still meant to be on.
acted() { [ -n "$(find "$STATE/acted" -mmin -5 2>/dev/null)" ]; }

repair() {
  echo "$NAME has no picture (port $(link), power $(power)); repair $1"
  case "$1" in
    1) echo detect > "$PORT/status" 2>/dev/null; sleep 2 ;;
    2) output disable; sleep 2; output enable; sleep 3 ;;
    3) [ -n "${TV_OFF_SCRIPT:-}" ] && [ -n "${TV_ON_SCRIPT:-}" ] || return
       touch "$STATE/acted"
       script "$TV_OFF_SCRIPT"; sleep 10; turn_on; sleep 30 ;;
    4) [ -n "${TV_PLUG:-}" ] && [ -n "${TV_ON_SCRIPT:-}" ] || return
       touch "$STATE/acted"
       call switch/turn_off "{\"entity_id\":\"$TV_PLUG\"}"; sleep 15
       call switch/turn_on "{\"entity_id\":\"$TV_PLUG\"}"
       # It ignores the remote until it has started.
       for _ in 1 2 3 4 5 6 7 8 9; do sleep 5; [ "$(power)" != on ] || break; done
       turn_on; sleep 15 ;;
  esac
}

wanted=$(state "$TV_WANTED")
if showing; then
  rm -f "$STATE/step" "$STATE/acted"
  if [ "$wanted" != off ] && adapter_hangs; then
    # Power cycles do not cure this one. Twice in a row is no accident.
    if [ -e "$STATE/hangs" ]; then alert adapter "Its display adapter stopped answering. Unplug it from the computer and plug it back in."; fi
    touch "$STATE/hangs"
    say failed 'the display adapter does not answer; unplug it from the computer and plug it back in'
    exit 0
  fi
  rm -f "$STATE/hangs"
  settle
  say ok connected
  exit 0
fi

rm -f "$STATE/hangs"
if [ "$wanted" = off ] && ! acted; then
  rm -f "$STATE/step" "$STATE/acted"
  # A dead link stays dead: turning the television off and on must not start the repairs again.
  [ "$(alerted)" = link ] && [ "$(link)" != connected ] || settle
  say ok 'the television is off'
  exit 0
fi
if [ "$wanted" != on ] && ! acted; then
  say warn 'Home Assistant does not say whether the television should be on'
  exit 0
fi
# The link came back after we gave up on it, for example because somebody plugged it in again.
if [ "$(alerted)" = link ] && [ "$(link)" = connected ]; then settle; rm -f "$STATE/step"; fi
if [ -n "$(alerted)" ]; then say failed 'no picture after every repair'; exit 0; fi

step=$(( $(cat "$STATE/step" 2>/dev/null || echo 0) + 1 ))
if [ "$step" -le 4 ]; then
  echo "$step" > "$STATE/step"
  say warn "no picture; repair $step of 4"
  repair "$step"
  if showing; then echo "$NAME is back after repair $step"; rm -f "$STATE/step" "$STATE/acted"; say ok connected; fi
  exit 0
fi
say failed 'no picture after every repair'
if [ "$(link)" = connected ]; then
  alert power 'The link is up, but it stays in standby after every repair. Check the television.'
else
  alert link 'It does not answer after every repair. Unplug its adapter from the computer and plug it back in.'
fi
exit 0
