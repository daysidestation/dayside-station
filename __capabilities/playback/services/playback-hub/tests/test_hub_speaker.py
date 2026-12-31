#!/usr/bin/env python3
"""Starting and ending a speaker's play, and its light. No player, Bluetooth or network."""
from datetime import datetime
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from hub import speaker as module  # noqa: E402
from hub.arms import Arms  # noqa: E402
from hub.light import Light, Switches  # noqa: E402
from hub.speaker import Services, Speaker  # noqa: E402
from hub.station import Station, Unavailable  # noqa: E402

LAMP = 'switch.lamp'


class Remote:
    def __init__(self, player):
        self.player, self.sent = player, []

    def get(self, name):
        return {'playlist/0/id': 1}.get(name)

    def track(self):
        return '2'

    def set(self, name, value):
        self.sent.append((name, value))
        return True

    def do(self, *command):
        self.sent.append(command)
        return True


class Player:
    def __init__(self, folder):
        self.folder, self.pid, self.did, self.session, self.status = folder, None, [], {}, 0
        self.remote, self.during_settle = Remote(self), lambda: None

    def clear_strays(self):
        self.did.append('clear')

    def spawn(self, output, volume, track, position, **options):
        self.pid, self.plan, self.options = 4242, (output, volume, track, position), options
        self.did.append('spawn')

    def settle(self, entry_ready=None):
        if entry_ready:
            entry_ready(self.pid, self.remote.get('playlist/0/id'))
        self.during_settle()
        if self.status:
            self.pid = None
        return self.status

    def stop(self, at_once=False):
        self.did.append('kill' if at_once else 'stop')
        self.pid = None

    def load(self, place=0):
        self.did.append(f'load {place}')
        return True

    def seek(self, track, seconds, wanted):
        self.did.append(f'seek {track} {seconds}')
        return True

    def update_list(self, carry_on=''):
        self.did.append(f'update {carry_on}')

    def set_repeat(self, mode):
        self.did.append(f'repeat {mode}')
        (self.folder / '.repeat').unlink(missing_ok=True)

    def save_place(self):
        self.did.append('save')

    def drop_bumper(self):
        pass


class Health:
    def __init__(self):
        self.did, self.well = [], True

    def look(self):
        return self.well

    def __getattr__(self, name):
        return lambda *words: self.did.append(name)


class Lists:
    """Writes the list 1,2,3 for any queue."""

    def __init__(self, base):
        self.base, self.asked, self.warm, self.works = base, [], False, True
        self.meanwhile = lambda: None
        self.cancelled = 0
        self.orders, self.reorders = [], True

    def prepare(self, slot, who, url, **options):
        self.asked.append((url, options))
        self.meanwhile()
        if not self.works or not options['wanted']():
            return False
        (self.base / 'slots' / str(slot) / 'playlist.m3u').write_text('#EXTM3U\n/c/1.mp3\n/c/2.mp3\n/c/3.mp3\n')
        return True

    def is_warm(self, slot, url, now):
        return self.warm

    def reorder(self, slot, who, url, **options):
        self.orders.append((url, options))
        return self.reorders

    def finish(self, slot, who, wanted):
        return wanted()

    def cancel(self, slot):
        self.cancelled += 1


class Bluetooth:
    def __init__(self):
        self.connected, self.steady, self.called = True, True, []

    def is_connected(self, address):
        return self.connected

    def holds(self, address):
        return self.steady

    def shows_media(self, address):
        return True

    def wait_for_buttons(self, address):
        return None

    def call_back(self, address):
        self.called.append(address)


class Sound:
    def __init__(self):
        self.output, self.did = 'pipewire/x', []

    def wait_for_output(self, address):
        return self.output

    def started(self, address):
        self.did.append('started')

    def failed(self, address, who, name):
        self.did.append('failed')


class Home:
    """A light, as Home Assistant would answer for it."""

    def __init__(self, state='off'):
        self.now, self.did, self.works, self.before_set = state, [], True, lambda on: None
        self.changed = '2026-12-29T03:30:00+00:00'

    def snapshot(self, entity):
        return self.now, self.changed

    def state(self, entity):
        return self.now

    def set(self, entity, on, tries=3):
        self.before_set(on)
        self.did.append('on' if on else 'off')
        if self.works:
            self.now = 'on' if on else 'off'
        return self.works


