#!/usr/bin/env python3
"""The new player's view of its speakers. No Bluetooth or sound service is touched."""
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from hub.bluetooth import Speakers, Watch, read_change  # noqa: E402
from hub.sound import AGAIN_SECONDS, HUB_AGAIN_SECONDS, Sound  # noqa: E402

A, B = '02:00:00:00:00:0A', '02:00:00:00:00:0B'


def path(address, adapter='hci1'):
    return f"/org/bluez/{adapter}/dev_{address.replace(':', '_')}"


class FakeBlueZ:
    def __init__(self):
        self.known, self.working, self.calls, self.gate = {}, True, [], threading.Event()

    def add(self, address, adapter='hci1', *, paired=True, connected=False):
        self.known[path(address, adapter)] = {'path': path(address, adapter), 'adapter': adapter, 'mac': address,
                                              'paired': paired, 'bonded': paired, 'connected': connected}

    def devices(self):
        if not self.working:
            raise OSError('no answer')
        return list(self.known.values())

    def connect(self, where, timeout):
        self.calls.append(where)
        self.gate.wait(5)
        return True, ''


class Case(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder, self.events, self.alerts, self.now = Path(temporary.name), [], [], 1000.0
        self.bluez = FakeBlueZ()

    def log(self, who, event, **details):
        self.events.append((event, details))

    def tick(self, seconds):
        self.now += seconds

    def speakers(self, **options):
        return Speakers(self.bluez, clock=lambda: self.now, wait=self.tick, **options)

    def until(self, ready):
        for _ in range(300):
            if ready():
                return
            time.sleep(0.01)
        self.fail('it never happened')


class Seen(Case):
    def test_the_adapter_it_is_paired_with_counts(self):
        self.bluez.add(A, 'hci0', paired=False)
        self.bluez.add(A, 'hci4')
        self.assertEqual('hci4', self.speakers().find(A)[1]['adapter'])

    def test_no_answer_is_not_the_same_as_gone(self):
        self.bluez.add(A, connected=True)
        speakers = self.speakers()
        self.assertIs(True, speakers.is_connected(A.lower()))
        self.assertIs(False, speakers.is_connected(B))
        self.bluez.working = False
        self.assertIsNone(speakers.is_connected(A))

    def test_a_connection_that_drops_at_once_does_not_hold(self):
        self.bluez.add(A, connected=True)
        self.assertTrue(self.speakers().holds(A))
        self.assertGreaterEqual(self.now, 1004)

        def drop(seconds):
            self.now += seconds
            self.bluez.add(A, connected=self.now < 1100)
        self.now = 1098
        self.assertFalse(Speakers(self.bluez, clock=lambda: self.now, wait=drop).holds(A))

    def test_one_call_back_at_a_time(self):
        self.bluez.add(A)
        speakers = self.speakers()
        self.assertTrue(speakers.call_back(A))
        self.assertFalse(speakers.call_back(A))
        self.assertFalse(speakers.call_back(B), 'unknown to Bluetooth')
        self.bluez.gate.set()
        self.until(lambda: speakers.call_back(A))
        self.until(lambda: len(self.bluez.calls) == 2)

    def test_the_buttons_of_the_right_speaker(self):
        self.bluez.add(A, 'hci1', connected=True)
        for number, (name, on) in enumerate((('Keyboard', 'aa:aa'), ('Same (AVRCP)', 'bb:bb'), ('Same (AVRCP)', 'aa:aa'))):
            device = self.folder / f'event{number}' / 'device'
            device.mkdir(parents=True)
            (device / 'name').write_text(name + '\n')
            (device / 'phys').write_text(on + '\n')
        asked = []

        def call(*words):
            asked.append(words)
            return json.dumps({'type': 's', 'data': 'AA:AA'})
        self.assertEqual('/dev/input/event2', self.speakers(call=call, inputs=self.folder).buttons(A))
        self.assertEqual('/org/bluez/hci1', asked[0][2])
        self.assertIsNone(self.speakers(call=lambda *_: None, inputs=self.folder).wait_for_buttons(A))


class Changes(Case):
    def test_reading_the_monitor(self):
        said = (path(A) + ": org.freedesktop.DBus.Properties.PropertiesChanged ('org.bluez.Device1', "
                "{'Connected': <%s>}, @as [])")
        self.assertEqual((A, True), read_change(said % 'true'))
        self.assertEqual((A, False), read_change(said % 'false'))
        for other in (said.replace('Connected', 'ServicesResolved') % 'true', '', 'Monitoring signals',
                      path(A) + "/player0: x ('org.bluez.MediaPlayer1', {'Connected': <true>}, @as [])"):
            self.assertIsNone(read_change(other), other)

    def watch(self, came, left=lambda _address: None):
        watch = Watch(self.speakers(), [A, B], came, left, self.log)
        watch.COMMAND = ('sleep', '30')
        self.addCleanup(watch.stop)
        return watch

    def test_each_change_is_told_once_and_in_order(self):
        told = []
        self.bluez.add(A, connected=True)
        watch = self.watch(lambda a: told.append(('came', a)), lambda a: told.append(('left', a)))
        watch.start()
        self.until(lambda: told == [('came', A)])
        watch.note(A, True)
        watch.ask()
        watch.note(A, False)
        self.until(lambda: len(told) == 2)
        watch.note('02:00:00:00:00:FF', True)
        watch.note(B.lower(), True)
        self.until(lambda: len(told) == 3)
        self.assertEqual([('came', A), ('left', A), ('came', B)], told)
        self.bluez.working = False
        watch.ask()
        time.sleep(0.05)
        self.assertEqual(3, len(told), 'no answer changes nothing')

    def test_a_slow_or_failing_speaker_does_not_hold_up_another(self):
        go_on, told = threading.Event(), []
        self.addCleanup(go_on.set)

        def came(address):
            if address == A:
                go_on.wait(5)
                raise ValueError('broken')
            told.append(address)
        watch = self.watch(came, told.append)
        watch.start()
        watch.note(A, True)
        watch.note(B, True)
        self.until(lambda: told == [B])
        watch.note(A, False)
        go_on.set()
        self.until(lambda: told == [B, A])
        self.assertIn('bt.handler_failed', [event for event, _ in self.events])

    def test_a_lost_monitor_is_started_again_and_catches_up(self):
        told = []
        watch = self.watch(told.append)
        watch.COMMAND = ('true',)
        watch._stopping.wait = lambda _seconds: time.sleep(0.02) or False
        watch.start()
        self.bluez.add(A, connected=True)
        self.until(lambda: told == [A])


class Outputs(Case):
    def setUp(self):
        super().setUp()
        self.devices, self.ran, self.heals = {A}, [], False
        self.sound = Sound(self.folder, self.log, lambda *said: self.alerts.append(said), run=self.run_it,
                           clock=lambda: self.now, wait=self.tick)

    def run_it(self, *words, seconds):
        self.ran.append(words)
        if words[0] == 'systemctl' and self.heals:
            self.devices.add(B)
        listed = ''.join(f"  'pipewire/bluez_output.{a.replace(':', '_')}.1' (x)\n" for a in sorted(self.devices))
        return True, listed if words[0] == 'mpv' else ''

    def restarts(self, what='wireplumber.service'):
        return sum(what in words for words in self.ran)

    def misses(self, times=1):
        for _ in range(times):
            self.now += 5
            self.sound.failed(B, 'test')

    def test_an_output_is_never_guessed(self):
        self.assertEqual('pipewire/bluez_output.02_00_00_00_00_0A.1', self.sound.wait_for_output(A.lower()))
        self.assertIsNone(self.sound.wait_for_output(B))
        self.assertEqual(1012, self.now)

    def test_the_sound_service_restarts_after_three_failures(self):
        self.heals = True
        self.misses(2)
        self.assertEqual(0, self.restarts())
        self.misses()
        self.assertEqual(1, self.restarts())
        self.assertEqual([], self.alerts)

    def test_far_apart_or_unrelated_failures_do_not_add_up(self):
        for _ in range(5):
            self.misses()
            self.now += 200
        self.misses(2)
        self.sound.started(B)
        self.misses(2)
        for _ in range(9):
            self.sound.failed(A, 'test')
        self.assertEqual(0, self.restarts())

    def test_when_restarts_do_not_help_the_hub_restarts_once_in_half_an_hour(self):
        start = self.now
        while self.now < start + HUB_AGAIN_SECONDS - 60:
            self.misses()
        self.assertLessEqual(self.restarts(), HUB_AGAIN_SECONDS // AGAIN_SECONDS + 1)
        self.assertGreater(self.restarts(), 3)
        self.assertEqual(1, self.restarts('playback-hub.service'))
        self.assertEqual(self.restarts(), len(self.alerts))


if __name__ == '__main__':
    unittest.main()
