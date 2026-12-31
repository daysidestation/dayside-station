#!/usr/bin/env python3
"""Commands and schedules, with every speaker played by a stand-in."""
from datetime import datetime
import io
import json
from pathlib import Path
import sys
import threading
import unittest

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
import test_hub_speaker as stand_ins  # noqa: E402
from hub.commands import Commands, Unusable  # noqa: E402
from hub.journal import Journal  # noqa: E402
from hub.schedule import Schedule  # noqa: E402


class Rescue:
    busy, asked = False, 0

    def is_busy(self):
        return self.busy

    def check_unpaired(self):
        self.asked += 1


class Case(stand_ins.Case):
    def setUp(self):
        super().setUp()
        self.device.update(label='Red band', name='x')
        self.rescue, self.alerts, self.warmed = Rescue(), [], []
        self.record = {'connected': True, 'adapter': 'hci1'}
        self.bluetooth.find = lambda address: (True, self.record)
        self.bluetooth.let_go = lambda address: self.frees
        self.frees = True
        self.lists.warm_first = lambda who, url: self.warmed.append(url)
        speakers, rescues = {1: self.speaker}, {1: self.rescue}
        self.commands = Commands(speakers, rescues, self.arms, self.bluetooth, self.lists, lambda: self.settings, self.log,
                                 lambda: self.time)
        self.schedule = Schedule(self.base, lambda: self.settings, speakers, rescues, self.arms, self.bluetooth, self.log,
                                 lambda *words: self.alerts.append(words), lambda: self.now, lambda: self.time)

    def settle(self):
        for job in threading.enumerate():
            if job.name.startswith('command-'):
                job.join(5)
        super().settle()

    def ask(self, action, content='', target='red', **options):
        answer = self.commands.run(action, target, content, **options)
        self.settle()
        return answer

    def refused(self, *words, **options):
        answer = self.ask(*words, **options)
        self.assertEqual([], answer['applied'])
        return answer['skipped'][0]['reason']


class Playing(Case):
    def test_a_play_with_everything(self):
        self.device['volume']['explicit_max'] = 90
        answer = self.ask('play', '200', volume='85', duration='30', start='plex:2', repeat='one', shuffle=False, dispatch_id='d1')
        self.assertEqual({'ok': True, 'action': 'play', 'applied': ['red'], 'skipped': [], 'applied_count': 1, 'skipped_count': 0}, answer)
        arm = self.arms.read(1)
        self.assertEqual((85, True, 30, 'plex:2', False, 'api'), tuple(arm[k] for k in (
            'volume', 'volume_explicit', 'duration_min', 'start', 'shuffle', 'source')))
        self.assertEqual((85, 1), self.player.plan[1:3])
        self.assertIn('repeat one', self.player.did)
        self.assertEqual('loaded', arm['dispatch_progress']['phase'])

    def test_the_answer_does_not_wait_for_the_music(self):
        gate = threading.Event()
        self.lists.meanwhile = lambda: gate.wait(5)
        self.commands.run('play', 'red', '200')
        self.assertIsNone(self.player.pid)
        gate.set()
        self.settle()
        self.assertEqual(4242, self.player.pid)

    def test_a_shared_speaker_has_its_own_volume_and_end(self):
        self.shared()
        self.device.update(cast_volume=35, cast_max_min=90)
        self.ask('play', '200')
        arm = self.arms.read(1)
        self.assertEqual((35, False, 90, True), (arm['volume'], arm['volume_explicit'], arm['duration_min'], arm['lit_by_play']))
        self.assertEqual(['on'], self.home.did)

    def test_when_the_speaker_came_during_the_light_it_is_not_started_twice(self):
        self.shared()
        self.home.before_set = lambda on: self.speaker.came()
        self.ask('play', '200')
        self.assertEqual((1, 0), (self.player.did.count('spawn'), sum(did.startswith('load') for did in self.player.did)))

    def test_two_quick_plays_leave_the_second(self):
        self.speaker.start()
        self.settle()
        self.commands.run('play', 'red', '200')
        self.ask('play', '300')
        self.assertIn('300', self.lists.asked[-1][0])
        self.assertEqual('300', self.arms.read(1)['queue'])

    def test_who_is_meant(self):
        self.assertEqual(['red'], self.ask('stop', target='all')['applied'])
        self.assertEqual(['red'], self.ask('stop', target='all-private')['applied'])
        self.assertEqual('unknown_target', self.refused('stop', target='all-public'))
        answer = self.ask('stop', target='red,plaid')
        self.assertEqual((['red'], 'No speaker is called plaid.'), (answer['applied'], answer['skipped'][0]['message']))

    def test_what_makes_no_sense(self):
        for words in (('play', 'red', '1', {'dispatch_id': 'a b'}), ('stop', 'red', '', {'dispatch_id': 'a'}),
                      ('play', 'red', 'watchlist:../x', {}), ('', 'red', '', {})):
            with self.subTest(words), self.assertRaises(Unusable):
                self.commands.run(*words[:3], **words[3])
        self.assertEqual('bad_request', self.refused('play'))
        self.assertEqual('unknown_action', self.refused('dance'))

    def test_wind_down_speakers_keep_their_own_queue(self):
        self.device['wind_down'] = {'fallback_queue': '900', 'max_session_seconds': 18000, 'reconnect_seconds': 120}
        self.assertEqual('not_allowed', self.refused('play', '200', dispatch_id='d'))
        self.assertEqual(['red'], self.ask('play', '200')['applied'])
        self.assertIn('100', self.lists.asked[0][0])
        self.assertFalse(self.arms.is_armed(1))
        self.ask('next')
        self.assertIn(('script-message', 'hub-next'), self.player.remote.sent)
        self.assertEqual('not_supported', self.refused('repeat', 'one'))
        self.assertEqual('not_supported', self.refused('shuffle', 'on'))
        self.assertEqual('not_supported', self.refused('prewarm'))
        self.ask('stop')
        self.assertEqual('session_ended', self.refused('play', '200'))