class Case(unittest.TestCase):
    DEVICE = {'slot': 1, 'mac': 'AA', 'color': 'red', 'queue': '100', 'volume': {'default': 50, 'min': 10, 'max': 70}}

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(temporary.cleanup)
        self.base, self.events, self.dropped = Path(temporary.name), [], []
        self.device = json.loads(json.dumps(self.DEVICE))
        self.settings = {'devices': [self.device], 'queue_base': 'http://station/q/'}
        self.now, self.time = datetime(2026, 1, 7, 12, 0), 1_000_000
        self.arms, self.home = Arms(self.base, lambda: self.time), Home()
        self.lists, self.bluetooth, self.sound = Lists(self.base), Bluetooth(), Sound()
        self.light = Light(1, self.home, self.arms, self.log, lambda: self.time, lambda _s: None)
        hub = Services(self.base, lambda: self.settings, self.arms, self.lists, None, self.bluetooth, self.sound,
                       self.log, lambda *words: None, lambda: self.now)
        self.speaker = Speaker(1, hub, self.light, dropped=self.dropped.append, clock=lambda: self.time)
        self.player = self.speaker.player = Player(self.speaker.folder)
        self.health = self.speaker.health = Health()
        self.lengths, module._seconds_long = module._seconds_long, lambda path: '300'
        self.addCleanup(lambda: setattr(module, '_seconds_long', self.lengths))
        self.addCleanup(self.settle)

    def settle(self):
        """Wait for what the speaker does in the background."""
        for job in threading.enumerate():
            if job is not threading.current_thread() and job.name.endswith('-1'):
                job.join(5)

    def log(self, who, event, **details):
        self.events.append((event, details))

    def named(self, event):
        return [details for name, details in self.events if name == event]

    def save(self, **place):
        (self.speaker.folder / 'state.json').write_text(json.dumps(place))

    def shared(self):
        self.device.update({'class': 'public', 'ha_entity_id': LAMP, 'queue': None})


