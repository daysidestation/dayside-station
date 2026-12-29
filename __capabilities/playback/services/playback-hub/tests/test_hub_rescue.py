#!/usr/bin/env python3
"""Getting back a missing speaker, on a clock that jumps. No Bluetooth, light or player."""
from unittest.mock import patch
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
    changed = '2026-12-28T15:00:00Z'

    def snapshot(self, entity):
        return self.light, self.changed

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

    pending = None

    def light_pending(self, cast):
        return self.pending == cast

    def check_light(self, cast):
        if not self.device.get('ha_entity_id'):
            return True
        result = self._light.verify(LAMP, cast)
        if result not in ('ok', 'ended'):
            self.end(only=cast, keep_light=True, reason='light_' + result)
        return result == 'ok'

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
        self.rescue = Rescue(self.speaker, world, self.arms, world, self.log,
                             lambda *words: self.alerts.append(words), world.clock, world.wait)

    def log(self, who, event, **details):
        self.events.append((event, details))

    def steps(self):
        return [(d['step'], d['result']) for name, d in self.events if name == 'cast.reconnect']

    def play(self, played=False, lit=True, **more):
        self.arms.arm(5, '100', lit_by_play=lit, wake_seconds=0, source=more.pop('source', 'api'))
        self.arms.update(5, lambda arm: {**arm, 'played': played, 'light_on_since': self.world.changed, **more})

    def stop(self):
        self.speaker.end(reason='stop')

    def run_check(self):
        self.rescue.check()
        for job in threading.enumerate():
            if job.name == 'rescue-5':
                job.join(10)

    def went(self, *did):
        self.assertEqual(list(did), self.world.did)


class NotComing(Case):
    def test_a_call_is_enough(self):
        self.play()
        self.world.when['link', 3] = lambda: setattr(self.world, 'linked', lambda: True)
        self.run_check()
        self.went('call')
        self.assertEqual([('page', 'ok')], self.steps())
        self.assertTrue(self.arms.is_armed(5))

    def test_verified_first_connection_timeout(self):
        self.play(played=False, lit=False)
        self.run_check()
        self.went('call')
        self.assertEqual(['no_connect'], self.speaker.ended)

    def test_when_nothing_helps_it_is_told_once_and_ends(self):
        self.play()
        self.run_check()
        self.run_check()
        self.went('call', 'off')
        self.assertEqual([('page', 'fail')], self.steps())
        self.assertEqual(1, len(self.alerts))
        self.assertEqual('cast_connect_fail', self.alerts[0][1])
        self.assertIn('Bedroom', self.alerts[0][2])
        self.assertFalse(self.arms.is_armed(5))

    def test_unreadable_before_call(self):
        self.play()
        self.world.light = None
        self.run_check()
        self.went()
        self.assertEqual(['light_unknown'], self.speaker.ended)

    def test_a_light_switched_off_by_hand_ends_the_play(self):
        self.play()
        self.world.when['link', 2] = lambda: setattr(self.world, 'light', 'off')
        self.run_check()
        self.went('call')
        self.assertEqual((['light_off'], []), (self.speaker.ended, self.alerts))

    def test_retry_after_bluetooth_error_checks_power_again(self):
        self.play()
        with patch.object(self.world, 'call_back', side_effect=OSError):
            self.run_check()
        self.assertTrue(self.arms.is_armed(5))
        self.world.changed = '2026-12-28T15:01:00Z'
        self.run_check()
        self.went()
        self.assertEqual(['light_changed'], self.speaker.ended)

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

    def test_stop_during_call_restores_light_once(self):
        self.play()
        self.world.when['link', 3] = self.stop
        self.run_check()
        self.went('call', 'off')
        self.assertEqual(['stop'], self.speaker.ended)

    def test_replacement_during_call(self):
        self.play()
        self.world.when['link', 3] = self.play
        self.run_check()
        self.went('call')
        self.assertTrue(self.arms.is_armed(5))
        self.assertEqual([], self.alerts)

    def test_replacement_before_worker_runs(self):
        self.play()
        start = threading.Thread.start
        def replace_then_start(thread):
            self.play()
            start(thread)
        with patch.object(threading.Thread, 'start', replace_then_start):
            self.run_check()
        self.went()
        self.assertTrue(self.arms.is_armed(5))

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
    def test_unknown_at_drop_ends_request(self):
        self.play(played=True)
        self.world.light = None
        self.run_check()
        self.went()
        self.assertEqual(['light_unknown'], self.speaker.ended)

    def test_off_during_hold_cannot_trigger_power_cycle(self):
        self.play(played=True)
        self.world.when['link', 3] = lambda: setattr(self.world, 'light', 'off')
        self.run_check()
        self.went('call')
        self.assertEqual(['light_off'], self.speaker.ended)

    def test_changed_on_successful_reconnect(self):
        self.play(played=True)
        def reconnect():
            self.world.changed = '2026-12-28T15:02:00Z'
            self.world.linked = lambda: True
        self.world.when['link', 3] = reconnect
        self.run_check()
        self.went('call')
        self.assertEqual(['light_changed'], self.speaker.ended)

    def test_without_switch(self):
        del self.device['ha_entity_id']
        self.play(played=True)
        self.world.light = None
        self.run_check()
        self.went('call')
        self.assertEqual(['no_reconnect'], self.speaker.ended)

    def test_powered_drop_times_out_without_cycling(self):
        self.device['cast_reconnect_sec'] = 45
        self.play(played=True, lit=False)
        self.run_check()
        self.went('call')
        self.assertEqual(['no_reconnect'], self.speaker.ended)
        self.assertFalse(self.arms.is_armed(5))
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
        self.play(wake_until=self.world.time + 20)
        self.assertFalse(self.begun())
        self.world.time += 20
        self.assertTrue(self.begun())

    def test_not_while_its_light_is_coming_on(self):
        self.play()
        self.speaker.pending = self.arms.cast_id(self.arms.read(5))
        self.assertFalse(self.begun())
        self.speaker.pending = None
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
        self.rescue.dropped(self.arms.cast_id(self.arms.read(5)))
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

    def test_cast_arrives_during_idle_power_check(self):
        def state(entity):
            self.play()
            return 'on'

        self.world.state = state
        self.rescue.repair('hci2')
        self.went()
        self.assertEqual('cast_owns', self.why())

    def test_cast_arrives_while_removing_pairing(self):
        self.world.when['forget',] = self.play
        self.rescue.repair('hci2')
        self.went('forget hci2', 'pair hci2')
        self.assertTrue(self.arms.is_armed(5))

    def test_delayed_outage_cannot_repair_an_ended_cast(self):
        self.play(lit=False)
        self.stop()
        self.rescue.repair('hci2', 'outage')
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
