#!/usr/bin/env python3
"""Getting back a missing speaker, on a clock that jumps. No Bluetooth, light or player."""
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from hub.arms import Arms  # noqa: E402
from hub.bluetooth import Speakers  # noqa: E402
from hub.light import Light  # noqa: E402
from hub.rescue import Rescue  # noqa: E402

LAMP = 'switch.lamp'


class World:
    """The light, the speaker and the clock. `when` holds what else happens: ('link', 3) on the third look."""

    def __init__(self):
        self.time, self.light, self.did, self.when, self.looks = 1_000_000, 'on', [], {}, 0
        self.linked, self.pairs, self.adapter, self.steady = lambda: False, True, 'hci1', True

    def happen(self, *what):
        if action := self.when.pop(what, None):
            action()

    # the clock
    def clock(self):
        return self.time

    def wait(self, seconds):
        self.time += seconds
        self.happen('wait', seconds)

    # the light
    def state(self, entity):
        return self.light

    def set(self, entity, on, tries=3):
        self.light = 'on' if on else 'off'
        self.did.append(self.light)
        self.happen(self.light)
        return True

    # Bluetooth
    def is_connected(self, address):
        self.looks += 1
        self.happen('link', self.looks)
        return self.linked()

    def holds(self, address, seconds):
        self.time += seconds
        return self.steady

    def call_back(self, address):
        self.did.append('call')

    def find(self, address):
        return True, {'adapter': self.adapter} if self.adapter else None

    def forget(self, adapter, address):
        self.did.append(f'forget {adapter}')
        self.happen('forget')

    def pair(self, adapter, address):
        self.did.append(f'pair {adapter}' + ('' if self.light == 'on' else ' without power'))
        return self.pairs


class Speaker:
    """What Rescue uses of the real one."""

    def __init__(self, base, arms, light, device):
        self.slot, self.who, self.device, self.address = 5, '5', device, 'AA'
        self.folder, self._arms, self._light, self.ended, self.name = base / 'slots' / '5', arms, light, [], 'Bedroom'
        self.folder.mkdir(parents=True)

    @property
    def is_shared(self):
        return self.device.get('class') == 'public'

    def end(self, only=None, keep_light=False, reason=''):
        arm = self._arms.take(5, only)
        if arm:
            self.ended.append(reason)
            self._light.put_back(self.device, arm.get('lit_by_play') is True, keep_light, reason)