class LightStop(Case):
    def setUp(self):
        super().setUp()
        self.shared()
        self.home.now = 'on'
        self.cast = self.speaker.cast('200')
        self.speaker.deliver(self.cast)

    def test_off_while_connected(self):
        self.assertTrue(self.player.pid)
        self.speaker.folder.joinpath('.repeat').write_text('one')
        self.home.now = 'off'
        self.speaker.watch_light()
        self.assertIsNone(self.arms.read(1))
        self.assertFalse(self.player.pid)
        self.assertFalse((self.speaker.folder / '.repeat').exists())
        self.assertEqual([], self.home.did)

    def test_off_on_between_reads(self):
        self.home.changed = '2026-12-29T03:44:05+00:00'  # initial 03:30:00
        self.assertFalse(self.speaker.check_light(self.cast))
        self.assertFalse(self.arms.is_armed(1))

    def test_failed_replacement_cannot_keep_the_previous_power_cycle_playing(self):
        self.home.changed = '2026-12-29T03:44:05Z'
        self.lists.works = False
        self.lists.meanwhile = lambda: self.assertFalse(self.player.pid)
        self.speaker.deliver(self.speaker.cast('300'))
        self.speaker.watch_light()
        self.speaker.look()
        self.assertFalse(self.player.pid)
        self.assertEqual('300', self.arms.read(1)['queue'])

    def test_replacement_stops_previous_player_before_waking_light(self):
        self.home.now = 'off'
        self.home.before_set = lambda on: self.assertFalse(self.player.pid)
        self.speaker.deliver(self.speaker.cast('300'))
        self.assertEqual(['on'], self.home.did)
        self.assertTrue(self.player.pid)

    def test_same_power_cycle_reuses_player_after_superseded_request(self):
        self.speaker.cast('300')
        self.home.changed = '2026-12-28T19:30:00-08:00'
        self.speaker.deliver(self.speaker.cast('400'))
        self.assertIn('load 0', self.player.did)
        self.assertNotIn('kill', self.player.did)

    def test_late_off_cannot_stop_replacement(self):
        old = self.cast
        read = self.home.snapshot
        def delayed(entity):
            self.home.snapshot = read
            self.speaker.deliver(self.speaker.cast('300'))
            return 'off', None
        self.home.snapshot = delayed
        self.assertFalse(self.speaker.check_light(old))
        self.assertEqual('300', self.arms.read(1)['queue'])
        self.assertTrue(self.player.pid)

    def test_no_resume_without_proof(self):
        self.speaker.halt()
        self.home.changed = None
        self.speaker.came()
        self.assertFalse(self.player.pid)
        self.assertIsNone(self.arms.read(1))

    def test_wake_is_reserved_for_delivery(self):
        self.speaker.end()
        self.home.now = 'off'
        cast = self.speaker.cast('300')
        self.speaker.came()
        self.speaker.watch_light()
        self.assertFalse(self.player.pid)
        self.assertTrue(self.speaker.light_pending(cast))
        self.assertEqual('on', self.speaker.deliver(cast))
        self.assertFalse(self.speaker.light_pending(cast))
        self.assertTrue(self.player.pid)
        self.assertEqual(['on'], self.home.did)

    def test_lost_wake_response_cannot_turn_the_light_back_on(self):
        self.home.now = 'off'
        station = Station('https://station', fallback_base='http://fallback')

        def wake(url, method, seconds, body):
            self.assertEqual('POST', method)
            self.home.set(LAMP, json.loads(body)['service'] == 'turn_on')
            if len(self.home.did) == 1:
                self.home.now = 'off'  # the listener switched it back off
            raise TimeoutError('response lost')

        station._open = wake
        station.json = lambda url, seconds: {'state': self.home.now, 'lastChanged': self.home.changed}
        self.settings['dayside_station'] = {'base_url': station.base}
        self.light._switches = Switches(station, lambda: self.settings, wait=lambda seconds: None)
        self.assertEqual('failed', self.speaker.deliver(self.speaker.cast('300')))
        self.assertEqual(['on'], self.home.did)
        self.assertEqual('off', self.home.now)
        self.assertIsNone(self.arms.read(1))
        self.assertFalse(self.player.pid)

    def test_wake_times_out_when_station_keeps_reporting_off(self):
        self.home.now = 'off'
        self.home.snapshot = lambda entity: ('off', None)
        cast = self.speaker.cast('300')
        self.assertEqual('failed', self.speaker.deliver(cast))
        self.assertFalse(self.speaker.light_pending(cast))
        self.assertIsNone(self.arms.read(1))
        self.assertFalse(self.player.pid)

    def test_no_playlist_replacement_after_power_changes(self):
        self.lists.meanwhile = lambda: setattr(self.home, 'now', 'off')
        self.assertEqual('ended', self.speaker.deliver(self.speaker.cast('300')))
        self.assertNotIn('load 0', self.player.did)
        self.assertFalse(self.player.pid)

    def test_same_instant_in_another_zone_then_one_microsecond_later(self):
        self.home.changed = '2026-12-28T19:30:00-08:00'
        self.assertTrue(self.speaker.check_light())
        self.home.changed = '2026-12-29T03:30:00.000001Z'
        self.assertFalse(self.speaker.check_light())
        self.assertEqual(['light_changed'], [event['reason'] for event in self.named('cast.ended')])

    def test_stop_during_reconnect_preparation(self):
        self.speaker.halt()

        def stop_during_prepare():
            self.home.now = 'off'
            self.speaker.watch_light()

        self.lists.meanwhile = stop_during_prepare
        self.speaker.came()
        self.assertFalse(self.player.pid)
        self.assertFalse(self.arms.is_armed(1))

    def test_invalid_timestamp(self):
        self.home.changed = 'yesterday'
        self.speaker.watch_light()
        self.assertFalse(self.player.pid)
        self.assertIsNone(self.arms.read(1))

    def test_saved_arm_without_timestamp_cannot_resume(self):
        self.speaker.halt()
        self.arms.arm(1, '300')
        self.speaker.came()
        self.assertFalse(self.player.pid)
        self.assertIsNone(self.arms.read(1))


