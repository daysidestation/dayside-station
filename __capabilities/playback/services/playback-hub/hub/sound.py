"""The machine's sound service: finding a speaker's output, and restarting the service when outputs go missing."""
import json
from pathlib import Path
import subprocess
import threading
import time

from .arms import write_json

FAILURES = 3            # starts in a row with no output before the sound service is restarted
STREAK_SECONDS = 120
AGAIN_SECONDS = 300     # between restarts, for all speakers together
VERIFY_SECONDS = 8
HUB_AFTER = 2           # restarts in a row that did not help before the hub restarts itself
HUB_AGAIN_SECONDS = 1800


def _run(*words, seconds):
    """(whether it worked, what it printed)"""
    try:
        done = subprocess.run(words, capture_output=True, text=True, timeout=seconds, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return False, ''
    return done.returncode == 0, done.stdout


class Sound:
    """`alert(level, kind, message)` tells the household."""

    def __init__(self, base, log, alert, *, service='playback-hub.service', run=_run, clock=time.time, wait=time.sleep):
        self._state, self._log, self._alert, self._service = Path(base) / '.audio-stack.json', log, alert, service
        self._run, self._clock, self._wait = run, clock, wait
        self._streaks, self._busy = {}, threading.Lock()

    def graph(self):
        """Which streams feed which outputs."""
        return self._run('pw-link', '-l', seconds=4)[1]

    def output(self, address):
        """The name of the speaker's output for the player, or None while it has none."""
        listed, name = self._run('mpv', '--audio-device=help', seconds=4)[1], f"bluez_output.{address.upper().replace(':', '_')}.1"
        return next((device for device in (f'pipewire/{name}', f'pulse/{name}') if f"'{device}'" in listed), None)

    def wait_for_output(self, address, seconds=12):
        """A speaker's output appears a few seconds after it connects. Playing without it would come out elsewhere."""
        for _ in range(seconds):
            if device := self.output(address):
                return device
            self._wait(1)
        return self.output(address)

    def started(self, address):
        self._streaks.pop(address, None)

    def failed(self, address, who, name=None):
        """A connected speaker's player did not start. After several with no output, restart the sound service."""
        if self.output(address):
            self._streaks.pop(address, None)
            self._log(who, 'audio.start_failed', reason='sink_present')
            return
        now = self._clock()
        count, first = self._streaks.get(address, (0, now))
        count, first = (1, now) if now - first > STREAK_SECONDS else (count + 1, first)
        self._streaks[address] = count, first
        self._log(who, 'audio.start_failed', reason='missing_sink', failures=count)
        if count >= FAILURES and self._busy.acquire(blocking=False):
            try:
                self._restart(address, who, count, name or who)
            finally:
                self._busy.release()

    def _read(self):
        try:
            state = json.loads(self._state.read_text())
        except (OSError, ValueError):
            return {}
        return state if isinstance(state, dict) else {}

    def _restart(self, address, who, failures, name):
        now, state = self._clock(), self._read()
        if now - state.get('restarted_at', float('-inf')) < AGAIN_SECONDS:
            return
        tries = state.get('tries', 0) + 1
        state |= {'restarted_at': now, 'tries': tries}
        write_json(self._state, state)
        self._log(who, 'audio.stack_recovery', action='restart', reason='missing_sink', failures=failures, attempt=tries)
        worked, _ = self._run('systemctl', '--user', 'restart', 'wireplumber.service', 'pipewire-pulse.service', 'pipewire.service',
                              seconds=20)
        if worked and self.wait_for_output(address, VERIFY_SECONDS):
            self._log(who, 'audio.stack_recovered', action='restart', attempts=tries)
            write_json(self._state, state | {'tries': 0})
            self._streaks.pop(address, None)
            return
        self._log(who, 'audio.stack_recovery_failed', action='verify' if worked else 'restart', attempts=tries)
        self._alert('warning', 'audio_stack_recovery', f'{name} is connected but still has no sound output after the sound service '
                                                       f'was restarted (attempt {tries}).')
        if tries >= HUB_AFTER and now - state.get('hub_restarted_at', float('-inf')) >= HUB_AGAIN_SECONDS:
            write_json(self._state, state | {'hub_restarted_at': now})
            self._log(who, 'hub.self_recovery', action='restart', reason='audio_stack_unrecovered', attempts=tries)
            self._run('systemctl', '--user', 'restart', self._service, seconds=20)
