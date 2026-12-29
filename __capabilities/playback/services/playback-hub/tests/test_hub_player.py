#!/usr/bin/env python3
"""The new player's control of mpv. The first half runs a real mpv with its sound output off."""
import json
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import time
import unittest
import wave

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from hub import health as health_module, resume  # noqa: E402
from hub.health import Health, Strays, speakers_fed  # noqa: E402
from hub.player import Player  # noqa: E402

REAL = shutil.which('mpv')


class Case(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = Path(temporary.name)
        self.events = []
        self.player = Player(self.folder, 'test', self.log)

    def log(self, who, event, **details):
        self.events.append((event, details))

    def named(self, event):
        return [details for name, details in self.events if name == event]


class Position(Case):
    def test_acknowledged_seek_must_land_on_requested_track_and_position(self):
        self.player._wait = lambda _: None
        props = {'path': '/c/1.mp3', 'time-pos': 0}
        self.player.remote.get = props.get
        self.player.remote.do = lambda *_: True
        self.assertFalse(self.player.seek('1', 95))
        self.player._wait = lambda _: props.update({'time-pos': 95.2})
        self.assertTrue(self.player.seek('1', 95))

    def test_preroll_counts_as_zero_elapsed_seconds(self):
        remote = self.player.remote
        for reported, elapsed in [(-0.144983, 0), (0, 0), (0.125, 0.125), (12, 12)]:
            with self.subTest(reported=reported):
                remote.get = {'time-pos': reported}.get
                self.assertEqual(elapsed, remote.position())

    def test_missing_or_invalid_time_is_unknown(self):
        remote = self.player.remote
        for reported in (None, False, '0', float('nan'), float('inf'), float('-inf')):
            with self.subTest(reported=reported):
                remote.get = {'time-pos': reported}.get
                self.assertIsNone(remote.position())


@unittest.skipUnless(REAL, 'needs mpv')
class RealPlayer(Case):
    def setUp(self):
        super().setUp()
        for name in '123456':
            self.record(name, 60)
        self.record('9', 1)
        # The program's own options, with no sound and none of this machine's settings.
        program = self.folder / 'player'
        program.write_text(f'#!/bin/sh\nexec {REAL} "$@" --no-config --ao=null --audio-device=auto\n')
        program.chmod(0o755)
        self.player.PROGRAM = str(program)
        self.addCleanup(lambda: self.player.stop(at_once=True))

    def record(self, name, seconds):
        with wave.open(str(self.folder / f'{name}.mp3'), 'wb') as sound:
            sound.setparams((1, 2, 8000, 0, 'NONE', None))
            sound.writeframes(b'\0\0' * 8000 * seconds)

    def list(self, names):
        (self.folder / 'playlist.m3u').write_text(
            '#EXTM3U\n' + ''.join(f'#EXTINF:-1,Title {n}\n{self.folder}/{n}.mp3\n' for n in names))

    def held(self):
        return ''.join(resume.track_id(entry['filename']) for entry in self.player.remote.get('playlist'))

    def start(self, names, **options):
        self.list(names)
        self.assertEqual(0, self.player.launch('auto', 50, **options))

    def slow_unload(self):
        # mpv can still report the old position after accepting a replacement.
        # Hold that window open so even a fast machine exercises it.
        script = self.folder / 'unload.lua'
        script.write_text("""
            mp.add_hook('on_unload', 50, function(hook)
                hook:defer()
                mp.add_timeout(0.15, function() hook:cont() end)
            end)
        """)
        return ['--script=' + str(script)]

    def at(self, name, low, high):
        self.assertEqual(name, self.player.remote.track())
        position = self.player.remote.position()
        self.assertIsNotNone(position)
        self.assertTrue(low <= position <= high, position)

    def test_a_resumed_track_begins_at_its_place_and_the_next_at_its_start(self):
        self.start('123', track=1, position='30.5')
        self.at('2', 30.5, 38)
        self.player.remote.do('playlist-next')
        time.sleep(0.5)
        self.at('3', 0, 3)

    def test_a_new_list_never_moves_the_playing_track(self):
        self.start('123', track=1, position='20')
        before = self.player.remote.position()
        for names in ('4152', '23', '2', '65423'):
            self.list(names)
            self.assertTrue(self.player.update_list())
            self.assertEqual(names, self.held())
            self.at('2', before, before + 10)
            self.assertEqual(names.index('2'), self.player.remote.get('playlist-pos'))
        self.assertIsNot(True, self.player.remote.get('pause'))

    def test_when_the_playing_track_is_gone_the_new_list_begins(self):
        self.start('123', track=1, position='20', scripts=self.slow_unload())
        self.list('456')
        self.player.update_list()
        self.assertEqual('456', self.held())
        self.at('4', 0, 3)

    def test_a_new_play_after_a_resume_begins_at_its_first_track(self):
        self.start('123', track=2, position='20', scripts=self.slow_unload())
        self.list('4561')
        self.assertTrue(self.player.load())
        self.at('4', 0, 3)
        self.assertTrue(self.player.remote.set('pause', True))
        self.assertTrue(self.player.load(2))
        self.at('6', 0, 3)
        self.assertIs(False, self.player.remote.get('pause'))
        self.assertEqual('auto', self.player.remote.get('playlist-start'))
        (self.folder / 'playlist.m3u').unlink()
        self.assertFalse(self.player.load(1))
        self.assertEqual('auto', self.player.remote.get('playlist-start'))

    def test_updates_and_arriving_tracks_take_turns(self):
        self.start('12', track=1, position='10')
        self.list('1234')
        jobs = [threading.Thread(target=self.player.update_list) for _ in range(4)]
        jobs += [threading.Thread(target=self.player.add, args=(f'{self.folder}/{n}.mp3',)) for n in '34']
        for job in jobs:
            job.start()
        for job in jobs:
            job.join()
        self.player.update_list()
        self.assertEqual('1234', self.held())
        self.at('2', 10, 20)

    def ended(self, names):
        (self.folder / '.repeat').write_text('off\n')
        self.start(names)
        for _ in range(50):
            if self.player.remote.get('eof-reached') is True:
                return
            time.sleep(0.1)
        self.fail('the track did not end')

    def test_with_repeat_off_it_goes_on_once_more_has_arrived(self):
        for carry_on in ('yes', 'if_more'):
            self.ended('9')
            self.list('1923')
            self.player.update_list(carry_on)
            time.sleep(0.7)
            self.at('2', 0, 3)
            self.assertIs(False, self.player.remote.get('pause'))
            self.player.stop()

    def test_with_repeat_off_a_finished_queue_stays_finished(self):
        self.ended('9')
        self.list('129')
        self.player.update_list('if_more')
        time.sleep(0.5)
        self.assertEqual('9', self.player.remote.track())
        self.assertIs(True, self.player.remote.get('pause'))
        # The rotated list has tracks after it, but the queue's own order does not.
        self.list('912')
        (self.folder / '.playlist_order').write_text('1\n2\n9\n')
        self.player.update_list('if_more')
        self.assertIs(True, self.player.remote.get('pause'))

    def test_a_pause_is_left_alone(self):
        self.start('12')
        self.player.remote.set('pause', True)
        self.list('123')
        self.player.update_list('yes')
        self.assertIs(True, self.player.remote.get('pause'))

    def test_a_repaired_file_goes_on_from_the_same_place(self):
        self.start('123', track=1, scripts=self.slow_unload())
        self.player.reopen(25.0)
        self.at('2', 25, 30)
        self.assertEqual('none', self.player.remote.get('start'))

    def test_a_bumper_is_heard_once(self):
        self.start('912')
        (self.folder / '.bumper_pending').write_text('9\n')
        self.player.drop_bumper()
        if self.player.remote.track() == '9':
            self.assertEqual('912', self.held())
            time.sleep(1)
        else:
            self.assertEqual('12', self.held())
        self.player.drop_bumper()
        self.assertEqual('12', self.held())
        self.at('1', 0, 8)
        self.assertFalse((self.folder / '.bumper_pending').exists())

    def test_stopping_remembers_the_place(self):
        self.start('123', track=2, position='15')
        self.player.stop()
        self.assertIsNone(self.player.pid)
        place = json.loads((self.folder / 'state.json').read_text())
        self.assertEqual((2, '3'), (place['track'], place['track_id']))
        self.assertTrue(15 <= place['position'] <= 25)
        self.assertFalse(self.player.save_place(), 'nothing is playing, so the place is kept')
        self.assertEqual(place, json.loads((self.folder / 'state.json').read_text()))

    def test_a_player_left_behind_is_ended_before_the_next(self):
        self.start('123')
        old, other = self.player.pid, Player(self.folder, 'test', self.log)
        self.assertEqual(old, other.pid)
        other.clear_strays()
        self.assertIsNone(self.player.pid)

    def test_a_player_that_cannot_start_says_why(self):
        self.list('1')
        self.assertNotEqual(0, self.player.launch('auto', 50, scripts=['--no-such-option']))
        self.assertIsNone(self.player.pid)
        self.assertIn('no-such-option', self.player.last_words())


class Watching(Case):
    """Health, with a stand-in for the player."""

    def setUp(self):
        super().setUp()
        self.now, self.alerts, self.done = 1000, [], []
        self.said = {'playlist-pos': 0, 'pause': False}
        case = self

        class Remote:
            track = staticmethod(lambda: case.said.get('track', '7'))
            position = staticmethod(lambda: case.said.get('position', case.now))
            output = staticmethod(lambda: case.said.get('output', ('speaker', True)))
            get = staticmethod(lambda name: case.said.get(name))

        class Stand:
            who, name, remote = 'test', 'Test', Remote
            stop = staticmethod(lambda at_once=False: case.done.append(('stop', at_once)))
            reopen = staticmethod(lambda position: case.done.append(('reopen', position)))
            last_words = staticmethod(lambda: 'no such output')

        class Cache:
            facts = staticmethod(lambda key: {'source_url': 'u'} if key == '7' else {})
            replace = staticmethod(lambda *asked: case.done.append(('fetch', asked[0])) or True)
        self.stand = Stand
        self.health = Health(Stand, Cache, self.log, lambda *said: self.alerts.append(said), clock=lambda: self.now)

    def looks(self, count, step=5):
        for _ in range(count):
            self.now += step
            last = self.health.look()
        return last

    def test_a_frozen_track_is_repaired_once_in_two_minutes(self):
        self.said['position'] = 30.0
        self.looks(20)
        self.assertEqual([('fetch', '7'), ('reopen', 30.0)], self.done)
        self.looks(10)
        self.assertEqual(4, len(self.done))

    def test_what_is_not_frozen_is_left_alone(self):
        self.looks(3)
        for change in ({'pause': True}, {'eof-reached': True}, {'position': None}, {'track': '8'}):
            self.said = {'position': 30.0, **change}
            self.looks(3)
        self.assertEqual([], self.done)

    def test_a_player_whose_speaker_is_gone_is_stopped_at_once(self):
        self.said['output'] = ('', False)
        self.assertTrue(self.looks(1), 'it has not said yet')
        self.said['output'] = ('speaker', False)
        self.assertFalse(self.looks(1))
        self.assertEqual([('stop', True)], self.done)

    def test_each_track_is_logged_once_and_playing_is_noted_every_three_minutes(self):
        self.looks(73)
        self.said['track'] = '8'
        self.looks(2)
        self.assertEqual(['7', '8'], [event['plex_id'] for event in self.named('track.start')])
        self.assertEqual(3, len(self.named('playback.heartbeat')))

    def test_alerts_come_once(self):
        for _ in range(5):
            self.health.died(2)
        self.assertEqual(['player_dies'], [kind for _, kind, _ in self.alerts])
        self.alerts.clear()
        for _ in range(100):
            self.now += 5
            self.health.missing()
        self.assertEqual(['slot_silent'], [kind for _, kind, _ in self.alerts])
        self.assertGreaterEqual(self.named('playback.silent_slot')[0]['silent_sec'], health_module.NO_PLAYER_ALERT_SECONDS)

    GRAPH = '''alsa_output.x:playback_FL
bluez_output.AA_BB_CC_DD_EE_01.1:playback_FL
  |<- mpv:output_FL
  |<- mpv-2:output_FL
bluez_output.AA_BB_CC_DD_EE_01.1:playback_FR
  |<- mpv:output_FR
bluez_output.AA_BB_CC_DD_EE_02.1:playback_FL
  |<- mpv-3:output_FL
'''

    def test_only_the_player_whose_speaker_is_gone_is_stopped(self):
        players = {f'AA:BB:CC:DD:EE:0{n}': self.stand for n in (1, 2, 3)}
        self.assertEqual({'AA:BB:CC:DD:EE:01': 2, 'AA:BB:CC:DD:EE:02': 1}, speakers_fed(self.GRAPH))
        strays = Strays(self.log, lambda *said: self.alerts.append(said))
        self.assertEqual(['AA:BB:CC:DD:EE:03'], strays.look(self.GRAPH, players))
        strays.look(self.GRAPH, players)
        self.assertEqual(1, len(self.alerts))
        self.assertEqual([], strays.look(self.GRAPH.replace('  |<- mpv-2:output_FL\n', ''), players))


if __name__ == '__main__':
    unittest.main()