class Transfer(Case):
    def check_transfer(self, replacement, succeeds):
        if replacement:
            self.assertTrue(self.speaker.start())
            self.settle()
        self.arms.arm(1, '200', dispatch_id='move', start_seconds=95)
        entered, release = threading.Event(), threading.Event()

        def delayed_seek(*_):
            entered.set()
            return release.wait(3) and succeeds

        self.player.seek = delayed_seek
        worker = threading.Thread(target=self.speaker.play)
        worker.start()
        try:
            self.assertTrue(entered.wait(2))
            arm = self.arms.read(1)
            self.assertFalse(arm['played'])
            self.assertNotIn(arm.get('dispatch_progress', {}).get('phase'), ('loaded', 'checking'))
        finally:
            release.set()
            worker.join(3)
            self.settle()
        arm = self.arms.read(1)
        self.assertEqual('loaded' if succeeds else 'failed', arm['dispatch_progress']['phase'])
        self.assertEqual(succeeds, arm['played'])
        self.assertEqual(succeeds, bool(self.player.pid))

    def test_failed_seek_waits_for_a_new_request(self):
        for replacement in (False, True):
            for dispatch in ('move', ''):
                with self.subTest(replacement=replacement, dispatch=dispatch):
                    self.speaker.end()
                    if replacement:
                        self.assertTrue(self.speaker.start())
                        self.settle()
                    cast = self.speaker.cast('200', dispatch_id=dispatch, start_seconds=95)
                    self.player.seek = lambda *_: False
                    self.speaker.play()
                    self.assertFalse(self.player.pid)
                    del self.player.seek  # another attempt would succeed
                    self.speaker.look()
                    self.speaker.came()
                    self.assertFalse(self.player.pid)
                    self.assertIsNone(self.speaker.plan())
                    arm = self.arms.read(1)
                    self.assertEqual(cast, arm['cast_id'])
                    self.assertNotIn('start_seconds', arm)
                    self.assertFalse(arm['played'])
                    if dispatch:
                        self.assertEqual(dispatch, arm['dispatch_id'])
                        self.assertEqual('failed', arm['dispatch_progress']['phase'])
                    self.speaker.cast('200', start_seconds=95)
                    self.assertTrue(self.speaker.play())
                    self.settle()
                    self.assertTrue(self.arms.read(1)['played'])

    def test_failed_selection_does_not_retry_when_the_list_recovers(self):
        self.speaker.cast('200', start='plex:2')
        self.lists.works = False
        self.assertFalse(self.speaker.play())
        self.lists.works = True
        self.speaker.look()
        self.assertFalse(self.player.pid)

    def test_reconnect_can_retry_a_previously_played_cast(self):
        self.speaker.cast('200', dispatch_id='move', start_seconds=95)
        self.assertTrue(self.speaker.play())
        self.settle()
        self.speaker.halt()
        self.sound.output = None
        self.speaker.came()
        self.assertFalse(self.player.pid)
        self.sound.output = 'pipewire/x'
        self.speaker.look()
        self.assertTrue(self.player.pid)

    def test_initial_seek(self):
        self.check_transfer(False, True)

    def test_replacement_seek(self):
        self.check_transfer(True, True)

    def test_failed_initial_seek(self):
        self.check_transfer(False, False)

    def test_failed_replacement_seek(self):
        self.check_transfer(True, False)


class Starting(Case):
    def test_it_goes_on_where_it_was(self):
        self.save(track=1, position=42.5)
        self.assertTrue(self.speaker.start())
        self.assertEqual(('pipewire/x', 50, 1, '42.5'), self.player.plan)
        self.settle()
        self.assertIn('update yes', self.player.did)
        self.assertEqual(['clear', 'spawn'], self.player.did[:2])

    def test_without_resume_it_begins_again(self):
        self.save(track=1, position=42.5)
        self.device['resume_track'] = False
        self.speaker.start()
        self.assertEqual((1, '0'), self.player.plan[2:])
        self.speaker.halt()
        self.device['resume_queue'] = False
        self.speaker.start()
        self.assertEqual((0, '0'), self.player.plan[2:])

    def test_a_warm_list_is_used_as_it_is(self):
        self.lists.warm = True
        self.speaker.folder.joinpath('playlist.m3u').write_text('/c/1.mp3\n')
        self.assertTrue(self.speaker.start())
        self.settle()
        self.assertEqual([], self.lists.asked)
        self.assertNotIn('update yes', self.player.did)

    def test_a_play_someone_waits_for_never_uses_an_older_list(self):
        self.lists.warm = True
        self.arms.arm(1, '200', dispatch_id='d1')
        self.assertTrue(self.speaker.start())
        self.assertTrue(self.lists.asked[0][1]['fresh'])
        arm = self.arms.read(1)
        self.assertEqual({'phase': 'loaded', 'pid': 4242, 'first_entry': 1}, arm['dispatch_progress'])
        self.assertTrue(arm['played'])

    def test_progress_can_be_observed_before_exit_guard_finishes(self):
        self.arms.arm(1, '200', dispatch_id='B')
        def while_settling():
            arm = self.arms.read(1)
            self.assertFalse(arm['played'])
            self.assertEqual({'phase': 'checking', 'pid': 4242, 'first_entry': 1}, arm['dispatch_progress'])
        self.player.during_settle = while_settling
        self.assertTrue(self.speaker.start())

    def test_a_play_sets_queue_volume_and_first_track(self):
        self.save(track=1, position=42.5)
        self.arms.arm(1, '200', volume=95, start='plex:3', start_seconds=12)
        self.assertTrue(self.speaker.start())
        self.assertEqual(70, self.player.plan[1])
        self.assertEqual((2, '0'), self.player.plan[2:])
        self.settle()
        self.assertIn('seek 3 12.0', self.player.did)
        self.assertNotIn('start_seconds', self.arms.read(1))
        self.assertTrue(self.arms.read(1)['played'])
        self.assertIn('200', self.lists.asked[0][0])

    def test_its_first_track_is_only_for_the_first_time(self):
        self.shared()
        self.speaker.deliver(self.speaker.cast('200', start='3'))
        self.speaker.start()
        self.speaker.halt()
        self.save(track=0, position=9.5, track_id='2')
        self.speaker.start()
        self.assertEqual((1, '9.5'), self.player.plan[2:])

    def test_a_shared_play_goes_on_even_where_resume_is_off(self):
        self.shared()
        self.device.update(resume_queue=False, resume_track=False)
        self.bluetooth.connected = False
        self.speaker.deliver(self.speaker.cast('200'))
        self.bluetooth.connected = True
        self.save(track=2, position=7.5, track_id='3')
        self.speaker.start()
        self.assertEqual((0, '0'), self.player.plan[2:])
        self.speaker.halt()
        self.speaker.start()
        self.assertEqual((2, '7.5'), self.player.plan[2:])

    def test_a_play_someone_waits_for_counts_as_played_only_once_loaded(self):
        cast = self.arms.cast_id(self.arms.arm(1, '200', dispatch_id='d'))
        self.arms.mark_played(1, cast)
        self.assertFalse(self.arms.read(1)['played'])
        self.arms.progress(1, cast, 'loaded', 1, 1)
        self.assertTrue(self.arms.read(1)['played'])

    def test_a_shared_speaker_waits_to_be_asked(self):
        self.shared()
        self.device['queue'] = '100'
        self.assertIsNone(self.speaker.start())
        self.assertEqual([], self.player.did)

    def test_failures_are_told_to_whoever_waits(self):
        for spoil in ('list', 'output', 'player'):
            with self.subTest(spoil):
                self.lists.works, self.sound.output, self.player.status = spoil != 'list', spoil != 'output' and 'pipewire/x', 2 * (spoil == 'player')
                self.arms.arm(1, '200', dispatch_id='d')
                self.assertIs(False, self.speaker.start())
                self.assertEqual('failed', self.arms.read(1)['dispatch_progress']['phase'])
                self.assertIsNone(self.player.pid)

    def test_only_one_start_at_a_time(self):
        self.lists.meanwhile = lambda: time.sleep(0.2)
        jobs = [threading.Thread(target=self.speaker.start) for _ in range(4)]
        for job in jobs:
            job.start()
        for job in jobs:
            job.join()
        self.assertEqual(1, self.player.did.count('spawn'))