class Others(Case):
    def test_the_player_commands(self):
        for action in ('pause', 'next', 'prev'):
            self.assertEqual('not_playing', self.refused(action))
        self.speaker.start()
        for action, sent in (('pause', ('cycle', 'pause')), ('next', ('playlist-next',)), ('prev', ('playlist-prev',))):
            self.ask(action)
            self.assertEqual(sent, self.player.remote.sent[-1])
        self.player.remote.do = lambda *command: False
        self.assertEqual('failed', self.refused('next'))
        self.assertEqual("Red band didn't take the next command.", self.commands.run('next', 'red')['skipped'][0]['message'])

    def test_stop_ends_the_player_and_the_play(self):
        self.ask('play', '200')
        self.ask('stop')
        self.assertEqual((None, False), (self.player.pid, self.arms.is_armed(1)))

    def test_volume_stays_under_the_limit(self):
        self.speaker.start()
        self.ask('volume', '95')
        self.assertEqual(('set_property', 'volume', 70), self.player.remote.sent[-1])
        self.assertEqual('bad_request', self.refused('volume', 'loud'))

    def test_repeat(self):
        self.ask('repeat', 'one')
        self.assertIn('repeat one', self.player.did)
        self.assertEqual('bad_request', self.refused('repeat', 'twice'))

    def order(self):
        return json.loads((self.speaker.folder / '.shuffle').read_text())['on']

    def test_shuffle_changes_the_order_of_a_play_under_way(self):
        self.ask('play', '200')
        self.assertFalse(self.order())
        self.assertEqual(['red'], self.ask('shuffle', 'on')['applied'])
        self.assertTrue(self.order())
        url, options = self.lists.orders[-1]
        self.assertIn('shuffle=true', url)  # the station shuffles a play
        self.assertEqual({'shuffle': False, 'from_lead': True, 'lead': '2'}, options)
        self.assertIn('update if_more', self.player.did)
        self.ask('shuffle', 'off')
        self.assertNotIn('shuffle', self.lists.orders[-1][0])
        self.assertFalse(self.order())

    def test_shuffle_belongs_to_the_play_it_was_chosen_for(self):
        self.ask('play', '200')
        self.ask('shuffle', 'on')
        self.assertIn('shuffle=true', self.speaker.plan().queue)
        self.ask('play', '300')
        self.assertNotIn('shuffle', self.speaker.plan().queue)
        self.assertFalse(self.order())

    def test_shuffle_of_a_speakers_own_queue(self):
        self.device['shuffle'] = True
        self.speaker.start()
        self.assertTrue(self.order())
        self.ask('shuffle', 'off')
        self.assertFalse(self.speaker.plan().shuffle)
        self.device['queue'] = '101'  # another queue follows its own setting
        self.assertTrue(self.speaker.plan().shuffle)

    def test_shuffle_that_cannot_be_done_is_not_claimed(self):
        self.assertEqual('not_playing', self.refused('shuffle', 'on'))
        self.assertEqual('bad_request', self.refused('shuffle', 'maybe'))
        self.ask('play', '200')
        self.lists.reorders = False
        self.ask('shuffle', 'on')
        self.assertFalse(self.order())
        self.assertNotIn('update if_more', self.player.did)

    def test_handing_a_speaker_back(self):
        self.shared()
        self.home.now = 'on'
        self.ask('play', '200')
        self.arms.update(1, lambda arm: {**arm, 'lit_by_play': True})
        self.ask('disconnect')
        self.assertEqual(([], False), (self.home.did, self.arms.is_armed(1)))
        self.speaker.look()
        self.assertIsNone(self.player.pid)
        self.frees = False
        self.assertEqual('failed', self.refused('disconnect'))
        self.record = None
        self.assertEqual(['red'], self.ask('disconnect')['applied'])

    def test_a_handed_back_headband_does_not_start_again_by_itself(self):
        self.speaker.start()
        self.ask('disconnect')
        self.speaker.look()
        self.assertIsNone(self.player.pid)
        self.speaker.came()
        self.assertEqual(4242, self.player.pid)