class Case(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(temporary.cleanup)
        base, self.world, self.events, self.alerts = Path(temporary.name), World(), [], []
        self.device = {'slot': 5, 'mac': 'AA', 'label': 'Bedroom', 'class': 'public', 'ha_entity_id': LAMP}
        world = self.world
        self.arms = Arms(base, world.clock)
        light = Light(5, world, self.arms, self.log, world.clock, world.wait)
        self.speaker = Speaker(base, self.arms, light, self.device)
        self.rescue = Rescue(self.speaker, light, world, self.arms, world, self.log,
                             lambda *words: self.alerts.append(words), world.clock, world.wait)

    def log(self, who, event, **details):
        self.events.append((event, details))

    def steps(self):
        return [(d['step'], d['result']) for name, d in self.events if name == 'cast.reconnect']

    def play(self, played=False, lit=True, **more):
        self.arms.arm(5, '100', lit_by_play=lit, wake_seconds=0, source=more.pop('source', 'api'))
        self.arms.update(5, lambda arm: {**arm, 'played': played, **more})

    def stop(self):
        self.speaker.end(reason='stop')

    def run_check(self):
        self.rescue.check()
        for job in threading.enumerate():
            if job.name == 'rescue-5':
                job.join(10)

    def went(self, *did):
        self.assertEqual(list(did), self.world.did)

    def powered(self):
        return [did for did in self.world.did if did in ('on', 'off')]


class NotComing(Case):
    def test_a_call_is_enough(self):
        self.play()
        self.world.when['link', 3] = lambda: setattr(self.world, 'linked', lambda: True)
        self.run_check()
        self.went('call')
        self.assertEqual([('page', 'ok')], self.steps())
        self.assertTrue(self.arms.is_armed(5))

    def test_switching_its_power_brings_it(self):
        self.play()
        self.world.linked = lambda: 'on' in self.world.did
        self.run_check()
        self.went('call', 'off', 'on', 'call')
        self.assertEqual(1, self.arms.read(5)['cast_power_cycles'])
        self.assertEqual([], self.alerts)

    def test_when_nothing_helps_it_is_told_once_and_ends(self):
        self.play()
        self.run_check()
        self.went('call', 'off', 'on', 'call', 'forget hci1', 'off', 'on', 'pair hci1', 'off')
        self.assertEqual([('page', 'fail'), ('power_cycle', 'fail'), ('repair', 'fail')], self.steps())
        self.assertEqual(1, len(self.alerts))
        self.assertEqual('cast_connect_fail', self.alerts[0][1])
        self.assertIn('Bedroom', self.alerts[0][2])
        self.assertFalse(self.arms.is_armed(5))
        self.assertFalse(self.rescue._unpaired.exists())
        link = json.loads((self.speaker.folder / '.link.json').read_text())
        self.assertEqual((0, 0), (link['hold_until'], link['next_at']))

    def test_somebody_elses_light_is_never_touched(self):
        for state, lit in (('on', False), (None, False)):
            with self.subTest(state):
                self.world.did.clear()
                self.world.light = state
                self.play(lit=lit)
                self.run_check()
                self.went('call')
                self.assertFalse(self.arms.is_armed(5))

    def test_an_unreadable_light_is_not_switched_to_and_fro(self):
        self.world.light = None
        self.play()
        self.run_check()
        self.went('call', 'off')  # only the end of the play switches it off

    def test_a_light_switched_off_by_hand_ends_the_play(self):
        self.play()
        self.world.when['link', 2] = lambda: setattr(self.world, 'light', 'off')
        self.run_check()
        self.went('call')
        self.assertEqual((['light_off'], []), (self.speaker.ended, self.alerts))

    def test_a_restart_does_not_repeat_what_was_done(self):
        self.play(cast_power_cycles=1, cast_repairs=1)
        self.run_check()
        self.went('call', 'off')

    def test_an_alarm_that_cannot_sound_is_critical(self):
        self.play(source='scheduled:morning')
        self.run_check()
        self.assertEqual(('critical', 'scheduled_fail'), self.alerts[0][:2])
        self.assertIn('morning', self.alerts[0][2])

    def test_a_weak_connection_cannot_stretch_the_wait(self):
        self.play()
        self.rescue._cast = self.arms.cast_id(self.arms.read(5))
        self.world.linked, self.world.steady = lambda: True, False
        before = self.world.time
        self.assertFalse(self.rescue._linked_within(20))
        self.assertLessEqual(self.world.time - before, 21)


class Overtaken(Case):
    def test_a_stop_while_calling(self):
        self.play()
        self.world.when['link', 3] = lambda: self.arms.take(5)
        self.run_check()
        self.went('call')
        self.assertEqual(([], []), (self.speaker.ended, self.alerts))

    def test_a_stop_while_the_power_is_off_leaves_it_off(self):
        self.play()
        self.world.when['wait', 4] = self.stop
        self.run_check()
        self.assertEqual((['off', 'off'], 'off'), (self.powered(), self.world.light))

    def test_a_stop_as_the_power_returns(self):
        self.play()
        self.world.when['on',] = lambda: self.arms.take(5)
        self.run_check()
        self.assertEqual((['off', 'on', 'off'], 'off'), (self.powered(), self.world.light))

    def test_a_newer_play_while_the_power_is_off_gets_it_back(self):
        self.play()
        self.world.when['wait', 4] = self.play
        self.run_check()
        self.assertEqual(('on', [], True), (self.world.light, self.speaker.ended, self.arms.is_armed(5)))

    def test_a_stopped_play_still_finishes_the_pairing(self):
        for moment in (('forget',), ('wait', 4), ('wait', 15)):
            with self.subTest(moment):
                self.world.did.clear()
                self.world.light = 'on'
                self.play(cast_power_cycles=1)
                self.world.when[moment] = self.stop
                self.run_check()
                self.assertIn('pair hci1', self.world.did)
                self.assertEqual(('off', []), (self.world.light, self.alerts))

    def test_a_light_switched_on_after_the_stop_stays_on(self):
        self.play(cast_power_cycles=1)
        self.world.when['wait', 4] = lambda: (self.stop(), setattr(self.world, 'light', 'on'))
        self.run_check()
        self.assertEqual((['off', 'off'], 'on'), (self.powered(), self.world.light))

    def test_a_newer_play_during_the_pairing(self):
        for moment in (('forget',), ('wait', 4)):
            with self.subTest(moment):
                self.world.did.clear()
                self.play(cast_power_cycles=1)
                self.world.when[moment] = self.play
                self.run_check()
                self.assertIn('pair hci1', self.world.did)
                self.assertEqual(('on', [], []), (self.world.light, self.speaker.ended, self.alerts))

    def test_a_stop_at_the_very_last_look_is_no_failure(self):
        self.play(lit=False)
        end = self.world.time + 20
        self.world.linked = lambda: self.world.time >= end and self.arms.take(5) and False
        self.run_check()
        self.assertEqual([], self.alerts)

    def test_ending_spares_a_play_that_arrives_just_then(self):
        self.play(lit=False)
        keep = self.log
        self.rescue._log_event = lambda who, event, **more: (keep(who, event, **more), event == 'cast.ended' and self.play())
        self.run_check()
        self.assertTrue(self.arms.is_armed(5))


class Dropped(Case):
    def test_it_is_called_for_a_while_then_power_cycled_then_given_up(self):
        self.device['cast_reconnect_sec'] = 45
        self.play(played=True)
        self.run_check()
        self.went('call', 'off', 'on', 'call', 'off')
        self.assertEqual(['no_reconnect'], self.speaker.ended)
        self.assertEqual(45, next(d['took_sec'] for n, d in self.events if n == 'cast.reconnect'))

    def test_when_it_returns_the_play_stands(self):
        self.play(played=True)
        self.world.when['link', 9] = lambda: setattr(self.world, 'linked', lambda: True)
        self.run_check()
        self.went('call')
        self.assertTrue(self.arms.is_armed(5))

    def test_its_light_was_switched_off(self):
        self.world.light = 'off'
        self.play(played=True)
        self.run_check()
        self.went()
        self.assertEqual(['light_off'], self.speaker.ended)


class When(Case):
    def begun(self):
        self.run_check()
        return bool(self.world.did)

    def test_not_before_it_had_time_to_come(self):
        self.arms.arm(5, '100')
        self.assertFalse(self.begun())
        self.world.time += 20
        self.assertTrue(self.begun())

    def test_not_while_its_light_is_coming_on(self):
        self.play(light_pending=True, light_pending_at=self.world.time)
        self.assertFalse(self.begun())
        self.world.time += 91
        self.assertTrue(self.begun())

    def test_not_for_others(self):
        self.assertFalse(self.begun())
        self.play()
        self.world.linked = lambda: None
        self.assertFalse(self.begun())
        self.world.linked = lambda: False
        self.device['class'] = 'private'
        self.assertFalse(self.begun())

    def test_one_at_a_time(self):
        self.play()
        gate = threading.Event()
        self.world.when['link', 2] = lambda: gate.wait(5)
        self.rescue.check()
        while self.world.looks < 2:
            time.sleep(0.01)
        self.rescue.dropped()
        self.rescue.repair()
        self.assertEqual(1, sum(job.name == 'rescue-5' for job in threading.enumerate()))
        gate.set()
        for job in threading.enumerate():
            if job.name == 'rescue-5':
                job.join(10)
        self.assertFalse(self.rescue.is_busy())


class Repair(Case):
    def setUp(self):
        super().setUp()
        self.device.update(auto_repair=True, pair_mode={'cycles': 3, 'off_sec': 2, 'on_sec': 1, 'boot_sec': 9})

    def why(self):
        return next((d.get('why') for n, d in reversed(self.events) if n == 'bt.auto_repair'), None)

    def test_it_uses_the_speakers_own_way(self):
        before = self.world.time
        self.rescue.repair('hci2')
        self.went('forget hci2', 'off', 'on', 'off', 'on', 'off', 'on', 'pair hci2')
        self.assertEqual(17, self.world.time - before)
        self.assertEqual('hci2', self.rescue._last_adapter())
        self.world.did.clear()
        self.rescue.repair('hci2')
        self.assertEqual(('recent', []), (self.why(), self.world.did))
        self.world.time += 3600
        self.rescue.repair('hci2')
        self.assertIn('pair hci2', self.world.did)

    def test_when_not(self):
        self.world.light = 'off'
        self.rescue.repair('hci2')
        self.assertEqual('unpowered', self.why())
        self.world.light = 'on'
        self.play()
        self.rescue.repair('hci2')
        self.assertEqual('cast_owns', self.why())
        self.arms.take(5)
        self.world.adapter = None
        self.rescue.repair()
        self.assertEqual('no_adapter', self.why())
        self.device['auto_repair'] = False
        self.rescue.repair('hci2')
        self.assertEqual('not_enabled', self.why())
        self.went()

    def test_which_adapter(self):
        self.rescue.repair()
        self.assertIn('pair hci1', self.world.did)
        self.world.time += 3600
        self.world.adapter = None
        self.world.did.clear()
        self.rescue.repair()
        self.assertIn('pair hci1', self.world.did)

    def test_a_failure_is_told_once_and_forgotten_when_it_connects(self):
        self.world.pairs = False
        self.rescue.repair('hci2')
        self.rescue.check_unpaired()
        self.assertEqual(['cast_unpaired'], [alert[1] for alert in self.alerts])
        self.world.linked = lambda: True
        self.rescue.check()
        self.assertFalse(self.rescue._unpaired.exists())

    def test_a_pairing_cut_short_by_a_restart_is_told_once(self):
        self.rescue._unpaired.touch()
        self.rescue.check_unpaired()
        self.rescue.check_unpaired()
        self.assertEqual(1, len(self.alerts))


class Pairing(unittest.TestCase):
    """The conversation with bluetoothctl, held with a stand-in."""

    def test_what_is_said_and_what_counts(self):
        with tempfile.TemporaryDirectory() as folder:
            program, said = Path(folder) / 'bluetoothctl', Path(folder) / 'said'
            program.write_text(f'#!/bin/sh\necho "$*" > {said}\ncat >> {said}\n')
            program.chmod(0o755)
            path = os.environ['PATH']
            os.environ['PATH'] = f'{folder}:{path}'
            self.addCleanup(os.environ.__setitem__, 'PATH', path)
            known, calls = [], []

            class Bluez:
                def devices(self):
                    return known

            def call(*words):
                calls.append(words)
                return '{"data": "C0:01"}'
            now = [0]

            def wait(seconds):
                now[0] += seconds
                if now[0] == 20:
                    known.append({'adapter': 'hci2', 'mac': 'AA:01', 'paired': True, 'bonded': True, 'connected': False,
                                  'path': '/org/bluez/hci2/dev_AA_01'})
            speakers = Speakers(Bluez(), call=call, clock=lambda: now[0], wait=wait)
            self.assertTrue(speakers.pair('hci2', 'AA:01'))
            self.assertEqual(['--agent NoInputNoOutput', 'select C0:01', 'default-agent', 'scan on', 'pair AA:01',
                              'trust AA:01', 'scan off', 'connect AA:01', 'quit'], said.read_text().split('\n')[:-1])
            self.assertEqual(20 + 3 + 15, now[0])
            self.assertFalse(speakers.pair('hci3', 'AA:01'))
            speakers.forget('hci2', 'aa:01')
            self.assertEqual('/org/bluez/hci2/dev_AA_01', calls[-1][-1])


if __name__ == '__main__':
    unittest.main()
