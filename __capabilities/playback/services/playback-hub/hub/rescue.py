"""Getting back a speaker the hub wants and cannot reach.

Recovery only calls the speaker over Bluetooth. The independent idle repair
path can reset a lost pairing when the speaker already has power.
"""
import threading
import time

from slot_link import read_json

from .arms import write_json
from .bluetooth import SETTLE_SECONDS

PAGE_SECONDS = 20
OFF_SECONDS = 4
BOOT_SECONDS = 15
HOLD_SECONDS = 60
BETWEEN_AUTO_REPAIRS = 3600


class Ended(Exception):
    """The play being rescued was stopped, or a newer one took its place."""


def _whole(value, usual):
    return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0 else usual


class Rescue:
    """One speaker's. `alert(severity, event, message)` tells a person."""

    def __init__(self, speaker, switches, arms, bluetooth, log, alert, clock=time.time, wait=time.sleep):
        self._speaker, self._switches, self._arms = speaker, switches, arms
        self._bluetooth, self._log_event, self._alert, self._clock, self._wait = bluetooth, log, alert, clock, wait
        self._busy, self._cast = threading.Lock(), None
        self._unpaired = speaker.folder / '.cast_unbonded'          # a pairing was removed and none has replaced it
        self._told = speaker.folder / '.cast_unbonded_alerted'

    def _log(self, event, **details):
        self._log_event(self._speaker.who, event, **details)

    @property
    def _entity(self):
        return self._speaker.device.get('ha_entity_id')

    # When

    def check(self):
        """Every few seconds: does a shared speaker's play need help?"""
        speaker = self._speaker
        connected = self._bluetooth.is_connected(speaker.address)
        if connected:
            self._clear_mark()
        arm = self._arms.read(speaker.slot)
        # Until wake_until it may still come by itself, and without its light it cannot come at all.
        if connected is not False or not speaker.is_shared or not arm \
                or self._clock() < (arm.get('wake_until') or 0):
            return
        self._begin(self._hold if arm.get('played') is True else self._reach, self._arms.cast_id(arm))

    def dropped(self, cast: str) -> None:
        """The speaker went away in the middle of a play."""
        self._begin(self._hold, cast)

    def is_busy(self):
        return self._busy.locked()

    def _begin(self, work, cast):
        if not self._speaker.light_pending(cast) and self._busy.acquire(blocking=False):
            threading.Thread(target=self._run, args=(work, cast), daemon=True, name=f'rescue-{self._speaker.slot}').start()

    def _run(self, work, cast: str) -> None:
        try:
            self._cast = cast
            arm = self._arms.read(self._speaker.slot)
            if not arm or self._arms.cast_id(arm) != cast:
                raise Ended
            work(arm)
        except Ended:
            self._log('cast.reconnect_stopped')
        except Exception as problem:  # it must show in the log; the next check tries again
            self._log('hub.task_failed', task='rescue', reason=repr(problem))
        finally:
            self._busy.release()

    # The play being rescued

    def _still_mine(self):
        if not self._arms.is_current(self._speaker.slot, self._cast):
            raise Ended

    def _verify(self):
        self._still_mine()
        if not self._speaker.check_light(self._cast):
            raise Ended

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
        self._verify()
        since = self._clock()
        self._bluetooth.call_back(self._speaker.address)
        linked = self._linked_within(seconds)
        self._verify()
        self._step('page', 'ok' if linked else 'fail', since)
        return linked

    def _end(self, reason):
        self._still_mine()
        self._log('cast.ended', reason=reason)
        self._speaker.end(only=self._cast, reason=reason)

    # The work

    def _reach(self, arm):
        """A play whose speaker has not come."""
        self._arms.progress(self._speaker.slot, self._cast, 'connecting')
        if self._call(PAGE_SECONDS):
            return
        self._still_mine()
        source = str(arm.get('source') or '')
        if source.startswith('scheduled:'):  # an alarm that never sounds is worth more than a warning
            self._alert('critical', 'scheduled_fail', f"{self._speaker.name}: scheduled {source.removeprefix('scheduled:')} "
                        'did not connect after Bluetooth call')
        else:
            self._alert('warning', 'cast_connect_fail', f'{self._speaker.name}: did not connect after Bluetooth call')
        self._end('no_connect')

    def _hold(self, _arm):
        """A play whose speaker dropped. When it returns, it goes on where it was."""
        seconds = _whole(self._speaker.device.get('cast_reconnect_sec'), HOLD_SECONDS)
        self._log('cast.hold', hold_sec=seconds)
        if not self._call(seconds):
            self._end('no_reconnect')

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
                    f'{self._speaker.name}: unpaired after a failed re-pair; press Fix on the hub to pair it again')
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
            adapter, refused = self._may_repair(adapter, why)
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
                # Finish replacing the removed bond without cycling a new play's light.
                if self._arms.is_armed(self._speaker.slot):
                    break
                self._switches.set(self._entity, False)
                self._wait(off)
                self._switches.set(self._entity, True)
            self._wait(boot)
            self._log('bt.auto_repair', result='ok' if self._pair(adapter) else 'fail', adapter=adapter)
            self._keep_away(0)
        finally:
            self._busy.release()

    def _may_repair(self, adapter, why):
        """(the adapter to use, why not)"""
        speaker = self._speaker
        if speaker.device.get('auto_repair') is not True or not self._entity:
            return None, 'not_enabled'
        if self._arms.is_armed(speaker.slot):
            return None, 'cast_owns'
        # An outage request can arrive after the public cast that wanted the link ended.
        if speaker.is_shared and why == 'outage':
            return None, 'cast_ended'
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
        # Reading power and looking up the adapter can both block while a play arrives.
        if self._arms.is_armed(speaker.slot):
            return None, 'cast_owns'
        return (adapter, None) if adapter else (None, 'no_adapter')

    def _last_adapter(self):
        try:
            return (self._speaker.folder / '.last_adapter').read_text().strip()
        except OSError:
            return ''
