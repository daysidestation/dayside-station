from pathlib import Path
import unittest
from unittest.mock import patch

import web


class HttpDispatch(unittest.TestCase):
    def setUp(self):
        self.handler = web.Handler.__new__(web.Handler)
        self.handler._json = lambda data, status=200: (data, status)
        self.handler._run_hub_cmd = lambda cmd, **kwargs: cmd

    def test_validates_the_watchlist_id_and_passes_the_play_correlation(self):
        body = {'action': 'play', 'target': 'grey', 'content_id': 'watchlist:approved_list-1', 'dispatch_id': 'call-1'}
        self.handler._read_body = lambda: body
        self.assertEqual(self.handler._post_play_inner({})[len(web.HUB_COMMAND) - 1:], [
            'cmd', 'play', 'grey', 'watchlist:approved_list-1', '--dispatch-id', 'call-1',
        ])
        body['content_id'] = 'watchlist:../other'
        self.assertEqual(self.handler._post_play_inner({})[1], 400)
        body.update(content_id='42', dispatch_id='bad identifier')
        self.assertEqual(self.handler._post_play_inner({})[1], 400)

    def check_observation(self, *, frozen=False, entry=20, time=1.5, paused=False, idle=False, connected=True, pid=100, phase='loaded'):
        armed = {'dispatch_id': 'call-1'}
        if phase:
            armed['dispatch_progress'] = {'phase': phase, 'pid': 100, 'first_entry': 20}
        props = {
            'playlist-playing-pos': 0, 'playlist/0/id': entry, 'pause': paused,
            'core-idle': idle, 'playback-time': time, 'audio-out-params': {'samplerate': 48000},
        }
        samples = iter([time, time if frozen else time + .05])
        def read(_, cmd):
            return {'data': next(samples) if cmd[1] == 'playback-time' else props.get(cmd[1])}
        with patch.object(web, 'mpv_command', side_effect=read):
            return web.dispatch_observation(armed, pid, connected, Path('/unused'))

    def test_acknowledgement_old_playlist_paused_audio_and_another_pid_never_confirm(self):
        for kwargs in (
            {'phase': None}, {'frozen': True}, {'entry': 19}, {'time': 0}, {'paused': True},
            {'paused': None}, {'idle': True}, {'connected': False}, {'pid': 99}
        ):
            with self.subTest(kwargs=kwargs):
                self.assertEqual(self.check_observation(**kwargs), (None, None))

    def test_first_progress_logged_once_per_dispatch(self):
        with patch.object(web, 'spool_event') as event:
            web.note_first_progress('/fake', 'B', 'cast1', 100.5, 101.5)
            web.note_first_progress('/fake', 'B', 'cast1', 100.5, 102.5)
            web.note_first_progress('/fake', 'C', 'cast2', 104, 104.025)
        self.assertEqual(2, event.call_count)
        self.assertEqual({'dispatch_id': 'B', 'ms': 1000, 'monotonic_ms': 101500}, event.call_args_list[0].kwargs['data'])

    def test_reports_a_matching_playing_entry_or_explicit_connection_stage(self):
        self.assertEqual(self.check_observation(), ('call-1', 'started'))
        self.assertEqual(self.check_observation(phase='checking'), ('call-1', 'started'))
        self.assertEqual(self.check_observation(phase='checking', frozen=True), (None, None))
        self.assertEqual(self.check_observation(entry=23), (None, None))
        self.assertEqual(self.check_observation(phase='connecting', connected=False), ('call-1', 'connecting'))
        self.assertEqual(self.check_observation(phase='failed'), ('call-1', 'failed'))


if __name__ == '__main__':
    unittest.main()
