"""Overrides: a play or a scheduled wake that stands in for a speaker's own queue.

One file per speaker (slots/<N>/.armed.json). Every change happens under one lock,
so a stop can never be undone by a change that read the file before the stop.
"""
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import tempfile
import time
import uuid

DEFAULT_MINUTES = 120
PLAY_WAKE_SECONDS = 20


def write_json(path, value):
    """Replace a file in one step. The temporary name is private, so writers never share one."""
    handle, temporary = tempfile.mkstemp(prefix=path.name + '.', dir=path.parent)
    try:
        with os.fdopen(handle, 'w') as out:
            json.dump(value, out)
        os.chmod(temporary, 0o644)
        os.replace(temporary, path)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


def _seconds(value):
    return float(value) if re.fullmatch(r'[0-9]+([.][0-9]+)?', str(value)) else None


class Arms:
    def __init__(self, base, clock=time.time):
        self._slots, self._clock = Path(base) / 'slots', clock

    def path(self, slot):
        return self._slots / str(slot) / '.armed.json'

    @contextmanager
    def _locked(self, slot):
        folder = self.path(slot).parent
        folder.mkdir(parents=True, exist_ok=True)
        with (folder / '.armed.lock').open('w') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield self.path(slot)

    def is_armed(self, slot):
        return self.path(slot).is_file()

    def read(self, slot):
        """The override, or None. An unreadable file still counts as armed (is_armed)."""
        try:
            arm = json.loads(self.path(slot).read_text())
        except (OSError, ValueError):
            return None
        return arm if isinstance(arm, dict) else None

    def arm(self, slot, queue, *, volume=None, minutes=None, source='', lit_by_play=False,
            wake_seconds=PLAY_WAKE_SECONDS, shuffle=None, start='', start_seconds=None,
            volume_explicit=False, dispatch_id='', previous_queue=None):
        now = int(self._clock())
        minutes = minutes if isinstance(minutes, int) and minutes > 0 else None
        arm = {
            'queue': queue, 'volume': volume, 'volume_explicit': bool(volume_explicit),
            'duration_min': minutes, 'source': source, 'armed_at': now,
            'expires_at': now + (minutes or DEFAULT_MINUTES) * 60, 'played': False,
            'lit_by_play': bool(lit_by_play), 'cast_id': f'{now}-{uuid.uuid4().hex[:12]}',
            'wake_until': now + wake_seconds,
        }
        if shuffle is not None:
            arm['shuffle'] = bool(shuffle)
        if start:
            arm['start'] = start
        if (seek := _seconds(start_seconds)) is not None:
            arm['start_seconds'] = seek
        if dispatch_id:
            arm['dispatch_id'] = dispatch_id
            arm['dispatch_began'] = time.monotonic()
            if previous_queue:
                arm['previous_queue'] = previous_queue
        with self._locked(slot) as path:
            # A new play wants the speaker back, so an earlier hand-back no longer stands.
            (path.parent / '.released').unlink(missing_ok=True)
            arm.update(self._carried_light(self.read(slot), now))
            write_json(path, arm)
        return arm

    @staticmethod
    def _carried_light(previous, now):
        """The light is on, or coming on, for the play this one replaces: keep that claim."""
        if not previous or previous.get('lit_by_play') is not True:
            return {}
        if previous.get('expires_at') is not None and previous['expires_at'] < now:
            return {}
        pending = previous.get('light_pending_at')
        return {'lit_by_play': True, **({'light_pending': True, 'light_pending_at': pending} if pending else {})}

    def update(self, slot, change):
        """Apply `change(arm)` to the override if there still is one. False when there is not."""
        with self._locked(slot) as path:
            if (arm := self.read(slot)) is None:
                return False
            write_json(path, change(arm))
            return True

    def update_cast(self, slot, cast_id, change):
        """As update, only while the override is still this one."""
        with self._locked(slot) as path:
            arm = self.read(slot)
            if arm is None or self.cast_id(arm) != cast_id:
                return False
            write_json(path, change(arm))
            return True

    def is_current(self, slot, cast_id):
        """Whether this is still what stands there. No id means that nothing should."""
        arm = self.read(slot)
        return (self.cast_id(arm) if arm else None) == cast_id

    def mark_played(self, slot, cast_id):
        """It reached the player once, so from now on only its end time or a stop clears it."""
        arm = self.read(slot)
        if not arm or arm.get('played') is True:
            return
        self.update_cast(slot, cast_id, lambda now: now if now.get('dispatch_id') else {**now, 'played': True})

    def progress(self, slot, cast_id, phase, pid=None, first_entry=None):
        """How far a play got, for a sender that gave it an id and waits for the answer."""
        def change(arm):
            # Keep failed selections terminal even when there is no waiting sender.
            if phase == 'failed' and (arm.get('start') or 'start_seconds' in arm):
                arm.pop('start_seconds', None)
            elif not arm.get('dispatch_id') or phase == 'connecting' and arm.get('dispatch_progress'):
                return arm
            loaded = {'pid': pid, 'first_entry': first_entry} if phase in ('checking', 'loaded') else {}
            return {**arm, 'dispatch_progress': {'phase': phase, **loaded}, **({'played': True} if phase == 'loaded' else {})}
        if cast_id:
            self.update_cast(slot, cast_id, change)

    @staticmethod
    def cast_id(arm):
        return arm.get('cast_id') or str(arm.get('armed_at'))

    def is_expired(self, slot):
        """Only the clock ends an override: a dropped link never does. No end time, no expiry."""
        end = (self.read(slot) or {}).get('expires_at')
        return end is not None and int(self._clock()) > end

    def take(self, slot, only=None):
        """Remove the override and return it, in one step. `only` spares any but that one."""
        with self._locked(slot) as path:
            arm = self.read(slot)
            if only and not (arm and self.cast_id(arm) == only):
                return None
            path.unlink(missing_ok=True)
            return arm
