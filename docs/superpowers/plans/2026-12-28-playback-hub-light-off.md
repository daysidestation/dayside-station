# Playback Hub Light-Off Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turning the bedroom light off ends the current play until a fresh play request arrives.

**Architecture:** Pass Home Assistant’s existing `lastChanged` through the station and save the first confirmed on timestamp with each cast. Monitor active casts independently of Bluetooth and verify the same timestamp again before starting audio. Reuse the existing cast-scoped stop so an old check cannot cancel a replacement.

**Tech Stack:** Node.js, Vitest, Python 3, unittest, systemd, BlueZ, mpv and Home Assistant.

**Spec:** [Light-off ends playback](../specs/2026-12-28-playback-hub-light-off.md)

## Global Constraints

- Apply only to `class: public` with a nonempty `ha_entity_id`. Keep headset, wind-down and unpowered speaker behavior intact.
- A fresh API play or newly triggered scheduled play counts as a request. A saved arm, Bluetooth callback, power restoration or retry does not.
- No new dependencies, credentials or direct hub access to Home Assistant. Use the authenticated station client. Never switch real lights during tests.
- Run commands from repository root. Set `H=__capabilities/playback/services/playback-hub` for the Python tasks. The Linux module already packages the listed hub files.

## Review Focus

1. Off/on between checks must invalidate the old cast even when both samples read on.
2. An unavailable switch, unparseable timestamp or legacy saved play must never authorize a resume.
3. A delayed off response for cast A must leave replacement B playing.
4. A reconnect or playlist load racing a stop must never launch the ended cast.
5. A new play may wake an initially dark bulb. A recovery worker must never turn it back on after the listener ends playback.

---

## Decisions and limits

The deployed hub currently checks for off in `Rescue._hold` after a drop. On December 28 the switch reported off at 19:32:14 PST and the hub stopped at 19:32:30. Five recorded light-off stops stayed silent. Seventeen Bluetooth recoveries occurred with the light on. Retain those recoveries only with positive evidence of uninterrupted power.

Use the existing state endpoint once per second per active powered speaker and synchronously before launch. Stop immediately on the first contradictory or failed read. This is a polling interval, not an end-to-end latency guarantee. A stale response indistinguishable from the original on state can still fool a client until HA updates. No software can infer a physical toggle HA never records. An HA restart or outage may end a valid play. Deploy the station first.

## File map

- Station use case and home API contract expose the timestamp. The existing route already spreads the result.
- `hub/light.py` reads and compares switch snapshots. `hub/arms.py` already provides persistent, conditional updates.
- `hub/speaker.py` owns authorization and termination. `hub/program.py` schedules checks. `hub/rescue.py` limits recovery to the current authorization.
- Tests live beside the station use case, in the API router suite and in the hub’s existing fake-device and muted-player suites. Update the service README with the final behavior.

### Task 1: Expose the switch change time

**Files:**
- Modify `__capabilities/home-control/server/application/ReadHomeAssistantEntity.mjs` and `__app_modules/household/home/api.contract.yml`.
- Test `__capabilities/home-control/server/application/ReadHomeAssistantEntity.test.mjs` and `tests/api/v1/routers/homeAutomation.test.mjs`.

**Interfaces:** Consume `haGateway.getState(entityId)` with `lastChanged` already mapped by HomeAssistantAdapter. Produce `execute({entityId}) → Promise<{entityId:string,state:string|null,lastChanged:string|null}>`.

- [ ] **1. Extend the existing success and missing-entity tests.** Supply the timestamp via the mocked gateway. Exercise both GET aliases using the router fixture. Keep the invalid-ID checks.

```js
const lastChanged = '2026-12-29T03:32:14.123456+00:00';
// answers the entity's state from the gateway
expect(await useCase.execute({entityId:'switch.a'})).toEqual({entityId:'switch.a',state:'off',lastChanged});
// answers state null for an unknown entity (use the null gateway fixture)
expect(await useCase.execute({entityId:'switch.missing'})).toEqual({entityId:'switch.missing',state:null,lastChanged:null});
// answers the entity's state (router fixture)
expect(res.body).toEqual({ok:true,entityId:'switch.a',state:'off',lastChanged});
```