class Overtaken(Case):
    def test_a_stop_while_the_list_is_fetched(self):
        self.lists.meanwhile = self.speaker.halt
        self.assertIsNone(self.speaker.start())
        self.assertNotIn('spawn', self.player.did)

    def test_a_stop_while_waiting_for_the_output(self):
        self.sound.wait_for_output = lambda address: self.speaker.halt() or 'pipewire/x'
        self.assertIsNone(self.speaker.start())
        self.assertNotIn('spawn', self.player.did)

    def test_a_stop_from_another_thread_need_not_wait_for_the_start(self):
        stopped = threading.Event()

        def stop():
            job = threading.Thread(target=lambda: (self.speaker.end(), stopped.set()))
            job.start()
            self.assertTrue(stopped.wait(3))
        self.arms.arm(1, '200', dispatch_id='d')
        self.lists.meanwhile = stop
        self.assertIsNone(self.speaker.start())
        self.assertNotIn('spawn', self.player.did)
        self.assertFalse(self.arms.is_armed(1))

    def test_a_newer_play_while_the_list_is_fetched(self):
        self.arms.arm(1, '200', dispatch_id='old')
        self.lists.meanwhile = lambda: self.arms.arm(1, '300', dispatch_id='new')
        self.assertIsNone(self.speaker.start())
        self.assertNotIn('dispatch_progress', self.arms.read(1))
        self.lists.meanwhile = lambda: None
        self.assertTrue(self.speaker.start())
        self.assertIn('300', self.lists.asked[-1][0])

    def test_a_stop_just_after_the_player_began(self):
        self.arms.arm(1, '200')
        self.player.during_settle = self.speaker.end
        self.assertIsNone(self.speaker.start())
        self.assertIsNone(self.player.pid)
        self.assertEqual([], self.health.did)


