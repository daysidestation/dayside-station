#!/usr/bin/env python3
"""The new player (hub/) must answer exactly as playback-hub.sh does.

Runs the script's own functions and the Python ones over the same made-up settings,
times and overrides. Nothing here reaches a speaker, a player or the network.
"""
from datetime import datetime, timedelta
import json
from pathlib import Path
import random
import subprocess
import sys
import tempfile
import threading
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from hub import resume, selection  # noqa: E402
from hub.arms import Arms  # noqa: E402

BASE = 'https://station.example/api/v1/queue/plex/'
PRELUDE = '''
source "$SCRIPT" >/dev/null 2>&1; set +e; set +u
date() { case "$1" in +%a) echo "$T_DAY";; +%H:%M:%S) echo "$T_TIME";; +%H:%M) echo "${T_TIME%:*}";; +%s) echo "${T_EPOCH:-1000}";; *) command date "$@";; esac; }
track_duration() { echo "$T_DURATION"; }
out() { printf '%s\\n' "$1"; }
rc() { "$@" >/dev/null 2>&1 && echo yes || echo no; }
'''


def script(base, lines):
    """Run lines after sourcing the script; one printed line per answer."""
    result = subprocess.run(['bash', '-c', PRELUDE + '\n'.join(lines)], text=True, capture_output=True, timeout=280,
                            env={'PATH': __import__('os').environ['PATH'], 'HOME': str(base), 'PLAYBACK_HUB_DIR': str(base),
                                 'SCRIPT': str(HERE.parent / 'playback-hub.sh')})
    return result.stdout.split('\n')[:-1]


def quote(value):
    return "'" + str(value).replace("'", "'\\''") + "'"


def flag(value):
    return 'true' if value is True else 'false' if value is False else str(value)