- [ ] **2. Confirm red.** Run the following. Expect missing `lastChanged` assertions.

```sh
npx vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/home-control/server/application/ReadHomeAssistantEntity.test.mjs tests/api/v1/routers/homeAutomation.test.mjs __app_modules/household/home/api.contract.test.mjs
```

- [ ] **3. Return the raw timestamp or null** in the use case, including JSDoc. Extend the shared `homeResponse14` schema, required fields and example for both aliases. Preserve access policies and the existing state field.
- [ ] **4. Repeat step 2.** Expect all three suites green. Follow `__docs/runbooks/api-contract-playbook.md` for the installed capture and run `npm run api:contracts:check -- --inventory "$work/inventory.json"` against that capture. Expect no new gaps.
- [ ] **5. Commit.**

```sh
git add __capabilities/home-control/server/application/ReadHomeAssistantEntity{,.test}.mjs __app_modules/household/home/api.contract.yml tests/api/v1/routers/homeAutomation.test.mjs
git commit -m "Expose Home Assistant state change time to playback clients"
```

### Task 2: Bind a powered play to one uninterrupted on state

**Files:** Modify `$H/hub/light.py`, `$H/hub/speaker.py`, `$H/hub/program.py`. Test `$H/tests/test_hub_speaker.py` and update the station fixture in `$H/tests/test_hub_program.py`.

**Interfaces:** Consume task 1 and `Arms.update_cast(slot, cast_id, change) -> bool`. Add `Switches.snapshot(entity: str) -> tuple[str | None, str | None]`, `Light.verify(entity: str, cast: str, *, initialize: bool = False) -> str` returning `ok|off|changed|unknown|ended`, `Speaker.check_light(cast: str | None = None) -> bool` and `Speaker.watch_light() -> None`.

- [ ] **1. Add these cases to a new LightStop(Case) suite.** In setUp call `shared()`, set Home.now to on, provide Home.snapshot returning (now, changed), use an aware ISO timestamp for Home.changed, and obtain `self.cast` via `self.speaker.cast('200')` then `deliver(self.cast)`. Make the station fixture return a stable timestamp per transition. Adapt direct arm fixtures that represent an already authorized play to carry the same timestamp.

```python
def test_off_while_connected(self):
    self.assertTrue(self.player.pid)
    self.home.now = 'off'
    self.speaker.watch_light()
    self.assertIsNone(self.arms.read(1))
    self.assertFalse(self.player.pid)
    self.assertFalse((self.speaker.folder / '.repeat').exists())
    self.assertEqual([], self.home.did)

def test_off_on_between_reads(self):
    self.home.changed = '2026-12-29T03:44:05+00:00'  # initial 03:30:00
    self.assertFalse(self.speaker.check_light(self.cast))
    self.assertFalse(self.arms.is_armed(1))

def test_late_off_cannot_stop_replacement(self):
    old = self.cast
    read = self.home.snapshot
    def delayed(entity):
        self.home.snapshot = read
        self.speaker.deliver(self.speaker.cast('300'))
        return 'off', None
    self.home.snapshot = delayed
    self.assertFalse(self.speaker.check_light(old))
    self.assertEqual('300', self.arms.read(1)['queue'])
    self.assertTrue(self.player.pid)

def test_no_resume_without_proof(self):
    self.speaker.halt()
    self.home.changed = None
    self.speaker.came()
    self.assertFalse(self.player.pid)
    self.assertIsNone(self.arms.read(1))
```

