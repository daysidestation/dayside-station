"""Getting back a speaker the hub wants and cannot reach.

A shared speaker is powered through its light. For a play that waits for it the hub calls it,
then switches its power off and on, then pairs it again: each at most once per play. A speaker
that drops during a play is called for a while and power-cycled, never paired again.

The light rule: only a light the play itself switched on, and that still reads on, is ever
switched off here. One that reads off was switched off by somebody: the play ends and it stays off.
"""
import threading
import time

from slot_link import read_json

from .arms import write_json
from .bluetooth import SETTLE_SECONDS

PAGE_SECONDS = 20
OFF_SECONDS = 4
BOOT_SECONDS = 15
REPAIRED_SECONDS = 30
HOLD_SECONDS = 60
BETWEEN_AUTO_REPAIRS = 3600


class Ended(Exception):
    """The play being rescued was stopped, or a newer one took its place."""


def _whole(value, usual):
    return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0 else usual


class Rescue:
    """One speaker's. `alert(severity, event, message)` tells a person."""

    def __init__(self, speaker, light, switches, arms, bluetooth, log, alert, clock=time.time, wait=time.sleep):
        self._speaker, self._light, self._switches, self._arms = speaker, light, switches, arms
        self._bluetooth, self._log_event, self._alert, self._clock, self._wait = bluetooth, log, alert, clock, wait
        self._busy, self._cast = threading.Lock(), None
        self._unpaired = speaker.folder / '.cast_unbonded'          # a pairing was removed and none has replaced it
        self._told = speaker.folder / '.cast_unbonded_alerted'

    def _log(self, event, **details):
        self._log_event(self._speaker.who, event, **details)

    @property
    def _entity(self):
        return self._speaker.device.get('ha_entity_id')

    @property
    def _name(self):
        device = self._speaker.device
        return device.get('label') or device.get('name') or device.get('color') or 'The speaker'

    # When

    def check(self):
        """Every few seconds: does a shared speaker's play need help?"""
        speaker = self._speaker
        connected = self._bluetooth.is_connected(speaker.address)
        if connected:
            self._clear_mark()
        arm = self._arms.read(speaker.slot)
        # Until wake_until it may still come by itself, and without its light it cannot come at all.
        if connected is not False or not speaker.is_shared or not arm or self._light.is_pending() \
                or self._clock() < (arm.get('wake_until') or 0):
            return
        self._begin(self._hold if arm.get('played') is True else self._reach)

    def dropped(self):
        """The speaker went away in the middle of a play."""
        self._begin(self._hold)

    def is_busy(self):
        return self._busy.locked()

    def _begin(self, work):
        """One rescue at a time."""
        if self._busy.acquire(blocking=False):
            threading.Thread(target=self._run, args=(work,), daemon=True, name=f'rescue-{self._speaker.slot}').start()

    def _run(self, work):
        try:
            arm = self._arms.read(self._speaker.slot)
            if arm:
                self._cast = self._arms.cast_id(arm)
                work(arm)
        except Ended:
            self._log('cast.reconnect_stopped')
        except Exception as problem:  # it must show in the log; the next check tries again
            self._log('hub.task_failed', task='rescue', reason=repr(problem))
        finally:
            self._busy.release()

    # The play being rescued

    def _fate(self):
        arm = self._arms.read(self._speaker.slot)
        return 'gone' if not arm else 'mine' if self._arms.cast_id(arm) == self._cast else 'newer'

    def _still_mine(self):
        if self._fate() != 'mine':
            raise Ended

    def _once(self, counter):
        """Whether this play has not done this before. Kept with the play, so a restart does not repeat it."""
        if ((self._arms.read(self._speaker.slot) or {}).get(counter) or 0) >= 1:
            return False
        if not self._arms.update_cast(self._speaker.slot, self._cast, lambda arm: {**arm, counter: 1}):
            raise Ended
        return True

    def _linked_within(self, seconds):
        """Wait for a connection that lasts."""
        end = self._clock() + seconds
        while True:
            self._still_mine()
            left = end - self._clock()
            if self._bluetooth.is_connected(self._speaker.address) and \
                    self._bluetooth.holds(self._speaker.address, max(1, min(SETTLE_SECONDS, left))):
                return True
            if self._clock() >= end:
                return False
            self._wait(1)

    def _step(self, name, result, since=None, **details):
        self._log('cast.reconnect', step=name, result=result, took_sec=int(self._clock() - since) if since else 0, **details)

    def _call(self, seconds):
        since = self._clock()
        self._bluetooth.call_back(self._speaker.address)
        linked = self._linked_within(seconds)
        self._step('page', 'ok' if linked else 'fail', since)
        return linked

    def _may_switch(self, step):
        """Whether the light is this play's to switch off."""
        state = self._switches.state(self._entity)
        if state == 'off':
            self._step(step, 'skipped', why='light_off')
            self._end('light_off', keep_light=True)
            raise Ended
        arm = self._arms.read(self._speaker.slot) or {}
        if state == 'on' and arm.get('lit_by_play') is True:
            return True
        self._step(step, 'skipped', why='not_our_light')
        return False

    def _end(self, reason, keep_light=False):
        self._still_mine()
        self._log('cast.ended', reason=reason)
        self._speaker.end(only=self._cast, keep_light=keep_light, reason=reason)

    # The work

    def _reach(self, arm):
        """A play whose speaker has not come."""
        self._arms.progress(self._speaker.slot, self._cast, 'connecting')
        if self._call(PAGE_SECONDS) or self._power_cycle() or self._pair_for_play():
            return
        self._still_mine()
        source = str(arm.get('source') or '')
        if source.startswith('scheduled:'):  # an alarm that never sounds is worth more than a warning
            self._alert('critical', 'scheduled_fail', f"{self._name}: scheduled {source.removeprefix('scheduled:')} "
                        'did not connect after page, power-cycle and re-pair')
        else:
            self._alert('warning', 'cast_connect_fail', f'{self._name}: did not connect after page, power-cycle and re-pair')
        self._end('no_connect')

    def _hold(self, _arm):
        """A play whose speaker dropped. When it returns, it goes on where it was."""
        entity = self._entity
        if entity and self._switches.state(entity) == 'off':
            self._end('light_off', keep_light=True)
            return
        seconds = _whole(self._speaker.device.get('cast_reconnect_sec'), HOLD_SECONDS)
        self._log('cast.hold', hold_sec=seconds)
        if not self._call(seconds) and not self._power_cycle():
            self._end('no_reconnect')

    def _power_cycle(self):
        if not self._entity or not self._may_switch('power_cycle'):
            return False
        if not self._once('cast_power_cycles'):
            self._step('power_cycle', 'skipped', why='done_once')
            return False
        since = self._clock()
        self._switches.set(self._entity, False)
        self._wait(OFF_SECONDS)
        fate = self._fate()
        if fate == 'gone':
            raise Ended  # it stays off
        self._switches.set(self._entity, True)
        if fate == 'newer':
            raise Ended
        if self._fate() != 'mine':
            self._light.undo(self._entity)
            raise Ended
        self._wait(BOOT_SECONDS)
        self._still_mine()
        self._bluetooth.call_back(self._speaker.address)
        linked = self._linked_within(PAGE_SECONDS)
        self._step('power_cycle', 'ok' if linked else 'fail', since)
        return linked

    def _pair_for_play(self):
        if not self._entity or not self._may_switch('repair'):
            return False
        _, record = self._bluetooth.find(self._speaker.address)
        if not record:
            self._step('repair', 'skipped', why='no_bond')
            return False
        if not self._once('cast_repairs'):
            self._step('repair', 'skipped', why='done_once')
            return False
        since = self._clock()
        self._pair_again(record['adapter'])
        self._still_mine()
        linked = self._linked_within(REPAIRED_SECONDS)
        self._step('repair', 'ok' if linked else 'fail', since)
        return linked

    # Pairing again

    def _recipe(self):
        """How this speaker enters pairing mode: some want their power switched several times."""
        own = self._speaker.device.get('pair_mode') or {}
        return (max(1, _whole(own.get('cycles'), 1)), _whole(own.get('off_sec'), OFF_SECONDS),
                _whole(own.get('on_sec'), 2), _whole(own.get('boot_sec'), BOOT_SECONDS))

    def _keep_away(self, seconds):
        """Stop slot_link.py from calling the speaker meanwhile; 0 lets it, at once."""
        path = self._speaker.folder / '.link.json'
        link = read_json(path)
        link = link if isinstance(link, dict) else {}
        write_json(path, {**link, 'hold_until': int(self._clock()) + seconds} if seconds else {**link, 'hold_until': 0, 'next_at': 0})

    def _pair_again(self, adapter):
        """Once its pairing is removed the speaker is always paired again, even when the play ends
        meanwhile: every later play would find it unpaired."""
        cycles, off, on, boot = self._recipe()
        entity = self._entity
        self._keep_away(120 + cycles * (off + on) + boot)
        self._remove_pairing(adapter)
        if self._fate() == 'mine':
            for _ in range(cycles - 1):
                self._switches.set(entity, False)
                self._wait(off)
                self._switches.set(entity, True)
                self._wait(on)
            self._switches.set(entity, False)
            self._wait(off)
            if self._fate() != 'gone':  # a newer play wants its light on just as much
                self._switches.set(entity, True)
        # A stop switches the light off, also while the speaker starts up.
        lit_here = self._power_to_pair()
        self._wait(boot)
        if not lit_here and self._power_to_pair():
            lit_here = True
            self._wait(boot)
        self._pair(adapter)
        self._keep_away(0)
        if lit_here and self._fate() == 'gone' and self._switches.state(entity) == 'on':
            self._switches.set(entity, False)
            self._log('cast.light_restored', entity=entity, reason='repair_done')

    def _power_to_pair(self):
        """Switch a stopped play's light on again for the pairing alone."""
        if self._fate() != 'gone' or self._switches.state(self._entity) != 'off':
            return False
        self._log('cast.light_on_for_repair', entity=self._entity)
        self._switches.set(self._entity, True)
        return True

    def _remove_pairing(self, adapter):
        self._unpaired.touch()  # first, so a restart in the middle is noticed
        self._told.unlink(missing_ok=True)
        self._log('cast.unbonded', adapter=adapter)
        self._bluetooth.forget(adapter, self._speaker.address)

    def _pair(self, adapter):
        paired = self._bluetooth.pair(adapter, self._speaker.address)
        self._log('cast.repaired', result='ok' if paired else 'fail', adapter=adapter)
        if paired:
            self._clear_mark()
            (self._speaker.folder / '.last_adapter').write_text(adapter + '\n')
        else:
            self._tell_unpaired()
        return paired

    def _clear_mark(self):
        for mark in (self._unpaired, self._told):
            mark.unlink(missing_ok=True)

    def _tell_unpaired(self):
        self._alert('warning', 'cast_unpaired',
                    f'{self._name}: unpaired after a failed re-pair; press Fix on the hub to pair it again')
        self._told.touch()

    def check_unpaired(self):
        """A pairing that was cut short, by a restart for example, is told once."""
        if self._unpaired.exists() and not self._told.exists() and not self.is_busy():
            self._tell_unpaired()

    def repair(self, adapter='', why='requested'):
        """Pair a speaker again whose pairing was lost while nothing plays on it. slot_link.py asks for this.

        Only where the settings allow it, only while it has power, and at most once an hour.
        """
        if not self._busy.acquire(blocking=False):
            self._log('bt.auto_repair', result='skipped', why='running')
            return
        try:
            adapter, refused = self._may_repair(adapter)
            if refused:
                self._log('bt.auto_repair', result='skipped', why=refused)
                return
            (self._speaker.folder / '.last_auto_repair').write_text(f'{int(self._clock())}\n')
            cycles, off, on, boot = self._recipe()
            self._log('bt.auto_repair', result='start', why=why, adapter=adapter)
            self._keep_away(120 + cycles * (off + on) + boot)
            self._remove_pairing(adapter)
            for cycle in range(cycles):
                if cycle:
                    self._wait(on)
                self._switches.set(self._entity, False)
                self._wait(off)
                self._switches.set(self._entity, True)
            self._wait(boot)
            self._log('bt.auto_repair', result='ok' if self._pair(adapter) else 'fail', adapter=adapter)
            self._keep_away(0)
        finally:
            self._busy.release()

    def _may_repair(self, adapter):
        """(the adapter to use, why not)"""
        speaker = self._speaker
        if speaker.device.get('auto_repair') is not True or not self._entity:
            return None, 'not_enabled'
        if self._arms.is_armed(speaker.slot):
            return None, 'cast_owns'
        try:
            last = int((speaker.folder / '.last_auto_repair').read_text())
        except (OSError, ValueError):
            last = 0
        if self._clock() - last < BETWEEN_AUTO_REPAIRS:
            return None, 'recent'
        if self._switches.state(self._entity) != 'on':
            return None, 'unpowered'
        if not adapter:
            _, record = self._bluetooth.find(speaker.address)
            adapter = record['adapter'] if record else speaker.device.get('adapter') or self._last_adapter()
        return (adapter, None) if adapter else (None, 'no_adapter')

    def _last_adapter(self):
        try:
            return (self._speaker.folder / '.last_adapter').read_text().strip()
        except OSError:
            return ''