class Playing(Case):
    def setUp(self):
        super().setUp()
        self.speaker.start()
        self.settle()
        self.player.did.clear()

    def test_a_new_play_replaces_the_list_in_the_same_player(self):
        self.arms.arm(1, '200', volume=30, start='2', start_seconds=5)
        self.assertTrue(self.speaker.play())
        self.settle()
        self.assertEqual('load 1', self.player.did[0])
        self.assertCountEqual(['load 1', 'seek 2 5.0', 'update yes'], self.player.did)
        self.assertIn(('volume', 30), self.player.remote.sent)

    def test_refresh_skips_the_failed_replacement(self):
        self.arms.arm(1, '200', dispatch_id='B')
        self.lists.works = False
        self.assertFalse(self.speaker.play())
        self.lists.changed = lambda *_: self.fail('reconciling an unplayed queue')
        self.speaker.refresh()

    def test_no_volume_asked_leaves_it_alone(self):
        self.arms.arm(1, '200')
        self.speaker.play()
        self.assertNotIn('volume', [sent[0] for sent in self.player.remote.sent])

    def test_a_play_overtaken_while_fetching_changes_nothing(self):
        self.arms.arm(1, '200')
        self.lists.meanwhile = lambda: self.arms.arm(1, '300')
        self.assertIsNone(self.speaker.play())
        self.assertEqual([], self.player.did)

    def test_a_play_for_an_absent_speaker_waits_for_it(self):
        self.arms.arm(1, '200', dispatch_id='d')
        self.bluetooth.connected = False
        self.assertIsNone(self.speaker.play())
        self.assertNotIn('dispatch_progress', self.arms.read(1))


class Ending(Case):
    def test_ending_forgets_the_play_and_its_repeat(self):
        self.arms.arm(1, '200')
        self.speaker.folder.joinpath('.repeat').write_text('one\n')
        self.speaker.start()
        self.speaker.end()
        self.assertFalse(self.arms.is_armed(1))
        self.assertIn('stop', self.player.did)
        self.assertIn('repeat None', self.player.did)
        self.assertEqual([], self.home.did)

    def test_the_light_goes_off_only_when_the_play_switched_it_on(self):
        self.shared()
        for lit in (True, False):
            self.home = self.speaker._light._switches = Home('on')
            self.arms.arm(1, '200', lit_by_play=lit)
            self.speaker.end()
            self.assertEqual(['off'] if lit else [], self.home.did)

    def test_the_answer_need_not_wait_for_the_light(self):
        self.shared()
        self.home.now, slow = 'on', threading.Event()
        self.home.before_set = lambda on: slow.wait(5)
        self.arms.arm(1, '200', lit_by_play=True)
        self.speaker.end(wait=False)
        self.assertEqual([], self.home.did)
        slow.set()
        self.settle()
        self.assertEqual(['off'], self.home.did)


class ComingAndGoing(Case):
    def test_it_plays_when_it_connects(self):
        self.speaker.folder.joinpath('.released').touch()
        self.speaker.came()
        self.assertEqual(4242, self.player.pid)
        self.assertFalse(self.speaker.folder.joinpath('.released').exists())

    def test_a_connection_that_does_not_hold_starts_nothing(self):
        self.bluetooth.steady = False
        self.speaker.came()
        self.assertIsNone(self.player.pid)

    def test_a_drop_kills_before_anything_else(self):
        self.device['schedules'] = [{'start': '11:00', 'end': '13:00', 'queue': '100'}]
        self.speaker.came()
        self.settle()
        self.player.did.clear()
        self.speaker.left()
        self.assertEqual('kill', self.player.did[0])
        self.assertEqual([], self.dropped)

    def test_a_shared_speaker_that_drops_keeps_its_play(self):
        self.shared()
        self.home.now = 'on'
        self.arms.arm(1, '200', lit_by_play=True)
        self.arms.update(1, lambda arm: {**arm, 'light_on_since': self.home.changed})
        self.speaker.came()
        self.speaker.left()
        self.assertEqual([self.arms.cast_id(self.arms.read(1))], self.dropped)
        self.assertTrue(self.arms.is_armed(1))
        self.assertEqual([], self.home.did)

    def test_a_shared_speaker_that_never_played_does_not(self):
        self.shared()
        self.sound.output = None
        self.home.now = 'on'
        self.arms.arm(1, '200', lit_by_play=True)
        self.arms.update(1, lambda arm: {**arm, 'light_on_since': self.home.changed})
        self.speaker.came()
        self.speaker.left()
        self.settle()
        self.assertEqual([], self.dropped)
        self.assertFalse(self.arms.is_armed(1))
        self.assertEqual(['off'], self.home.did)

    def replace_on_disconnect(self):
        self.shared()
        self.home.now = 'on'
        self.speaker.deliver(self.speaker.cast('200'))
        self.speaker.came()
        self.bluetooth.connected = False
        log = self.speaker._log

        def replace(event, **details):
            log(event, **details)
            if event == 'bt.disconnect':
                self.speaker.deliver(self.speaker.cast('300'))

        self.speaker._log = replace
        self.speaker.left()
        self.assertEqual([], self.dropped)
        self.assertIsNotNone(self.arms.read(1))
        self.assertEqual('300', self.arms.read(1)['queue'])
        self.assertFalse(self.player.pid)

    def test_disconnect_does_not_recover_a_replacement(self):
        self.replace_on_disconnect()

    def test_disconnect_before_first_audio_does_not_end_a_replacement(self):
        self.sound.output = None
        self.replace_on_disconnect()

    def test_a_speaker_that_never_came_cannot_leave(self):
        self.arms.arm(1, '200')
        self.speaker.left()
        self.assertTrue(self.arms.is_armed(1))


