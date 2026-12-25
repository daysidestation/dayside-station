"""Plays that start by the clock, and plays that end by it."""
from datetime import datetime, timedelta
import json
from pathlib import Path
import time

from . import selection
from .arms import write_json

WAKE_SECONDS = 60       # a speaker whose light just came on gets this long to come by itself
MISSED_MINUTES = 6
STUCK_SECONDS = 300


class Schedule:
    """`now()` is the local date and time; `clock()` counts seconds."""

    def __init__(self, base, settings, speakers, rescues, arms, bluetooth, log, alert, now, clock=time.time):
        self._path, self._settings, self._speakers, self._rescues = Path(base) / '.scheduled-state.json', settings, speakers, rescues
        self._arms, self._bluetooth, self._log, self._alert, self._now, self._clock = arms, bluetooth, log, alert, now, clock

    def _state(self):
        try:
            state = json.loads(self._path.read_text())
        except (OSError, ValueError):
            return {}
        return state if isinstance(state, dict) else {}

    def _today(self):
        return self._now().strftime('%Y-%m-%d')

    def _due(self):
        """Today's entries that have not started yet."""
        state = self._state()
        for entry in self._settings().get('scheduled') or []:
            name = entry.get('id')
            if name and entry.get('time') and selection.day_matches(entry.get('days') or 'all', self._now()) \
                    and (state.get(name) or {}).get('last_fired_date') != self._today():
                yield entry

    def _done(self, name, stop_at=None):
        """Written before the play begins, so that a restart never starts it twice."""
        write_json(self._path, {**self._state(), name: {'last_fired_date': self._today(), **({'auto_stop_at': stop_at} if stop_at else {})}})

    def _speaker(self, color):
        return next((s for s in self._speakers.values() if s.device.get('color') == color), None)

    # Every half minute

    def tick(self):
        for entry in list(self._due()):
            if selection.in_fire_window(entry['time'], self._now()):
                self._fire(entry)
        for name, facts in self._state().items():
            if isinstance(facts, dict) and facts.get('auto_stop_at') and facts['auto_stop_at'] <= self._clock():
                self._stop(name, facts)

    def _fire(self, entry):
        name, minutes, volume = entry['id'], entry.get('duration_min'), entry.get('volume')
        speaker = self._speaker(entry.get('target'))
        if not speaker or not entry.get('queue'):
            self._done(name)
            self._alert('critical', 'scheduled_fail', f"scheduled {name}: no speaker called {entry.get('target')}, or nothing to play")
            return
        self._done(name, int(self._clock()) + minutes * 60 if minutes else None)
        cast = speaker.cast(str(entry['queue']), volume=volume, minutes=minutes, source=f'scheduled:{name}',
                            wake_seconds=WAKE_SECONDS if speaker.is_shared else 0)
        self._log(speaker.who, 'schedule.fired', id=name)
        speaker.in_background(self._deliver, speaker, name, cast)

    def _deliver(self, speaker, name, cast):
        if speaker.deliver(cast) == 'failed' and self._bluetooth.is_connected(speaker.address) is not True:
            self._alert('critical', 'ha_call_fail', f'scheduled {name}: the light that powers {speaker.name} could not be switched on')
            speaker.end(only=cast, reason='light_failed')

    def _stop(self, name, facts):
        """Its time is up. A play that somebody asked for since then goes on."""
        write_json(self._path, {**self._state(), name: {key: value for key, value in facts.items() if key != 'auto_stop_at'}})
        entry = next((e for e in self._settings().get('scheduled') or [] if e.get('id') == name), {})
        speaker = self._speaker(entry.get('target'))
        arm = self._arms.read(speaker.slot) if speaker else None
        if arm and arm.get('source') == f'scheduled:{name}':
            self._log(speaker.who, 'schedule.stopped', id=name)
            speaker.end(only=self._arms.cast_id(arm), reason='auto_stop')

    # Every five minutes

    def check(self):
        for entry in list(self._due()):
            try:
                planned = datetime.combine(self._now(), datetime.strptime(str(entry['time']), '%H:%M').time())
            except ValueError:
                continue
            if self._now() - planned > timedelta(minutes=MISSED_MINUTES):
                self._done(entry['id'])
                self._alert('critical', 'scheduled_fail', f"missed scheduled {entry['id']} ({entry['time']}): it never started today")
        for speaker in self._speakers.values():
            self._check_play(speaker)
            if rescue := self._rescues.get(speaker.slot):
                rescue.check_unpaired()

    def _check_play(self, speaker):
        """Only the clock ends a play. A speaker that is away for a moment never does."""
        arm = self._arms.read(speaker.slot)
        if arm is None:
            if self._arms.is_armed(speaker.slot):
                self._log(speaker.who, 'override.unreadable')
                self._arms.take(speaker.slot)
            return
        cast, age = self._arms.cast_id(arm), int(self._clock()) - (arm.get('armed_at') or 0)
        if self._arms.is_expired(speaker.slot):
            self._log(speaker.who, 'override.expired', age_min=age // 60)
            if speaker.is_shared:
                speaker.end(only=cast, reason='expired')
            else:
                speaker.disarm(cast)
            return
        rescue = self._rescues.get(speaker.slot)
        if arm.get('played') is True or age <= STUCK_SECONDS or rescue and rescue.is_busy() \
                or self._bluetooth.is_connected(speaker.address) is not False:
            return
        self._alert('warning', 'scheduled_fail', f'{speaker.name}: asked to play {age // 60} minutes ago, but it never connected')
        speaker.end(only=cast, reason='never_connected')
