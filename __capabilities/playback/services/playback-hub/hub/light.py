"""The light that powers a shared speaker.

A play may switch it on, and claims it only when it read off: the end of the play then
switches off that light and never one somebody else wanted on.
"""
from datetime import datetime, timezone
import threading
import time

from .station import Unavailable

PENDING_SECONDS = 90


class Switches:
    """Home Assistant's switches, through the station. `settings()` gives the hub's settings."""

    def __init__(self, station, settings, wait=time.sleep):
        self._station, self._settings, self._wait = station, settings, wait

    def _address(self, key, usual):
        ours = self._settings().get('dayside_station') or {}
        base = (ours.get('base_url') or '').rstrip('/')
        return (base + (ours.get(key) or usual), ours.get('request_timeout_sec') or 10) if base else (None, 0)

    def state(self, entity):
        """'on', 'off' or another word; None when it cannot be read, which never means off."""
        return self.snapshot(entity)[0]

    def snapshot(self, entity: str) -> tuple[str | None, str | None]:
        base, seconds = self._address('ha_state_path', '/api/v1/home-automation/ha/state')
        if not base or not entity:
            return None, None
        try:
            answer = self._station.json(f'{base}/{entity}', seconds)
        except Unavailable:
            return None, None
        if not isinstance(answer, dict):
            return None, None
        return answer.get('state') or None, answer.get('lastChanged')

    def call(self, domain, service, data, tries=3):
        base, seconds = self._address('ha_call_path', '/api/v1/home-automation/ha/call')
        for attempt in range(tries if base else 0):
            if attempt:
                self._wait(2 ** attempt)
            if self._station.post(base, {'domain': domain, 'service': service, 'data': data}, seconds):
                return True
        return False

    def set(self, entity, on, tries=3):
        return self.call('switch', 'turn_on' if on else 'turn_off', {'entity_id': entity}, tries)


def _utc(value):
    if not isinstance(value, str):
        return None
    try:
        when = datetime.fromisoformat(value.replace('Z', '+00:00'))
        return when.astimezone(timezone.utc).isoformat() if when.tzinfo else None
    except (ValueError, OverflowError):
        return None


class Light:
    """One speaker's. `log(who, event, **details)` records an event."""

    def __init__(self, slot, switches, arms, log, clock=time.time, wait=time.sleep):
        self._slot, self._who, self._switches, self._arms, self._log = slot, str(slot), switches, arms, log
        self._clock, self._wait = clock, wait
        self._turn, self._switched_off = threading.Lock(), 0

    def verify(self, entity: str, cast: str, *, initialize: bool = False) -> str:
        state, changed = self._switches.snapshot(entity)
        arm = self._arms.read(self._slot)
        if not arm or self._arms.cast_id(arm) != cast:
            return 'ended'
        if state == 'off':
            return 'off'
        since = _utc(changed)
        if state != 'on' or not since:
            return 'unknown'
        if initialize and 'light_on_since' not in arm:
            def remember(current):
                current.setdefault('light_on_since', since)
                return current
            if not self._arms.update_cast(self._slot, cast, remember):
                return 'ended'
            arm = self._arms.read(self._slot)
            if not arm or self._arms.cast_id(arm) != cast:
                return 'ended'
        original = _utc(arm.get('light_on_since'))
        if not original:
            return 'unknown'
        return 'ok' if original == since else 'changed'

    def confirm(self, entity, cast):
        # An already-on light was recorded by turn_on. Only a successful wake can still be off.
        if 'light_on_since' in (self._arms.read(self._slot) or {}):
            return self.verify(entity, cast)
        for _ in range(5):
            self._wait(1)
            if not self._arms.is_current(self._slot, cast):
                return 'ended'
            result = self.verify(entity, cast, initialize=True)
            if result != 'off':
                return result
        return 'off'

    def is_pending(self):
        """A play is waiting for the light to come on, so the speaker cannot connect yet."""
        arm = self._arms.read(self._slot) or {}
        since = arm.get('light_pending_at')
        return bool(arm.get('light_pending')) and isinstance(since, (int, float)) and self._clock() - since <= PENDING_SECONDS

    def turn_on(self, entity, cast, connected, asking=lambda: None):
        """Power the speaker for a play. 'on', 'failed', or 'ended' when that play is over.

        The claim is written before the light comes on, so a play that is stopped or cut
        short never leaves it on without one.
        """
        offs = self._switched_off
        with self._turn:  # an earlier play may still be switching it off
            before = 'off' if self._switched_off != offs else self.verify(entity, cast, initialize=True)
            if before == 'ended':
                return 'ended'
            if before != 'off':
                self._log(self._who, 'cast.light', before='on' if before == 'ok' else before)
                return 'on' if before == 'ok' else 'failed'
            now = int(self._clock())
            if not self._arms.update_cast(self._slot, cast, lambda arm: {
                    **arm, 'light_claim_prior': arm.get('lit_by_play') is True, 'lit_by_play': True,
                    'light_pending': True, 'light_pending_at': now}):
                self._log(self._who, 'cast.light', before='off', result='not_claimed')
                return 'ended'
            if not connected:
                asking()
            # A lost reply may hide a successful wake followed by the listener switching it off.
            worked = self._switches.set(entity, True, tries=1)

            def settle(arm):
                kept = {key: value for key, value in arm.items() if key not in ('light_pending', 'light_pending_at', 'light_claim_prior')}
                return kept if worked else {**kept, 'lit_by_play': arm.get('light_claim_prior') is True}
            self._arms.update_cast(self._slot, cast, settle)
            self._log(self._who, 'cast.light' if worked else 'cast.light_failed', before='off')
            if worked and not self._arms.is_armed(self._slot):
                self.undo(entity)
                return 'ended'
            return 'on' if worked else 'failed'

    def undo(self, entity):
        """The play ended while its light came on. A newer play would own the light instead."""
        if not self._arms.is_armed(self._slot) and self._switches.state(entity) == 'on':
            self._switches.set(entity, False)
            self._log(self._who, 'cast.light_restored', entity=entity, reason='stopped')

    def put_back(self, device, claimed, keep=False, reason=''):
        """The play is over: switch off what it switched on."""
        entity, always = device.get('ha_entity_id'), device.get('ha_turn_off_on_stop') is True
        if not entity or not (claimed or always):
            return
        if keep:
            self._log(self._who, 'cast.light_kept', entity=entity, reason=reason)
            return
        with self._turn:
            if self._arms.update(self._slot, lambda arm: {**arm, 'lit_by_play': True}):
                self._log(self._who, 'cast.light_handed_over', entity=entity, reason=reason)
                return
            if self._switch_off(entity):
                self._switched_off += 1

    def _switch_off(self, entity):
        for attempt in range(3):
            if attempt:
                self._wait(2 ** attempt)
                state = self._switches.state(entity)
                if state == 'off':
                    return True
                if state == 'on' and self._arms.is_armed(self._slot):
                    self._log(self._who, 'cast.light_off_abandoned', entity=entity, why='armed_again')
                    return False
            if self._switches.set(entity, False, tries=1):
                self._log(self._who, 'cast.light_restored', entity=entity)
                return True
        self._log(self._who, 'cast.light_off_failed', entity=entity)
        return False