class Looking(Case):
    def test_it_starts_what_should_be_playing(self):
        self.speaker.look()
        self.assertEqual(4242, self.player.pid)
        self.assertEqual(['started'], self.sound.did)
        self.speaker.look()
        self.assertIn('save', self.player.did)

    def test_a_failed_start_counts_against_the_sound_system(self):
        self.sound.output = None
        self.speaker.look()
        self.assertEqual(['failed'], self.sound.did)

    def test_no_answer_from_bluetooth_changes_nothing(self):
        self.speaker.start()
        self.bluetooth.connected = None
        self.speaker.look()
        self.assertEqual(4242, self.player.pid)

    def test_a_missed_drop_is_noticed(self):
        self.speaker.start()
        self.bluetooth.connected = False
        self.speaker.look()
        self.assertIsNone(self.player.pid)
        self.assertEqual('watchdog_reap', self.named('bt.disconnect')[0]['reason'])

    def test_a_lost_output_gets_time_to_come_back(self):
        self.speaker.start()
        self.health.well = False
        self.speaker.look()
        self.assertIsNone(self.player.pid)
        self.speaker.look()
        self.assertIsNone(self.player.pid)
        self.time += 21
        self.speaker.look()
        self.assertEqual(4242, self.player.pid)

    def test_a_shared_speaker_with_nothing_asked_stays_silent(self):
        self.shared()
        self.speaker.look()
        self.assertIsNone(self.player.pid)
        self.assertEqual([], self.sound.did)


class WindDown(Case):
    def setUp(self):
        super().setUp()
        self.device['wind_down'] = {'fallback_queue': '900', 'max_session_seconds': 18000, 'reconnect_seconds': 120}

    def test_first_queue_once_then_second_for_ever(self):
        self.save(track=2, position=50)
        self.speaker.came()
        self.assertEqual((0, '0'), self.player.plan[2:])
        self.assertEqual('no', self.player.options['loop'])
        session = self.player.session['session_id']
        self.assertIn(session, self.player.options['scripts'][1])
        self.speaker._policy('fallback')
        self.assertTrue(self.speaker.play_fallback(session))
        self.assertIn('900', self.lists.asked[-1][0])
        self.assertTrue(self.lists.asked[-1][1]['shuffle'])
        self.assertIn(('loop-playlist', 'inf'), self.player.remote.sent)
        self.assertEqual('fallback', self.player.session['phase'])
        self.assertFalse(self.speaker.play_fallback('another'))

    def test_a_short_drop_goes_on_in_the_same_session(self):
        self.speaker.came()
        first = self.player.session['session_id']
        self.save(track=1, position=77.5, session_id=first, phase='primary')
        self.speaker.left()
        self.speaker.came()
        self.assertEqual(first, self.player.session['session_id'])
        self.assertEqual((1, '77.5'), self.player.plan[2:])

    def test_an_ended_session_starts_nothing(self):
        self.speaker.came()
        self.speaker._policy('stop')
        self.speaker.halt()
        self.assertIsNone(self.speaker.start())
        self.speaker.look()
        self.assertIsNone(self.player.pid)

    def test_a_session_that_ends_during_a_start(self):
        self.lists.meanwhile = lambda: self.speaker._policy('stop')
        self.speaker.came()
        self.assertNotIn('spawn', self.player.did)