- [ ] **2. Run** `python3 -B -m unittest discover -s "$H/tests" -p test_hub_speaker.py -v`. Expect missing checks and an unexpected resume.
- [ ] **3. Implement snapshot and verify in light.py.** Keep `state(entity)` as the state-only wrapper. Validate offset-aware ISO times, preserving microseconds and normalizing to UTC. Reject missing, malformed, unavailable and unknown values. Compare for equality, never compare HA time with hub wall time. Only initialization may store `light_on_since` via update_cast, once per cast. Never replace a stored value or copy it to a new cast. A lost cast returns ended.
- [ ] **4. Initialize in Speaker.deliver** after light.turn_on and before play. Mark new powered requests as awaiting initialization in memory under the speaker gate in cast(), before exposing the arm to other launch paths. Block automatic starts and monitoring during this initial wake. Expose Speaker.light_pending(cast: str) -> bool for recovery. After a successful turn_on from off allow up to five one-second checks for on, aborting on replacement. End on failure, timeout or ambiguous state. Clear the matching pending ID before calling play on success and in finally on failure. A saved arm missing proof after daemon restart must end. Never initialize from a reconnect.
- [ ] **5. Implement check_light and watch_light in speaker.py.** Skip idle and unrelated devices. Capture cast ID before I/O. For off, changed or unknown, call `end(at_once=True, only=cast, keep_light=True, reason=reason)` using `light_off`, `light_changed` or `light_unknown`. Log one successful `cast.ended` per removal. Serialize take, halt and repeat cleanup against cast replacement with the existing reentrant gate. Keep station I/O outside the gate. Let stale results return false without touching a newer player.
- [ ] **6. Guard both launch paths.** In _start and play recheck immediately before the existing gated launch or playlist replacement, then check `wanted()` inside the gate. Avoid reporting success for superseded deliveries. Register `self._every(1, speaker.watch_light, first=0)` in Hub._start_jobs independently of Bluetooth. A skipped pending check cannot authorize playback.
- [ ] **7. Repeat step 2.** Expect all speaker tests green including unchanged-power resume, initial wake and takeover. Run `python3 -B -m unittest discover -s "$H/tests" -p test_hub_program.py -v` with mpv and ffmpeg available. Require the grey speaker test to pass without skips.
- [ ] **8. Commit.**

```sh
git add "$H"/hub/{light,speaker,program}.py "$H"/tests/test_hub_{speaker,program}.py
git commit -m "End powered casts when the original light state cannot be verified"
```

### Task 3: Keep recovery from reviving an ended play

**Files:** Modify `$H/hub/rescue.py`, `$H/README.md`. Test `$H/tests/test_hub_rescue.py`, `$H/tests/test_hub_speaker.py`, `$H/tests/test_hub_program.py`.

**Interfaces:** Consume `Speaker.check_light(cast)`, `Speaker.watch_light()` and `Arms.is_current(slot, cast_id)`. Consume `Speaker.light_pending(cast: str) -> bool` for the in-process wake from task 2. Preserve `Rescue.check() -> None` and `Rescue.dropped() -> None`.

- [ ] **1. Extend Dropped in test_hub_rescue.py.** Give the fake Speaker the same verification interface via Light.verify, supply World.snapshot, and seed verified casts in Case.play. Replace the powered drop test that expects a power cycle with the timeout test below. Retain the unpowered and stable-link controls.

```python
def test_unknown_at_drop_ends_request(self):
    self.play(played=True)
    self.world.light = None
    self.run_check()
    self.went()
    self.assertEqual(['light_unknown'], self.speaker.ended)

def test_off_during_hold_cannot_trigger_power_cycle(self):
    self.play(played=True)
    self.world.when['link', 3] = lambda: setattr(self.world, 'light', 'off')
    self.run_check()
    self.went('call')
    self.assertEqual(['light_off'], self.speaker.ended)

def test_powered_drop_times_out_without_cycling(self):
    self.device['cast_reconnect_sec'] = 45
    self.play(played=True, lit=False)
    self.run_check()
    self.went('call')
    self.assertEqual(['no_reconnect'], self.speaker.ended)
    self.assertFalse(self.arms.is_armed(5))
```

- [ ] **2. Add race and restart cases to LightStop.** Use the existing fake playlist hook. Keep the unchanged-on-position assertion in Starting.test_a_shared_play_goes_on_even_where_resume_is_off.