class GettingReady(Case):
    def setUp(self):
        super().setUp()
        self.shared()
        self.record['connected'] = False

    def test_it_calls_and_caches_once(self):
        answer = self.ask('prewarm', 'plex:900')
        self.assertEqual(('connecting', True, False), (answer['link'], answer['caching'], answer['deduped']))
        self.assertEqual((['AA'], ['http://station/q/900']), (self.bluetooth.called, self.warmed))
        self.assertTrue(self.ask('prewarm', '900')['deduped'])
        self.assertFalse(self.ask('prewarm', '901')['deduped'])
        self.time += 10
        self.assertFalse(self.ask('prewarm', '900')['deduped'])
        self.assertEqual(3, len(self.bluetooth.called))

    def test_when_it_does_not_call(self):
        folder = self.speaker.folder
        cases = {
            'connected': lambda: self.record.update(connected=True),
            'held': lambda: (folder / '.link.json').write_text(json.dumps({'hold_until': self.time + 5})),
            'held ': lambda: (folder / '.fix.json').write_text(json.dumps({'state': 'pairing', 'until': self.time + 5})),
            'down': lambda: (folder / '.released').touch(),
            'connecting': lambda: self.arms.arm(1, '200'),
            'connecting ': lambda: setattr(self.rescue, 'busy', True)}
        for expected, prepare in cases.items():
            with self.subTest(expected):
                for name in ('.link.json', '.fix.json', '.released'):
                    (folder / name).unlink(missing_ok=True)
                self.arms.take(1)
                self.record['connected'], self.rescue.busy = False, False
                self.time += 60
                prepare()
                self.assertEqual(expected.strip(), self.ask('prewarm')['link'])
        self.assertEqual([], self.bluetooth.called)
        self.rescue.busy = False
        self.time += 60
        self.assertEqual('down', self.ask('prewarm', '900', link=False)['link'])
        self.assertEqual([], self.bluetooth.called)