class Lights(Case):
    def setUp(self):
        super().setUp()
        self.shared()
        self.cast = self.arms.cast_id(self.arms.arm(1, '200'))

    def claimed(self):
        return self.arms.read(1)['lit_by_play']

    def test_a_light_that_was_off_is_claimed_before_it_comes_on(self):
        seen = []
        self.home.before_set = lambda on: seen.append((self.claimed(), self.arms.read(1).get('light_pending')))
        self.assertEqual('on', self.light.turn_on(LAMP, self.cast, False))
        self.assertEqual([(True, True)], seen)
        self.assertTrue(self.claimed())
        self.assertNotIn('light_pending', self.arms.read(1))

    def test_a_light_that_was_on_belongs_to_someone_else(self):
        self.home.now = 'on'
        self.assertEqual('on', self.light.turn_on(LAMP, self.cast, False))
        self.assertEqual(([], False), (self.home.did, self.claimed()))

    def test_an_unreadable_light_is_never_claimed(self):
        self.home.now, self.home.works = None, False
        self.assertEqual('failed', self.light.turn_on(LAMP, self.cast, False))
        self.assertEqual(([], False), (self.home.did, self.claimed()))
        self.assertEqual('failed', self.light.turn_on(LAMP, self.cast, True))
        self.assertEqual([], self.home.did)

    def test_a_light_that_will_not_come_on_is_not_claimed(self):
        self.home.works = False
        self.assertEqual('failed', self.light.turn_on(LAMP, self.cast, False))
        self.assertFalse(self.claimed())

    def test_a_play_stopped_while_the_light_came_on(self):
        self.home.before_set = lambda on: on and self.arms.take(1)
        self.assertEqual('ended', self.light.turn_on(LAMP, self.cast, False))
        self.assertEqual(['on', 'off'], self.home.did)

    def test_a_newer_play_keeps_the_light(self):
        self.home.before_set = lambda on: on and self.arms.arm(1, '300')
        self.light.turn_on(LAMP, self.cast, False)
        self.assertEqual((['on'], True), (self.home.did, self.claimed()))

    def test_an_older_play_never_touches_the_light(self):
        self.arms.arm(1, '300')
        self.assertEqual('ended', self.light.turn_on(LAMP, self.cast, False))
        self.assertEqual([], self.home.did)

    def test_a_play_during_the_switching_off_brings_it_back(self):
        self.arms.take(1)
        self.home.now = 'on'
        jobs = []

        def play(on):
            if not on:
                self.cast = self.arms.cast_id(self.arms.arm(1, '300'))
                jobs.append(threading.Thread(target=self.light.turn_on, args=(LAMP, self.cast, False)))
                jobs[0].start()
                time.sleep(0.1)
        self.home.before_set = play
        self.light.put_back(self.device, True)
        jobs[0].join(5)
        self.assertEqual((['off', 'on'], 'on', True), (self.home.did, self.home.now, self.claimed()))

    def test_a_light_just_switched_off_may_still_read_on(self):
        self.arms.take(1)
        self.home.now, jobs, really = 'on', [], []

        def play(on):
            really.append(on)
            if not on:
                self.cast = self.arms.cast_id(self.arms.arm(1, '300'))
                jobs.append(threading.Thread(target=self.light.turn_on, args=(LAMP, self.cast, False)))
                jobs[0].start()
                time.sleep(0.1)
        self.home.before_set, self.home.state = play, lambda entity: 'on'
        self.light.put_back(self.device, True)
        jobs[0].join(5)
        self.assertEqual(([False, True], True), (really, self.claimed()))

    def test_ending_hands_the_light_to_a_newer_play(self):
        self.home.now = 'on'
        self.light.put_back(self.device, True)
        self.assertEqual(([], True), (self.home.did, self.claimed()))

    def test_switching_off_is_tried_again(self):
        self.arms.take(1)
        self.home.now, self.home.works = 'on', False
        self.home.before_set = lambda on: setattr(self.home, 'works', len(self.home.did) == 2)
        self.light.put_back(self.device, True)
        self.assertEqual((['off'] * 3, 'off'), (self.home.did, self.home.now))

    def test_a_light_can_be_kept(self):
        self.arms.take(1)
        self.home.now = 'on'
        self.light.put_back(self.device, True, keep=True, reason='light_off')
        self.assertEqual([], self.home.did)


class SwitchesTest(unittest.TestCase):
    def test_what_is_asked_of_the_station(self):
        class Station:
            sent, waits = [], []

            def json(self, url, seconds):
                if url.endswith('gone'):
                    raise Unavailable
                return {'state': 'on', 'lastChanged': '2026-12-29T03:30:00Z'}

            def post(self, url, value, seconds):
                self.sent.append((url, value))
                return len(self.sent) == 3
        station = Station()
        switches = Switches(station, lambda: {'dayside_station': {'base_url': 'http://s'}}, station.waits.append)
        self.assertEqual(('on', '2026-12-29T03:30:00Z'), switches.snapshot('switch.a'))
        self.assertEqual('on', switches.state('switch.a'))
        self.assertIsNone(switches.state('switch.gone'))
        self.assertTrue(switches.set('switch.a', True))
        self.assertEqual([2, 4], station.waits)
        self.assertEqual(('http://s/api/v1/home-automation/ha/call',
                          {'domain': 'switch', 'service': 'turn_on', 'data': {'entity_id': 'switch.a'}}), station.sent[0])
        self.assertFalse(Switches(station, dict).set('switch.a', True))


if __name__ == '__main__':
    unittest.main()
