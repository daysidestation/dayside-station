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

    def check_observation(self, *, entry=20, time=1.5, paused=False, idle=False, connected=True, pid=100, phase='loaded'):
        armed = {'dispatch_id': 'call-1'}
        if phase:
            armed['dispatch_progress'] = {'phase': phase, 'pid': 100, 'first_entry': 20}
        props = {
            'playlist-playing-pos': 0, 'playlist/0/id': entry, 'pause': paused,
            'core-idle': idle, 'playback-time': time, 'audio-out-params': {'samplerate': 48000},
        }
        with patch.object(web, 'mpv_command', side_effect=lambda _, cmd: {'data': props.get(cmd[1])}):
            return web.dispatch_observation(armed, pid, connected, Path('/unused'))

    def test_acknowledgement_old_playlist_paused_audio_and_another_pid_never_confirm(self):
        for kwargs in (
            {'phase': None}, {'entry': 19}, {'time': 0}, {'paused': True},
            {'paused': None}, {'idle': True}, {'connected': False}, {'pid': 99}
        ):
            with self.subTest(kwargs=kwargs):
                self.assertEqual(self.check_observation(**kwargs), (None, None))

    def test_reports_a_matching_playing_entry_or_explicit_connection_stage(self):
        self.assertEqual(self.check_observation(), ('call-1', 'started'))
        self.assertEqual(self.check_observation(entry=23), ('call-1', 'started'))
        self.assertEqual(self.check_observation(phase='connecting', connected=False), ('call-1', 'connecting'))
        self.assertEqual(self.check_observation(phase='failed'), ('call-1', 'failed'))


if __name__ == '__main__':
    unittest.main()