```python
def test_stop_during_reconnect_preparation(self):
    self.speaker.halt()
    def stop_during_prepare():
        self.home.now = 'off'
        self.speaker.watch_light()
    self.lists.meanwhile = stop_during_prepare
    self.speaker.came()
    self.assertFalse(self.player.pid)
    self.assertFalse(self.arms.is_armed(1))

def test_legacy_arm_after_restart(self):
    self.speaker.halt()
    self.arms.arm(1, '200')
    self.arms.update(1, lambda a: dict(a, played=True))
    self.speaker.came()
    self.assertFalse(self.player.pid)
    self.assertIsNone(self.arms.read(1))

def test_invalid_timestamp(self):
    self.home.changed = 'yesterday'
    self.speaker.watch_light()
    self.assertFalse(self.player.pid)
    self.assertIsNone(self.arms.read(1))
```

- [ ] **3. Add Running.test_light_off_requires_new_play in test_hub_program.py.** Give Bluetooth an optional GREY link override, defaulting to the original behavior. Reset it for each case. Make the simulated bulb return a distinct on timestamp after the transition.

```python
def test_light_off_requires_new_play(self):
    self.say('cmd', 'play', 'grey', '200')
    self.playing(5, '4', 2)
    grey = self.hub.speakers[5]
    self.bluetooth.grey_link = True
    Station.light = 'off'
    self.until(lambda: not grey.player.pid and not self.arm(5), 'stop before Bluetooth drops')
    self.bluetooth.grey_link = False
    grey.left()
    Station.light = 'on'
    self.bluetooth.grey_link = True
    grey.came()
    grey.look()
    self.hub.rescues[5].check()
    self.assertIsNone(self.arm(5))
    self.assertFalse(grey.player.pid)
    self.say('cmd', 'play', 'grey', '200')
    self.playing(5, '4', 2)
```

- [ ] **4. Run** `python3 -B -m unittest discover -s "$H/tests" -p 'test_hub_*.py' -v`. Expect the drop tests to expose a callback on unknown state or a power cycle. The task 2 regression cases should already pass.
- [ ] **5. Gate recovery in rescue.py.** Capture the originating cast ID before spawning work and pass it to `_run(self, work, cast: str) -> None`. Reject a replacement before doing work. Skip pending initial wake. For a powered cast, verify before calling Bluetooth and on completion, including timeout. While waiting, use the independent watcher and existing _still_mine checks. Never fall through to _power_cycle or _pair_for_play for a verified cast. On timeout end only that cast with no_reconnect. Preserve ordinary explicit stop light restoration. Do not initiate repair on behalf of a disarmed play.
- [ ] **6. Reconcile initial connection recovery.** In `Rescue._reach` apply the same call-only policy once a powered request has its timestamp, even before first audio. Preserve the scheduled failure alert. Remove unreachable cast-only cycling and re-pair helpers. Replace their obsolete NotComing and Overtaken scenarios with equivalent stop, replacement, failure and retry coverage around the Bluetooth call. Retain helpers shared with idle repair and the Repair and Pairing suites. Replace the public initial-connect ladder expectation with `test_verified_first_connection_timeout` using `self.play(played=False, lit=False)`, `self.run_check()`, `self.went('call')` and `self.assertEqual(['no_connect'], self.speaker.ended)`. Check the independent idle repair path cannot act for an ended cast. Keep unrelated pairing behavior intact.
- [ ] **7. Update the README’s shared speaker recovery and light sections.** Document timestamp checks, failure reasons, initial wake, the absence of automatic power cycling for verified plays and the need for a new request. Distinguish a confirmed light stop from a Bluetooth-only drop.
- [ ] **8. Repeat step 4 on Linux with mpv and ffmpeg installed.** Require zero failures, errors or skipped relevant tests. Inspect the muted test events for one termination, no intervening mpv.start and a start after the fresh request. Run `git diff --check` expecting no output.
- [ ] **9. Commit and publish authorized changes directly to main.**

```sh
git add "$H/hub/rescue.py" "$H"/tests/test_hub_{rescue,speaker,program}.py "$H/README.md"
git commit -m "Keep powered speaker recovery within the original light session"
git push origin main
```
