#!/usr/bin/env python3
"""The whole hub, running: a small station, a real mpv with its sound off, and commands from outside.

Bluetooth, the sound service and slot_link.py are stand-ins, so this never touches this machine's own.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import wave

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from hub.program import Hub  # noqa: E402

REAL = shutil.which('mpv')
RED, GREY, LAMP = 'AA:00:00:00:00:01', 'AA:00:00:00:00:05', 'switch.lamp'


def tone(seconds):
    out = io.BytesIO()
    with wave.open(out, 'wb') as sound:
        sound.setparams((1, 2, 8000, 0, 'NONE', None))
        sound.writeframes(b'\0\0' * 8000 * seconds)
    return out.getvalue()


class Station(BaseHTTPRequestHandler):
    queues, light, media, alerts = {}, 'off', tone(40), []

    def log_message(self, *_words):
        pass

    def _send(self, body, status=200):
        self.send_response(status)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def do_GET(self):
        path = self.path.partition('?')[0]
        if path.startswith('/media/'):
            self._send(self.media)
        elif '/ha/state/' in path:
            self._send(json.dumps({'state': Station.light}).encode())
        elif (names := self.queues.get(path.rpartition('/')[2])) is not None:
            self._send(json.dumps({'items': [{'contentId': f'plex:{n}', 'mediaUrl': f'/media/{n}', 'title': n} for n in names]}).encode())
        else:
            self._send(b'', 404)

    do_HEAD = do_GET

    def do_POST(self):
        said = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if said.get('domain') == 'switch':
            Station.light = 'on' if said['service'] == 'turn_on' else 'off'
        elif said.get('domain') == 'notify':
            self.alerts.append(said['data']['message'])
        self._send(b'{"ok":true}')


class Bluetooth:
    """A shared speaker has power, and so connects, while its lamp is on."""

    def __init__(self):
        self.red, self.called = False, []

    def is_connected(self, address):
        return self.red if address == RED else Station.light == 'on'

    def find(self, address):
        return True, {'connected': self.is_connected(address), 'adapter': 'hci9', 'path': '/none'}

    def holds(self, address, seconds=0):
        return self.is_connected(address)

    def call_back(self, address):
        self.called.append(address)

    def shows_media(self, address):
        return False

    def wait_for_buttons(self, address):
        return None

    def let_go(self, address):
        self.red = False
        return True


class Sound:
    def wait_for_output(self, address):
        return 'auto'

    def graph(self):
        return ''

    def started(self, address):
        pass

    def failed(self, address, who, name):
        pass


class Quiet(Hub):
    def _keep_keeper(self):
        pass


@unittest.skipUnless(REAL, 'needs mpv')
class Running(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        Station.queues, Station.light = {'100': ['1', '2', '3'], '200': ['4', '5']}, 'off'
        Station.alerts.clear()
        server = ThreadingHTTPServer(('127.0.0.1', 0), Station)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        (self.base / 'devices.yml').write_text(json.dumps({
            'dayside_station': {'base_url': f'http://127.0.0.1:{server.server_port}'},
            'devices': [
                {'slot': 1, 'mac': RED, 'color': 'red', 'name': 'red', 'class': 'private', 'queue': '100', 'volume': {'default': 40, 'max': 60}},
                {'slot': 5, 'mac': GREY, 'color': 'grey', 'name': 'grey', 'class': 'public', 'ha_entity_id': LAMP}]}))
        program = self.base / 'player'
        program.write_text(f'#!/bin/sh\nexec {REAL} "$@" --no-config --ao=null --audio-device=auto\n')
        program.chmod(0o755)
        self.bluetooth = Bluetooth()
        self.hub = Quiet(self.base, environment={}, bluetooth=self.bluetooth, sound=Sound())
        for speaker in self.hub.speakers.values():
            speaker.player.PROGRAM = str(program)
        self.running = threading.Thread(target=self._run)
        self.running.start()
        self.addCleanup(self.finish)
        self.until(lambda: (self.base / '.hub.sock').exists(), 'the hub is up')

    def _run(self):
        from hub import program
        keep, program.signal.signal = program.signal.signal, lambda *_: None  # only the main thread may
        try:
            self.hub.run()
        finally:
            program.signal.signal = keep

    def finish(self):
        self.hub.stop()
        self.running.join(20)

    def until(self, true, what, seconds=30):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if true():
                return
            time.sleep(0.05)
        history = [line for path in self.base.glob('slots/*/events.jsonl') for line in path.read_text().split('\n')]
        self.fail(f'waited in vain: {what}\n' + '\n'.join(history[-25:]))

    def say(self, *words):
        done = subprocess.run([sys.executable, str(HERE.parent / 'playback_hub.py'), '--base', str(self.base), *words],
                              capture_output=True, text=True, timeout=60, check=False)
        self.assertEqual(0, done.returncode, done.stderr)
        return json.loads(done.stdout) if done.stdout else None

    def held(self, slot):
        entries = self.hub.speakers[slot].player.remote.get('playlist') or []
        return [Path(entry['filename']).stem for entry in entries]

    def playing(self, slot, track, count):
        player = self.hub.speakers[slot].player
        self.until(lambda: player.remote.track() == track and (player.remote.position() or 0) > 0 and len(self.held(slot)) == count,
                   f'speaker {slot} plays {track} of {count}')

    def arm(self, slot):
        return self.hub.arms.read(slot)

    def test_a_headband_through_its_day(self):
        self.bluetooth.red = True
        self.playing(1, '1', 3)
        red = self.hub.speakers[1].player
        self.assertEqual(40, red.remote.get('volume'))

        first = red.pid
        self.assertEqual(['red'], self.say('cmd', 'play', 'red', '200', '--volume', '90', '--start', 'plex:5')['applied'])
        self.playing(1, '5', 2)
        self.assertEqual((first, 60), (red.pid, red.remote.get('volume')))
        self.until(lambda: self.arm(1)['played'], 'the play is marked as played')

        self.say('cmd', 'pause', 'red')
        self.assertIs(True, red.remote.get('pause'))
        self.say('cmd', 'pause', 'red')

        Station.queues['200'] = ['6', '4', '5']
        before = red.remote.position()
        self.hub.speakers[1].refresh()
        self.until(lambda: self.held(1) == ['6', '4', '5'], 'the changed queue arrives')
        self.assertEqual('5', red.remote.track())
        self.assertGreaterEqual(red.remote.position(), before)

        self.bluetooth.red = False
        self.until(lambda: not red.pid and not self.arm(1), 'a drop ends the player and the play')
        self.bluetooth.red = True
        self.playing(1, '1', 3)

    def test_a_shared_speaker_from_its_light_to_its_light(self):
        self.assertEqual('not_playing', self.say('cmd', 'next', 'grey')['skipped'][0]['reason'])
        self.say('cmd', 'play', 'grey', '200', '--dispatch-id', 'abc')
        self.playing(5, '4', 2)
        self.assertEqual('on', Station.light)
        self.until(lambda: self.arm(5).get('dispatch_progress', {}).get('phase') == 'loaded', 'the sender can see it loaded')
        self.say('cmd', 'stop', 'grey')
        self.assertIsNone(self.arm(5))
        self.until(lambda: Station.light == 'off' and not self.hub.speakers[5].player.pid, 'the light goes off again')

    def test_from_outside(self):
        self.hub.settings()['alerts'] = {'on_test': 'notify', 'channels': {'ha_notify': {'service': 'notify.phone'}}}
        self.say('alert', 'warning', 'test', 'hello there')
        self.until(lambda: Station.alerts == ['[warning] hello there'], 'the alert arrives')
        done = subprocess.run([sys.executable, str(HERE.parent / 'playback_hub.py'), '--base', str(self.base), 'cmd', 'play', 'red',
                               'watchlist:../x'], capture_output=True, text=True, timeout=60, check=False)
        self.assertEqual((1, 'invalid watchlist id\n'), (done.returncode, done.stderr))
        self.hub._report()
        report = [json.loads(line) for line in (self.base / 'telemetry' / 'spool.jsonl').read_text().split('\n')[:-1]] \
            if (self.base / 'telemetry' / 'spool.jsonl').exists() else []
        self.assertTrue(any(line['event'] == 'playback-hub.window' and line['data']['s1_color'] == 'red' for line in report))

    def test_stopping_the_hub_keeps_the_place(self):
        self.bluetooth.red = True
        self.playing(1, '1', 3)
        self.until(lambda: self.hub.speakers[1].player.remote.position() > 1, 'a second has played')
        self.finish()
        saved = json.loads((self.base / 'slots' / '1' / 'state.json').read_text())
        self.assertEqual('1', saved['track_id'])
        self.assertGreater(float(saved['position']), 1)
        self.assertFalse((self.base / '.hub.sock').exists())
        self.assertEqual('', subprocess.run(['pgrep', '-f', f'input-ipc-server={self.base}/'], capture_output=True, text=True,
                                            check=False).stdout)


if __name__ == '__main__':
    unittest.main()