class Parity(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.base = Path(self._tmp.name)

    def settings(self, devices):
        (self.base / '.devices.runtime.json').write_text(json.dumps({'queue_base': BASE, 'devices': devices}))

    def same(self, lines, expected, labels):
        answers = script(self.base, lines)
        self.assertEqual(len(answers), len(expected), answers[-3:])
        for label, answer, want in zip(labels, answers, expected):
            self.assertEqual(want, answer, label)

    def test_times_and_days(self):
        lines, expected, labels = [], [], []
        times = ['00:00', '7:30', '07:30', '12:00', '19:45', '23:59', '24:00', '9:5', '', 'noon']
        moments = [datetime(2026, 1, 5, *t) for t in ((0, 0, 0), (7, 30, 0), (7, 30, 59), (7, 31, 0), (19, 44, 59), (23, 59, 30))]
        for now in moments:
            lines.append(f"T_TIME={now:%H:%M:%S}")
            for start in times:
                lines.append(f'rc time_in_fire_window {quote(start)}')
                expected.append('yes' if selection.in_fire_window(start, now) else 'no')
                labels.append(('fire', now, start))
                for end in times:
                    lines.append(f'rc time_in_window {quote(start)} {quote(end)}')
                    expected.append('yes' if selection.in_window(start, end, now) else 'no')
                    labels.append(('window', now, start, end))
        for offset in range(7):
            now = datetime(2026, 1, 5) + timedelta(days=offset)
            lines.append(f'T_DAY={now:%a}')
            for days in ('all', 'weekdays', 'weekends', 'mon', ['mon', 'wed'], ['sun'], [], None):
                lines.append(f'rc day_matches {quote(json.dumps(days))}')
                expected.append('yes' if selection.day_matches(days, now) else 'no')
                labels.append(('day', now, days))
        self.same(lines, expected, labels)

    def test_what_a_speaker_plays(self):
        pick = random.Random(20261225)
        queues = ['101', 'https://other.example/q?x=1', 'watchlist:evening_2', 'watchlist:bad id', '', None]
        times = ['06:00', '09:15', '19:30', '22:00', '', None]

        def maybe(target, key, values):
            if pick.random() < 0.7:
                target[key] = pick.choice(values)

        lines, expected, labels = [], [], []
        for number in range(70):
            device = {'slot': 1}
            for key, values in (('queue', queues), ('shuffle', [True, False, None]), ('bumper', queues),
                                ('alternate_queue', queues), ('alternate_shuffle', [True, False]),
                                ('alternate_start', times), ('alternate_end', times)):
                maybe(device, key, values)
            for _ in range(pick.choice([0, 0, 1, 2])):
                schedule = {}
                for key, values in (('start', times), ('end', times), ('queue', queues), ('shuffle', [True, False]), ('bumper', queues)):
                    maybe(schedule, key, values)
                device.setdefault('schedules', []).append(schedule)
            phase = 'primary'
            if number % 9 == 0:
                device.update(queue='101', wind_down={'fallback_queue': '202'})
                phase = pick.choice(['primary', 'fallback'])
            now = datetime(2026, 1, 5, pick.randrange(24), pick.choice([0, 14, 15, 30, 59]))
            lines += [f'mkdir -p "$BASE_DIR/slots/1"; echo {quote(json.dumps({"phase": phase}))} > "$BASE_DIR/slots/1/session.json"',
                      f'T_TIME={now:%H:%M:%S}; D={quote(json.dumps(device))}']
            for name, answer in (('selected_queue', selection.queue_for(device, now, phase, BASE)),
                                 ('selected_shuffle', selection.shuffle_for(device, now, phase)),
                                 ('selected_bumper', selection.bumper_for(device, now, BASE))):
                lines.append(f'out "$({name} "$D")"')
                expected.append('' if answer is None else flag(answer))
                labels.append((name, now, phase, device))
        self.settings([{'slot': 1}])
        self.same(lines, expected, labels)

    def test_overrides(self):
        device = {'slot': 1, 'volume': {'default': 50, 'min': 10, 'max': 60, 'explicit_max': 85}}
        self.settings([device])
        arms = Arms(self.base, clock=lambda: 1000)
        plays = [{}, {'volume': 5}, {'volume': 95}, {'volume': 95, 'volume_explicit': True}, {'shuffle': True}, {'shuffle': False},
                 {'start': 'plex:12 é/&'}, {'shuffle': True, 'start': '7', 'start_seconds': '12.5', 'minutes': 5}, {'dispatch_id': 'd1'}]
        for queue in ('55', 'https://a.example/q?shuffle=false&k=1&start=3', 'watchlist:no good', ''):
            for play in plays:
                made = arms.arm(1, queue, source='test', **play)
                answers = script(self.base, [
                    'out "$(armed_queue_url 1)"', 'out "$(effective_shuffle 1 true)"', 'out "$(armed_start_volume 1 10 60)"',
                    'out "$(slot_ceiling 1 60)"', 'out "$(cast_id_of 1)"', 'T_EPOCH=$(( $(armed_field 1 expires_at) ))',
                    'rc armed_expired 1', 'T_EPOCH=$((T_EPOCH + 1))', 'rc armed_expired 1', f'mark_armed_played 1 {quote(made["cast_id"])}'])
                volume = selection.armed_volume(made, 10, 60)
                self.assertEqual([selection.armed_queue(made, BASE) or '', flag(selection.playlist_shuffle(made, True)),
                                  '' if volume is None else str(volume), str(selection.volume_ceiling(device, made)),
                                  made['cast_id'], 'no', 'yes'], answers, (queue, play))
                self.assertEqual('dispatch_id' not in play, arms.read(1)['played'])

    def test_the_script_and_the_program_write_the_same_override(self):
        self.settings([{'slot': 1}, {'slot': 2}])
        arms = Arms(self.base, clock=lambda: 1000)
        cases = [(('55', 40, 90, 'cli', True, 60, 'true', '7', 'true', '12.5', 'd1'),
                  dict(volume=40, minutes=90, source='cli', lit_by_play=True, wake_seconds=60, shuffle=True, start='7',
                       volume_explicit=True, start_seconds='12.5', dispatch_id='d1')),
                 (('55', '', '', 'cli', 'false', '', '', '', '', 'soon'), dict(source='cli', start_seconds='soon'))]
        for words, play in cases:
            script(self.base, ['cast_now() { echo 1000; }', 'arm_slot 1 ' + ' '.join(quote(flag(w)) for w in words)])
            theirs, ours = arms.read(1), arms.arm(2, '55', **play)
            for arm in (theirs, ours):
                self.assertTrue(arm.pop('cast_id'))
            self.assertEqual(theirs, ours)

    def test_where_it_resumes(self):
        folder = self.base / 'slots' / '1'
        folder.mkdir(parents=True)
        playlist = folder / 'playlist.m3u'
        playlist.write_text('#EXTM3U\n/c/11.mp3\n\n#x\n/c/22.mp3\n/c/33.mp3\n')
        tracks = resume.entries(playlist)
        self.assertEqual(3, len(tracks))
        lines, expected, labels = [f'P={quote(playlist)}'], [], []
        for duration in ('75.5', ''):
            lines.append(f'T_DURATION={quote(duration)}')
            for track in ('0', '2', '3', '-1', 'x', ''):
                for position in ('0', '12.25', '75.5', '4847', '-0.000000', '-3', 'nan'):
                    lines.append(f'sanitize_resume "$P" {quote(track)} {quote(position)}')
                    place, at = resume.clamp(tracks, track, position, lambda _entry: duration)
                    # The script reads an empty track number as the first track.
                    if track == '':
                        place, at = resume.clamp(tracks, '0', position, lambda _entry: duration)
                    expected.append(f'{place} {at}')
                    labels.append((duration, track, position))
        for identity in ('22', '99', ''):
            lines += [f'echo {quote(json.dumps({"track_id": identity} if identity else {}))} > "$BASE_DIR/slots/1/state.json"',
                      'resume_index_by_id "$BASE_DIR/slots/1" 2 9.5']
            expected.append('{} {}'.format(*resume.by_track(tracks, {'track_id': identity}, 2, 9.5)))
            labels.append(('by id', identity))
        for mode in ('off', 'one', 'all', 'odd'):
            lines.append(f'out "$(repeat_launch_flags {mode} | paste -sd " " -)"')
            expected.append(' '.join(resume.repeat_flags(mode)))
            labels.append(('repeat', mode))
        self.same(lines, expected, labels)


class Overrides(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.now = 1000
        self.arms = Arms(self._tmp.name, clock=lambda: self.now)

    def test_a_new_play_keeps_the_light_claim_of_the_one_it_replaces(self):
        self.arms.arm(1, 'a', lit_by_play=True)
        self.arms.update(1, lambda arm: {**arm, 'light_pending': True, 'light_pending_at': 990})
        arm = self.arms.arm(1, 'b')
        self.assertEqual((True, True, 990), (arm['lit_by_play'], arm['light_pending'], arm['light_pending_at']))
        self.now += 100000
        self.assertFalse(self.arms.arm(1, 'c')['lit_by_play'])

    def test_a_stop_is_never_undone_by_a_change_in_flight(self):
        for _ in range(30):
            self.arms.arm(1, 'a')
            workers = [threading.Thread(target=self.arms.update, args=(1, lambda arm: {**arm, 'n': 1})) for _ in range(6)]
            workers.insert(3, threading.Thread(target=self.arms.take, args=(1,)))
            for worker in workers:
                worker.start()
            for worker in workers:
                worker.join()
            self.assertFalse(self.arms.is_armed(1))

    def test_an_old_play_cannot_mark_the_new_one_as_played(self):
        old = self.arms.arm(1, 'a')['cast_id']
        self.arms.arm(1, 'b')
        self.arms.mark_played(1, old)
        self.assertFalse(self.arms.read(1)['played'])

    def test_an_unreadable_override_still_counts_as_armed(self):
        self.arms.arm(1, 'a')
        self.arms.path(1).write_text('{')
        self.assertTrue(self.arms.is_armed(1))
        self.assertIsNone(self.arms.read(1))
        self.assertFalse(self.arms.update(1, dict))


if __name__ == '__main__':
    unittest.main()
