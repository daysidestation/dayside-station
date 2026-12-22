#!/usr/bin/env bash
# auto_repair: true on a speaker the hub powers: re-paired when its pairing
# drops, with its own pairing-mode recipe (pair_mode) run through its switch.
# Drives the real auto_repair_slot, pair_mode_recipe and pair_mode_cycle with
# stubbed BlueZ, Home Assistant and clock.
set +e
source "$(dirname "$0")/helpers.sh"
HOME=$(setup_tmp); export HOME
source "$(dirname "$0")/../playback-hub.sh"
set +e
shim_flock_if_absent

BASE_DIR="$HOME/hub"; mkdir -p "$BASE_DIR"
CONFIG_FILE="$HOME/config.json"
CALLS="$HOME/calls"; LIGHTF="$HOME/light"

cat > "$CONFIG_FILE" <<'JSON'
{"devices":[
  {"slot":5,"color":"grey","mac":"AA:BB:CC:00:00:05","name":"speaker","label":"Bedroom Bulb",
   "class":"public","ha_entity_id":"switch.test","auto_repair":true,
   "pair_mode":{"cycles":3,"off_sec":2,"on_sec":1,"boot_sec":9}},
  {"slot":6,"color":"white","mac":"AA:BB:CC:00:00:06","name":"lamp","class":"public",
   "ha_entity_id":"switch.lamp"},
  {"slot":1,"color":"red","mac":"AA:BB:CC:00:00:01","name":"band","class":"private"}
 ]}
JSON

# --- stubs: nothing reaches HA, BlueZ or the network; time is fake ----------
NOW=1000000; SLEPT=0
cast_now() { echo "$NOW"; }
cast_sleep() { NOW=$((NOW + $1)); SLEPT=$((SLEPT + $1)); }
ha_get_state() { cat "$LIGHTF" 2>/dev/null; }
ha_call_service() { echo "$2 $3" >> "$CALLS"; [[ "$2" == turn_on ]] && echo on > "$LIGHTF"; [[ "$2" == turn_off ]] && echo off > "$LIGHTF"; return 0; }
PAIR_OK=1; BOND_HCI=""
hci_for_mac() { [[ -n "$BOND_HCI" ]] && printf '%s' "$BOND_HCI"; [[ -n "$BOND_HCI" ]]; }
bt_remove_bond_on_controller() { echo "remove $1 $2" >> "$CALLS"; }
bt_repair_on_controller() { echo "pair $1 $2" >> "$CALLS"; [[ "$PAIR_OK" == 1 ]]; }
cast_keeper_hold() { echo "hold $1 $2" >> "$CALLS"; }
dispatch_alert() { echo "alert $2" >> "$CALLS"; }

count() { local n=0; [[ -f "$CALLS" ]] && n=$(grep -c "^$1" "$CALLS"); echo "$n"; }
evt() { grep '"evt":"bt.auto_repair"' "$(slot_dir "$1")/events.jsonl" 2>/dev/null | tail -1 | jq -r "$2"; }
reset() { rm -f "$CALLS" "$(slot_dir 5)/.last_auto_repair" "$(slot_dir 5)/.cast_unbonded" "$(slot_dir 5)/.cast_unbonded_alerted" \
              "$(slot_dir 5)/.last_adapter" "$(slot_dir 5)/events.jsonl"
          disarm_slot 5; echo on > "$LIGHTF"; PAIR_OK=1; BOND_HCI=""; SLEPT=0; }

# R1. the recipe comes from config; a speaker with none gets today's single cycle
assert_eq "3 2 1 9" "$(pair_mode_recipe 5)" "R1: grey's own recipe"
assert_eq "1 $CAST_POWER_OFF_SEC 2 $CAST_BOOT_SEC" "$(pair_mode_recipe 6)" "R1: no pair_mode -> one cycle, today's timings"

# A1. powered and unbonded: bond removed, three cycles, boot wait, paired, light left on
reset
auto_repair_slot 5 hci2 unpaired >/dev/null 2>&1
assert_eq "1" "$(count 'remove hci2 AA:BB:CC:00:00:05')" "A1: bond removed on the given adapter"
assert_eq "3" "$(count 'turn_off switch.test')" "A1: three offs (cycles: 3)"
assert_eq "3" "$(count 'turn_on switch.test')" "A1: three ons"
assert_eq "1" "$(count 'pair hci2')" "A1: paired on that adapter"
assert_eq "17" "$SLEPT" "A1: waits 3x2 off + 2x1 between + 9 boot"
assert_eq "on" "$(cat "$LIGHTF")" "A1: the light ends on"
assert_eq "hci2" "$(cat "$(slot_dir 5)/.last_adapter")" "A1: the adapter is remembered"
assert_eq "ok" "$(evt 5 .result)" "A1: logged ok"
assert_true "[[ ! -f '$(slot_dir 5)/.cast_unbonded' ]]" "A1: no unbonded marker left"

# A2. once an hour: a second ask right after is skipped
auto_repair_slot 5 hci2 unpaired >/dev/null 2>&1
assert_eq "recent" "$(evt 5 .why)" "A2: a second ask within the hour is skipped"
NOW=$((NOW + AUTO_REPAIR_GAP_SEC)); rm -f "$CALLS"
auto_repair_slot 5 hci2 unpaired >/dev/null 2>&1
assert_eq "1" "$(count 'pair hci2')" "A2: an hour later it runs again"

# A3. unpowered (light off): nothing dropped, it is off -> never cycled
reset; echo off > "$LIGHTF"
auto_repair_slot 5 hci2 unpaired >/dev/null 2>&1
assert_eq "0" "$(count turn_)" "A3: an unpowered speaker's light is never touched"
assert_eq "unpowered" "$(evt 5 .why)" "A3: logged unpowered"

# A4. a cast owns the slot: its own ladder re-pairs
reset; arm_slot 5 620707 "" "" api
auto_repair_slot 5 hci2 outage >/dev/null 2>&1
assert_eq "0" "$(count turn_)" "A4: a cast's slot is left to its ladder"
assert_eq "cast_owns" "$(evt 5 .why)" "A4: logged cast_owns"

# A5. not enabled: a powered speaker without auto_repair is never re-paired by this
reset
auto_repair_slot 6 hci2 unpaired >/dev/null 2>&1
assert_eq "0" "$(count turn_)" "A5: auto_repair off -> nothing"

# A6. failed pair: the one alert, the unbonded marker kept for the self-check
reset; PAIR_OK=0
auto_repair_slot 5 hci2 unpaired >/dev/null 2>&1
assert_eq "fail" "$(evt 5 .result)" "A6: logged fail"
assert_eq "1" "$(count 'alert cast_unpaired')" "A6: one unpaired alert"
assert_true "[[ -f '$(slot_dir 5)/.cast_unbonded' ]]" "A6: unbonded marker kept"

# A7. no adapter given: the bond's adapter, else the remembered one
reset; BOND_HCI=hci3
auto_repair_slot 5 "" unpaired >/dev/null 2>&1
assert_eq "1" "$(count 'pair hci3')" "A7: the bond's adapter"
reset; echo hci1 > "$(slot_dir 5)/.last_adapter"
auto_repair_slot 5 "" unpaired >/dev/null 2>&1
assert_eq "1" "$(count 'pair hci1')" "A7: else the remembered adapter"
reset
auto_repair_slot 5 "" unpaired >/dev/null 2>&1
assert_eq "no_adapter" "$(evt 5 .why)" "A7: none known -> skipped"

teardown_tmp
finish