class ByTheClock(Case):
    def setUp(self):
        super().setUp()
        self.settings['scheduled'] = [{'id': 'wake', 'time': '06:30', 'target': 'red', 'queue': '700', 'volume': 20, 'duration_min': 30}]
        self.now = datetime(2026, 1, 7, 6, 30, 10)

    def tick(self):
        self.schedule.tick()
        self.settle()

    def test_it_starts_once_a_day_and_stops(self):
        self.tick()
        self.tick()
        self.assertEqual(1, len(self.named('schedule.fired')))
        self.assertEqual(('700', 'scheduled:wake'), tuple(self.arms.read(1)[k] for k in ('queue', 'source')))
        self.assertEqual(20, self.player.plan[1])
        self.time += 1800
        self.tick()
        self.assertFalse(self.arms.is_armed(1))
        self.assertIn('stop', self.player.did)
        self.now = datetime(2026, 1, 8, 6, 30, 40)
        self.tick()
        self.assertEqual(2, len(self.named('schedule.fired')))

    def test_its_end_spares_a_play_that_was_asked_for_since(self):
        self.tick()
        self.ask('play', '200', duration='120')
        self.time += 1800
        self.tick()
        self.assertTrue(self.arms.is_armed(1))

    def test_not_at_other_times(self):
        for when in (datetime(2026, 1, 7, 6, 29, 59), datetime(2026, 1, 7, 6, 31, 0)):
            self.now = when
            self.tick()
        self.settings['scheduled'][0]['days'] = ['mon']
        self.now = datetime(2026, 1, 7, 6, 30, 5)
        self.tick()
        self.assertEqual([], self.named('schedule.fired'))

    def test_a_shared_speaker_is_given_time_to_wake(self):
        self.shared()
        self.bluetooth.connected = False
        self.tick()
        arm = self.arms.read(1)
        self.assertEqual((self.time + 60, True), (arm['wake_until'], arm['lit_by_play']))

    def test_a_light_that_will_not_come_on(self):
        self.shared()
        self.bluetooth.connected, self.home.works = False, False
        self.tick()
        self.assertEqual(('critical', 'ha_call_fail'), self.alerts[0][:2])
        self.assertFalse(self.arms.is_armed(1))

    def test_one_that_was_missed_is_told_once(self):
        self.now = datetime(2026, 1, 7, 6, 35)
        self.schedule.check()
        self.assertEqual([], self.alerts)
        self.now = datetime(2026, 1, 7, 6, 37)
        self.schedule.check()
        self.schedule.check()
        self.assertEqual(['scheduled_fail'], [alert[1] for alert in self.alerts])

    def test_a_play_ends_by_the_clock_alone(self):
        self.settings['scheduled'] = []
        for shared in (False, True):
            with self.subTest(shared=shared):
                if shared:
                    self.shared()
                self.ask('play', '200')
                self.player.did.clear()
                self.time += 7200
                self.schedule.check()
                self.assertTrue(self.arms.is_armed(1))
                self.time += 1
                self.schedule.check()
                self.assertFalse(self.arms.is_armed(1))
                self.assertEqual(shared, 'stop' in self.player.did)

    def test_a_play_that_never_reached_its_speaker(self):
        self.settings['scheduled'] = []
        self.bluetooth.connected = False
        self.ask('play', '200')
        for later, busy, armed in ((300, False, True), (1, True, True), (1, False, False)):
            self.time, self.rescue.busy = self.time + later, busy
            self.schedule.check()
            self.assertEqual(armed, self.arms.is_armed(1))
        self.assertEqual(1, len(self.alerts))


class Writing(Case):
    def setUp(self):
        super().setUp()
        self.sent, self.out = [], io.StringIO()
        self.settings['alerts'] = {'on_cast_unpaired': 'notify', 'channels': {'ha_notify': {'service': 'notify.phone'}}}
        self.journal = Journal(self.base, lambda: self.settings, lambda *words: self.sent.append(words) or True, self.out)

    def lines(self, *path):
        return [json.loads(line) for line in self.base.joinpath(*path).read_text().split('\n')[:-1]]

    def test_where_an_event_goes(self):
        self.journal.log(self.speaker.who, 'mpv.start', pid=5, title='A "b"\nc', ok=True, long='x' * 600)
        kept, = self.lines('slots', '1', 'events.jsonl')
        self.assertEqual(('mpv.start', 1, '5', 'A "b" c', 'true', 503), (
            kept['evt'], kept['slot'], kept['pid'], kept['title'], kept['ok'], len(kept['long'])))
        self.journal.log('sweep', 'cache.sweep_failed')
        first, second = self.lines('telemetry', 'spool.jsonl')
        self.assertEqual(('playback-hub.mpv.start', 'info', '1', {
            'app': 'playback-hub', 'component': 'slot-1', 'slot': '1', 'color': 'red', 'label': 'Red band'}),
            (first['event'], first['level'], first['data']['slot'], first['context']))
        self.assertEqual(('warn', 'sweep'), (second['level'], second['context']['component']))
        self.assertIn('mpv.start pid=5', self.out.getvalue())

    def test_the_settings_say_which_alerts_reach_a_phone(self):
        for kind in ('cast_unpaired', 'cross_bleed'):
            self.journal.alert('warning', kind, 'Red band is lost')
        for job in threading.enumerate():
            if job.name.startswith('alert-'):
                job.join(5)
        self.assertEqual([('phone', '[warning] Red band is lost')], self.sent)
        self.assertEqual(2, len(self.lines('telemetry', 'spool.jsonl')))


if __name__ == '__main__':
    unittest.main(argv=[sys.argv[0], 'Playing', 'Others', 'GettingReady', 'ByTheClock', 'Writing'] if len(sys.argv) == 1 else None)
