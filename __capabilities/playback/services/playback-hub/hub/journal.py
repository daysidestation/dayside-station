"""What the hub writes down: a line for the service log, one for the speaker's own history, and one
that telemetry_ship.py sends to the household's log store. And alerts, which people may be sent."""
from datetime import datetime
import json
from pathlib import Path
import sys
import threading

HISTORY_BYTES = 5 * 1024 * 1024
LONGEST = 500


def _text(value):
    words = '' if value is None else str(value).lower() if isinstance(value, bool) else str(value)
    words = ''.join(letter if letter.isprintable() else ' ' for letter in words)
    return words if len(words) <= LONGEST else words[:LONGEST] + '...'


class Journal:
    """`settings()` gives the hub's settings; `send(service, message)` notifies through Home Assistant."""

    def __init__(self, base, settings, send=lambda service, message: False, out=None):
        self._base, self._settings, self._send, self._out = Path(base), settings, send, out or sys.stderr
        self._turn = threading.Lock()

    def log(self, who, event, **details):
        """`who` is a speaker's number, or the part of the hub that speaks."""
        details = {key: _text(value) for key, value in details.items()}
        failed = any(word in event for word in ('fail', 'error', 'unpaired', 'exit_immediate')) \
            or details.get('result') in ('fail', 'failed', 'error')
        self._write(str(who), event, 'warn' if failed else 'info', details)

    def _write(self, who, event, level, details):
        now = datetime.now().astimezone().isoformat(timespec='seconds')
        slot = who if who.isdigit() else ''
        with self._turn:
            words = ' '.join(f'{key}={value}' for key, value in details.items())
            print(f'[{now[11:19]}] [{who}] {event} {words}'.rstrip(), file=self._out, flush=True)
            try:
                if slot:
                    self._add(self._base / 'slots' / slot / 'events.jsonl', {'ts': now, 'evt': event, 'slot': int(slot), **details}, HISTORY_BYTES)
                self._add(self._base / 'telemetry' / 'spool.jsonl', {
                    'event': f'playback-hub.{event}', 'level': level, 'ts': now, 'data': {**details, **({'slot': slot} if slot else {})},
                    'context': {'app': 'playback-hub', 'component': f'slot-{slot}' if slot else who, **self._speaker(slot)}})
            except OSError as problem:  # a full disk must not stop the music
                print(f'[{now[11:19]}] [journal] not written: {problem}', file=self._out, flush=True)

    def _speaker(self, slot):
        if not slot:
            return {}
        device = next((d for d in self._settings().get('devices', []) if str(d.get('slot')) == slot), {})
        names = {'slot': slot, 'color': device.get('color'), 'label': device.get('label') or device.get('name')}
        return {key: value for key, value in names.items() if value}

    @staticmethod
    def _add(path, value, limit=None):
        path.parent.mkdir(parents=True, exist_ok=True)
        if limit and path.exists() and path.stat().st_size > limit:
            path.replace(path.with_name(path.name + '.1'))
        with path.open('a') as out:  # one write per line, so that other programs can add theirs
            out.write(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n')

    def alert(self, severity, kind, message):
        """Something a person should know. The settings decide which kinds are sent to a phone."""
        level = {'critical': 'error', 'error': 'error', 'warning': 'warn'}.get(severity, 'info')
        self._write('alert', f'alert.{kind}', level, {'severity': severity, 'message': _text(message)})
        alerts = self._settings().get('alerts') or {}
        service = ((alerts.get('channels') or {}).get('ha_notify') or {}).get('service')
        if alerts.get(f'on_{kind}') != 'notify' or not service:
            return

        def send():
            if not self._send(service.removeprefix('notify.'), f'[{severity}] {message}'):
                self.log('alert', 'alert.send_failed', kind=kind)
        threading.Thread(target=send, daemon=True, name=f'alert-{kind}').start()
