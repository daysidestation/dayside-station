#!/usr/bin/env python3
"""The whole hub, running: a small station, a real mpv with its sound off, and commands from outside.

Bluetooth, the sound service and slot_link.py are stand-ins, so this never touches this machine's own.
"""
from datetime import datetime, timezone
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
from hub.program import Hub, Settings  # noqa: E402

REAL = shutil.which('mpv')
RED, GREY, WHITE, LAMP = 'AA:00:00:00:00:01', 'AA:00:00:00:00:05', 'AA:00:00:00:00:07', 'switch.lamp'


def tone(seconds):
    out = io.BytesIO()
    with wave.open(out, 'wb') as sound:
        sound.setparams((1, 2, 8000, 0, 'NONE', None))
        sound.writeframes(b'\0\0' * 8000 * seconds)
    return out.getvalue()


class Station(BaseHTTPRequestHandler):
    changed = datetime.now(timezone.utc).isoformat()
    restarting = False
    queues, light, media, alerts = {}, 'off', b'', []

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
        if self.restarting and '/ha/state/' not in path:
            self._send(b'', 502)
        elif path.startswith('/media/'):
            self._send(self.media)
        elif '/ha/state/' in path:
            self._send(json.dumps({'state': Station.light, 'lastChanged': Station.changed}).encode())
        elif (names := self.queues.get(path.rpartition('/')[2])) is not None:
            self._send(json.dumps({'items': [{'contentId': f'plex:{n}', 'mediaUrl': f'/media/{n}', 'title': n} for n in names]}).encode())
        else:
            self._send(b'', 404)

    do_HEAD = do_GET

    def do_POST(self):
        said = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if said.get('domain') == 'switch':
            state = 'on' if said['service'] == 'turn_on' else 'off'
            if state != Station.light:
                Station.light, Station.changed = state, datetime.now(timezone.utc).isoformat()
        elif said.get('domain') == 'notify':
            self.alerts.append(said['data']['message'])
        self._send(b'{"ok":true}')


class Bluetooth:
    """A shared speaker has power, and so connects, while its lamp is on."""

    def __init__(self):
        self.near, self.called, self.grey_link = set(), [], None

    def is_connected(self, address):
        if address == GREY and self.grey_link is not None:
            return self.grey_link
        return Station.light == 'on' if address == GREY else address in self.near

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
        self.near.discard(address)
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


class Settling(unittest.TestCase):
    def test_only_a_real_change_counts(self):
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder)
            settings = Settings(base)

            def write(text):
                new = base / 'new'
                new.write_text(text)
                new.replace(base / 'devices.yml')
                return settings.load()
            good = json.dumps({'devices': [{'slot': 1, 'mac': RED, 'color': 'red', 'name': 'red', 'queue': '100'}]})
            self.assertTrue(write(good))
            self.assertFalse(write(good))
            self.assertFalse(write('devices: []'))
            self.assertTrue(settings.problem)
            self.assertEqual('100', settings()['devices'][0]['queue'])
            self.assertFalse(write(good))
            self.assertEqual('', settings.problem)
            self.assertTrue(write(good.replace('100', '200')))


