import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import web

MODULE = Path(__file__).resolve().parent


class ShellDispatch(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        (self.base / '.devices.runtime.json').write_text(json.dumps({
            'queue_base': 'https://station.example.test:8443/api/v1/queue/plex/',
            'devices': [],
        }))

    def shell(self, code):
        result = subprocess.run(
            ['bash', '-c', 'source "$1/playback-hub.sh"\n' + code, 'test', str(MODULE)],
            env=dict(os.environ, PLAYBACK_HUB_DIR=str(self.base)), capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def test_watchlist_url_comes_from_the_configured_origin(self):
        self.assertEqual(self.shell('resolve_queue_url watchlist:night_stories').strip(),
                         'https://station.example.test:8443/api/v1/queue/watchlist/night_stories')
        self.assertEqual(self.shell('resolve_queue_url 42').strip(),
                         'https://station.example.test:8443/api/v1/queue/plex/42')
        self.shell('! resolve_queue_url watchlist:../plex/42')

    def test_new_correlated_cast_cannot_fall_back_to_the_previous_playlist(self):
        self.shell('''
p=$(slot_dir 7)
mkdir -p "$p"
printf '%s\n' old-queue > "$p/playlist.m3u"
curl_api() { return 1; }
has_profile() { return 1; }
log() { :; }
fetch_and_cache 7 grey new-queue false
! fetch_and_cache 7 grey new-queue false "" true
''')

    def test_a_stale_worker_cannot_publish_phase_or_claim_a_player(self):
        armed = self.base / 'slots' / '7' / '.armed.json'
        self.shell('''
arm_slot 7 watchlist:night_stories "" "" api false "" "" "" false "" old-dispatch
old=$(cast_id_of 7)
arm_slot 7 42 "" "" api false "" "" "" false "" new-dispatch
current=$(cast_id_of 7)
record_dispatch_progress 7 "$old" connecting
record_dispatch_progress 7 "$old" loaded 123 42
record_dispatch_progress 7 "$current" loaded 456 54
''')
        record = json.loads(armed.read_text())
        self.assertTrue(record['played'])
        self.assertEqual(record['dispatch_id'], 'new-dispatch')
        self.assertEqual(record['dispatch_progress'], {'phase': 'loaded', 'pid': 456, 'first_entry': 54})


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