@unittest.skipUnless(REAL, 'needs mpv')
class Running(unittest.TestCase):
    SESSION, SECONDS = 18000, 40

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        Station.media = tone(self.SECONDS)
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
                {'slot': 5, 'mac': GREY, 'color': 'grey', 'name': 'grey', 'class': 'public', 'ha_entity_id': LAMP},
                {'slot': 7, 'mac': WHITE, 'color': 'white', 'name': 'white', 'class': 'private', 'queue': '100',
                 'wind_down': {'fallback_queue': '200', 'max_session_seconds': self.SESSION, 'reconnect_seconds': 120}}]}))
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
        self.bluetooth.near.add(RED)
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

        self.bluetooth.near.discard(RED)
        self.until(lambda: not red.pid and not self.arm(1), 'a drop ends the player and the play')
        self.bluetooth.near.add(RED)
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

    def test_restart_during_playback(self):
        self.say('cmd', 'play', 'grey', '200')
        self.playing(5, '4', 2)
        grey = self.hub.speakers[5]
        self.bluetooth.grey_link = True  # power checks must stand on their own
        self.until(lambda: (self.arm(5) or {}).get('played'), 'playlist settled')
        original_pid = grey.player.pid
        before = grey.player.remote.position()
        Station.restarting = True
        self.addCleanup(setattr, Station, 'restarting', False)
        grey.refresh()
        self.assertIn('api_down', (grey.folder / 'events.jsonl').read_text())
        grey.watch_light()
        self.until(lambda: (grey.player.remote.position() or 0) > before, 'cached playback advances')
        self.assertEqual(original_pid, grey.player.pid)
        Station.restarting = False
        grey.refresh()
        self.assertEqual(original_pid, grey.player.pid)
        self.assertEqual(['4', '5'], self.held(5))
        Station.light = 'unknown'
        grey.watch_light()
        self.until(lambda: not grey.player.pid and not self.arm(5), 'unknown power stops playback')
        Station.light = 'on'
        grey.refresh()
        grey.look()
        self.assertFalse(grey.player.pid)
        self.assertIsNone(self.arm(5))

    def test_requested_item_first(self):
        blocked, release = threading.Event(), threading.Event()
        get = self.hub.cache.get

        def hold(key, *args, **kwargs):
            if key == '4':
                blocked.set()
                release.wait(40)
            return get(key, *args, **kwargs)

        self.hub.cache.get = hold
        try:
            self.say('cmd', 'play', 'grey', '200', '--start', 'plex:5', '--dispatch-id', 'selected')
            self.assertTrue(blocked.wait(20))
            self.playing(5, '5', 1)
        finally:
            release.set()
        self.playing(5, '5', 2)
        self.say('cmd', 'play', 'grey', '100', '--start', 'plex:9', '--dispatch-id', 'missing')
        self.until(lambda: self.arm(5).get('dispatch_progress', {}).get('phase') == 'failed', 'missing item failed')
        self.assertEqual('5', self.hub.speakers[5].player.remote.track())
        self.assertEqual('200', self.arm(5)['previous_queue'])
        self.hub.speakers[5].refresh()
        self.assertEqual('5', self.hub.speakers[5].player.remote.track())
        self.assertEqual(['4', '5'], self.held(5))

    def test_failed_replacement(self):
        self.say('cmd', 'play', 'grey', '200', '--dispatch-id', 'old')
        self.playing(5, '4', 2)
        grey = self.hub.speakers[5]
        Station.changed = datetime.now(timezone.utc).isoformat()
        self.say('cmd', 'play', 'grey', '100', '--start', 'plex:9', '--dispatch-id', 'new')
        self.until(lambda: (self.arm(5) or {}).get('dispatch_progress', {}).get('phase') == 'failed', 'failed replacement')
        self.assertFalse(grey.player.pid)

    def test_light_off_requires_new_play(self):
        self.say('cmd', 'play', 'grey', '200')
        self.playing(5, '4', 2)
        grey = self.hub.speakers[5]
        self.bluetooth.grey_link = True
        Station.light = 'off'
        self.until(lambda: not grey.player.pid and not self.arm(5), 'stop before Bluetooth drops')
        self.bluetooth.grey_link = False
        grey.left()
        Station.changed = datetime.now(timezone.utc).isoformat()
        Station.light = 'on'
        self.bluetooth.grey_link = True
        grey.came()
        grey.look()
        self.hub.rescues[5].check()
        self.assertIsNone(self.arm(5))
        self.assertFalse(grey.player.pid)
        events = grey.folder / 'events.jsonl'

        def playback():
            records = [json.loads(line) for line in events.read_text().splitlines()]
            return [record.get('reason', record['evt']) for record in records
                    if record['evt'] in ('mpv.start', 'cast.ended')]

        self.assertEqual(['mpv.start', 'light_off'], playback())
        self.say('cmd', 'play', 'grey', '200')
        self.playing(5, '4', 2)
        self.assertEqual(['mpv.start', 'light_off', 'mpv.start'], playback())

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
        self.bluetooth.near.add(RED)
        self.playing(1, '1', 3)
        self.until(lambda: self.hub.speakers[1].player.remote.position() > 1, 'a second has played')
        self.finish()
        saved = json.loads((self.base / 'slots' / '1' / 'state.json').read_text())
        self.assertEqual('1', saved['track_id'])
        self.assertGreater(float(saved['position']), 1)
        self.assertFalse((self.base / '.hub.sock').exists())
        self.assertEqual('', subprocess.run(['pgrep', '-f', f'input-ipc-server={self.base}/'], capture_output=True, text=True,
                                            check=False).stdout)


@unittest.skipUnless(REAL, 'needs mpv')
class WindingDown(Running):
    """A sleep headband: its queue once, then nothing, or its second queue when somebody skips past the end."""

    def session(self):
        return json.loads((self.base / 'slots' / '7' / 'session.json').read_text())

    def begin(self):
        self.bluetooth.near.add(WHITE)
        self.playing(7, '1', 3)
        return self.hub.speakers[7].player

    def test_skipping_past_the_end_shuffles_the_second_queue(self):
        white = self.begin()
        first, deadline = white.pid, self.session()['deadline']
        for track in ('2', '3'):
            self.say('cmd', 'next', 'white')
            self.playing(7, track, 3)
        self.say('cmd', 'next', 'white')
        self.until(lambda: sorted(self.held(7)) == ['4', '5'] and white.remote.get('pause') is False
                   and (white.remote.position() or 0) > 0, 'the second queue plays')
        self.assertEqual((first, 'inf'), (white.pid, white.remote.get('loop-playlist')))
        self.assertEqual(('fallback', deadline), (self.session()['phase'], self.session()['deadline']))
        before = white.remote.track()
        self.say('cmd', 'next', 'white')
        self.until(lambda: white.remote.track() not in (None, before), 'skipping goes on')

    def test_a_player_from_an_older_session_ends(self):
        white = self.begin()
        first, path = white.pid, self.base / 'slots' / '7' / 'session.json'
        path.write_text(json.dumps(self.session() | {'session_id': 'newer'}))
        self.until(lambda: white.pid != first, 'the old player is gone')


class ShortNight(WindingDown):
    SESSION = 6

    def test_time_runs_out_even_while_paused(self):
        white = self.begin()
        self.say('cmd', 'pause', 'white')
        self.until(lambda: not white.pid, 'the session ends', 15)
        self.assertEqual(('ended', 'max_duration'), (self.session()['phase'], self.session()['reason']))
        self.until(lambda: WHITE not in self.bluetooth.near, 'the headband is let go')


class ShortQueue(WindingDown):
    SECONDS = 2

    def begin(self):
        self.bluetooth.near.add(WHITE)
        self.until(lambda: self.hub.speakers[7].player.pid, 'it plays')
        return self.hub.speakers[7].player

    def test_the_end_of_the_queue_is_the_end(self):
        white = self.begin()
        self.until(lambda: self.session()['phase'] == 'ended', 'the queue ends')
        self.assertEqual('natural_end', self.session()['reason'])
        self.until(lambda: not white.pid and WHITE not in self.bluetooth.near, 'the headband is let go')


# Each kind of night runs its own tests only.
for night in (WindingDown, ShortNight, ShortQueue):
    for name in dir(night):
        if name.startswith('test_') and name not in vars(night):
            setattr(night, name, None)


if __name__ == '__main__':
    unittest.main()
