#!/usr/bin/env python3
"""The new player's downloads, audio cache and playlists. Uses a web server on this machine only."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import wave
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from urllib import request

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from hub import cache as cache_module, playlists as playlists_module, resume  # noqa: E402
from hub.cache import Cache  # noqa: E402
from hub.playlists import Playlists  # noqa: E402
from hub.station import Station, Unavailable, _Redirects  # noqa: E402


def audio(samples=2400):
    result = io.BytesIO()
    with wave.open(result, 'wb') as out:
        out.setparams((1, 2, 8000, 0, 'NONE', ''))
        out.writeframes(b'\x00\x10\x00\xf0' * (samples // 2))
    return result.getvalue()


AUDIO = audio()
MANIFEST = b'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nrelative/index.m3u8\n'.ljust(159)
RENDITION = '/api/v1/proxy/audio/plex/7?stream=audio'



def queue(*ids, **more):
    return {'items': [{'contentId': f'plex:{i}', 'mediaUrl': f'/media/{i}', 'title': f'Title {i}'} for i in ids], **more}


class FakeStation(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def _answer(self, body):
        self.server.asked.append((self.command, self.path, self.headers.get('Authorization')))
        answer = self.server.answers.get(self.path)
        if answer is None:
            return self.send_error(404)
        status, headers, content = answer if isinstance(answer, tuple) else (200, {}, answer)
        content = json.dumps(content).encode() if isinstance(content, dict) else content
        self.send_response(status)
        for name, value in ({'Content-Length': str(len(content))} | headers).items():
            if value is not None:
                self.send_header(name, value)
        self.end_headers()
        if body:
            self.wfile.write(content)

    def do_GET(self):
        self._answer(True)

    def do_HEAD(self):
        self._answer(False)


class Case(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), FakeStation)
        self.server.daemon_threads = True
        self.server.answers, self.server.asked = {}, []
        threading.Thread(target=self.server.serve_forever, args=(0.01,), daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.events, self.now = [], 1000
        self.url = f'http://127.0.0.1:{self.server.server_port}'
        self.station = Station(self.url)
        self.cache = Cache(self.base, self.station, self.log, clock=lambda: self.now)
        self.added = []
        self.lists = Playlists(self.base, self.station, self.cache, self.log, append=lambda slot, path: self.added.append(path))
        self.folder = self.base / 'slots' / '1'
        self.folder.mkdir(parents=True)

    def log(self, who, event, **details):
        self.events.append((event, details))

    def named(self, event):
        return [details for name, details in self.events if name == event]

    def serve(self, *ids, path='/queue', **more):
        self.server.answers[path] = queue(*ids, **more)
        for identity in ids:
            self.server.answers.setdefault(f'/media/{identity}', AUDIO)
        return self.url + path

    def ids(self):
        return [resume.track_id(entry) for entry in resume.entries(self.folder / 'playlist.m3u')]


class Requests(Case):
    def test_the_key_goes_only_to_the_station_over_https(self):
        key = self.base / 'hub.key'
        key.write_text('Authorization: Bearer synthetic\n')
        station = Station('https://station.test', named_base='https://other-name.test/', key_file=key)
        for url in ('https://station.test/api', 'https://other-name.test/api'):
            self.assertEqual(('Authorization', 'Bearer synthetic'), station._key(url))
        for url in ('http://station.test/api', 'https://elsewhere.test/api', 'https://station.test.elsewhere.test/api'):
            self.assertIsNone(station._key(url), url)

    def test_a_redirect_to_another_host_loses_the_key(self):
        asked = request.Request('https://station.test/a', headers={'Authorization': 'x'})
        moved = _Redirects('Authorization').redirect_request
        self.assertTrue(moved(asked, None, 302, '', {}, 'https://station.test/b').has_header('Authorization'))
        for url in ('https://elsewhere.test/b', 'http://station.test/b'):
            self.assertFalse(moved(asked, None, 302, '', {}, url).has_header('Authorization'), url)

    def test_the_second_address_is_tried(self):
        self.serve('1')
        station = Station('http://127.0.0.1:9', fallback_base=self.url)
        self.assertEqual(1, len(station.queue('http://127.0.0.1:9/queue')['items']))
        with self.assertRaises(Unavailable):
            Station('http://127.0.0.1:9').queue('http://127.0.0.1:9/queue')

    def test_a_refusal_or_missing_track_is_not_retried_anonymously(self):
        station = Station(self.url, fallback_base=self.url + '/fallback')
        self.server.answers['/fallback/stream'] = AUDIO
        self.serve('1', path='/fallback/queue')
        # A missing media source arrives at the hub as 503, not the upstream 404.
        for status in (401, 403, 404, 503):
            with self.subTest(status=status):
                self.server.asked.clear()
                self.server.answers['/stream'] = self.server.answers['/queue'] = (status, {}, b'')
                with self.assertRaises(Unavailable):
                    station.facts(self.url + '/stream')
                with self.assertRaises(Unavailable):
                    station.queue(self.url + '/queue')
                self.assertEqual([('HEAD', '/stream', None), ('GET', '/queue', None)], self.server.asked)

    def test_an_answer_that_is_not_a_queue_is_refused(self):
        station = Station(self.url, fallback_base=self.url + '/fallback')
        self.serve('1', path='/fallback/queue')
        for answer in (b'<html>', {'items': 'x'}, b'[]'):
            self.server.answers['/queue'] = answer
            with self.assertRaises(Unavailable):
                station.queue(self.url + '/queue')


class Store(Case):
    def get(self, key='7'):
        return self.cache.get(key, f'{self.url}/media/{key}', 'test')

    def test_manifest_is_not_audio(self):
        for body in (MANIFEST, b'\xef\xbb\xbf  \n' + MANIFEST.ljust(32768), b'<html>Error', b'{"error":1}',
                     AUDIO[:100], b'not media'.ljust(5000)):
            with self.subTest(prefix=body[:16]):
                self.events.clear()
                self.server.answers['/media/7'] = body
                self.assertIsNone(self.get())
                self.assertFalse(self.cache.path('7').exists())
                self.assertFalse(self.named('cache.download'))
                self.assertEqual(['unsupported-media'], [e['reason'] for e in self.named('cache.download_fail')])
        self.assertFalse(any('relative' in path for _, path, _ in self.server.asked))

    def test_short_audio_without_length(self):
        self.server.answers['/media/7'] = (200, {'Content-Length': None}, audio(160))
        self.assertEqual(audio(160), self.get().read_bytes())

    def test_legacy_manifest_is_not_left_as_audio_on_failed_repair(self):
        self.cache.folder.mkdir()
        self.cache.path('7').write_bytes(MANIFEST)
        self.cache._record('7', len(MANIFEST), '', self.url + '/media/7')
        self.server.answers['/media/7'] = MANIFEST
        self.assertIsNone(self.get())
        self.assertFalse(self.cache.path('7').exists())
        self.assertFalse(self.cache.facts('7'))

    def test_single_repair(self):
        self.cache.folder.mkdir()
        self.cache.path('7').write_bytes(MANIFEST)
        self.cache._record('7', len(MANIFEST), '', self.url + '/media/7')
        self.server.answers['/media/7'] = AUDIO
        with ThreadPoolExecutor(8) as pool:
            self.assertEqual([AUDIO] * 8, list(pool.map(lambda _: self.get().read_bytes(), range(8))))
        self.assertEqual([('GET', '/media/7', None)], self.server.asked)

    def test_manifest_retries_only_the_same_items_audio(self):
        self.server.answers.update({'/media/7': MANIFEST, RENDITION: AUDIO})
        self.assertEqual(AUDIO, self.get().read_bytes())
        self.assertEqual(['/media/7', RENDITION], [path for _, path, _ in self.server.asked])
        self.assertEqual(self.url + RENDITION, self.cache.facts('7')['source_url'])

    def test_failed_replacement_keeps_verified_file(self):
        self.server.answers['/media/7'] = AUDIO
        path = self.get()
        self.server.answers['/media/7'] = MANIFEST
        self.assertFalse(self.cache.replace('7', self.url + '/media/7', 'test'))
        self.assertEqual(AUDIO, path.read_bytes())
        self.assertTrue(self.cache.is_valid('7'))
        path.write_bytes(MANIFEST.ljust(len(AUDIO)))
        self.assertFalse(self.cache.is_valid('7'))

    def test_a_file_is_fetched_once(self):
        self.server.answers['/media/7'] = AUDIO
        workers = [threading.Thread(target=self.get) for _ in range(8)]
        for worker in workers:
            worker.start()
        for worker in workers:
            worker.join()
        self.assertEqual(AUDIO, self.get().read_bytes())
        self.assertEqual(1, len(self.server.asked))

    def test_bad_downloads_are_refused(self):
        for answer in ((200, {'Content-Length': '9999'}, AUDIO), (200, {'Content-Length': None}, b'tiny'), (500, {}, AUDIO)):
            self.server.answers['/media/7'] = answer
            self.assertIsNone(self.get())
            self.assertEqual([], list(self.cache.folder.glob('*.mp3*')))
        self.assertIsNone(self.cache.get('../7', self.url, 'test'))

    def test_a_damaged_file_is_fetched_again(self):
        self.server.answers['/media/7'] = AUDIO
        self.get().write_bytes(b'cut short')
        self.assertEqual(AUDIO, self.get().read_bytes())

    def test_a_file_changed_on_the_server_is_replaced(self):
        self.server.answers['/media/7'] = AUDIO
        self.get()
        self.cache.check_source('7', self.url + '/media/7', 'test')
        self.assertEqual([], self.named('cache.content_changed'))
        self.server.answers['/media/7'] = audio(3000)
        self.cache.check_source('7', self.url + '/media/7', 'test')
        self.assertEqual(audio(3000), self.cache.path('7').read_bytes())

    def fill(self, *ids, used):
        self.cache.folder.mkdir(exist_ok=True)
        for identity in ids:
            path = self.cache.path(identity)
            path.write_bytes(AUDIO)
            os.utime(path, (used, used))

    def test_only_old_files_no_playlist_names_are_deleted(self):
        self.now = 100 * 86400
        self.fill('1', '2', used=0)
        self.fill('3', used=self.now - 86400)
        (self.folder / 'playlist.m3u').write_text(f'#EXTM3U\n{self.cache.path("1")}\n')
        self.cache.sweep()
        self.assertEqual(['1.mp3', '3.mp3'], sorted(path.name for path in self.cache.folder.glob('*.mp3')))

    def test_a_full_cache_drops_the_longest_unused_and_never_a_live_one(self):
        self.addCleanup(setattr, cache_module, 'MAX_BYTES', cache_module.MAX_BYTES)
        self.now = 1000
        for place, identity in enumerate(('1', '2', '3')):
            self.fill(identity, used=100 + place)
        cache_module.MAX_BYTES = self.cache._total() - 1
        self.cache.sweep()
        self.assertEqual(3, len(list(self.cache.folder.glob('*.mp3'))), 'nothing is live yet, so it waits')
        (self.folder / 'playlist.m3u').write_text(f'#EXTM3U\n{self.cache.path("1")}\n')
        self.cache.sweep()
        self.assertEqual(['1.mp3', '3.mp3'], sorted(path.name for path in self.cache.folder.glob('*.mp3')))

    def test_every_live_file_is_checked_in_turn(self):
        ids = [str(100 + i) for i in range(40)]
        self.server.answers.update({f'/media/{i}': AUDIO for i in ids})
        for identity in ids:
            self.get(identity)
        (self.folder / 'playlist.m3u').write_text('\n'.join(str(self.cache.path(i)) for i in ids))
        self.server.asked.clear()
        for _ in range(14):
            self.cache.check_some_sources()
        self.assertEqual({f'/media/{i}' for i in ids}, {path for method, path, _ in self.server.asked if method == 'HEAD'})


class Lists(Case):
    def test_the_first_track_is_ready_at_once_and_the_rest_follow(self):
        url = self.serve('1', '2', '3')
        self.assertTrue(self.lists.prepare(1, 'test', url))
        self.assertEqual(['1'], self.ids())
        self.assertFalse((self.folder / '.bg_done').exists())
        self.assertTrue(self.lists.finish(1, 'test'))
        self.assertEqual(['1', '2', '3'], self.ids())
        self.assertEqual(['2.mp3', '3.mp3'], [Path(path).name for path in self.added])
        self.assertTrue((self.folder / '.bg_done').exists())
        self.assertFalse(self.lists.finish(1, 'test'), 'there is nothing left to do')

    def test_a_named_start_plays_first_then_the_queue_goes_back_in_order(self):
        for answer, start in (({'startIndex': 2}, ''), ({}, 'plex:3'), ({'startIndex': 1}, '3')):
            url = self.serve('1', '2', '3', '4', path='/queue?start=3', **answer)
            self.assertTrue(self.lists.prepare(1, 'test', url, start=start))
            self.assertEqual(['3'], self.ids())
            self.lists.finish(1, 'test')
            self.assertEqual(['1', '2', '3', '4'], self.ids())

    def test_a_new_order_starts_from_the_playing_track(self):
        self.lists._random = type('Reverse', (), {'shuffle': staticmethod(list.reverse)})
        url = self.serve('1', '2', '3', '4')
        self.assertTrue(self.lists.prepare(1, 'test', url))
        self.lists.finish(1, 'test')
        # Shuffled: the playing track, then every other one. Nothing stands before it.
        self.assertTrue(self.lists.reorder(1, 'test', url, shuffle=True, from_lead=True, lead='2'))
        self.lists.finish(1, 'test')
        self.assertEqual(['2', '1', '4', '3'], self.ids())
        # In order again: each track is back in its own place.
        self.assertTrue(self.lists.reorder(1, 'test', url, shuffle=False, from_lead=False, lead='2'))
        self.lists.finish(1, 'test')
        self.assertEqual(['1', '2', '3', '4'], self.ids())
        self.assertFalse(self.lists.reorder(1, 'test', url + '-gone', shuffle=True, from_lead=True, lead='2'))
        self.assertEqual(['1', '2', '3', '4'], self.ids())

    def test_selected_entry_overrides_bad_index_and_shuffle_and_must_exist(self):
        self.lists._random = type('Reverse', (), {'shuffle': staticmethod(list.reverse)})
        for path, start in (('/queue?start=2', ''), ('/queue', 'plex:2')):
            url = self.serve('1', '2', '3', path=path, startIndex=0)
            self.assertTrue(self.lists.prepare(1, 'test', url, start=start, shuffle=True))
            self.assertEqual(['2'], self.ids())
            self.lists.finish(1, 'test')
            self.assertEqual(['3', '2', '1'], self.ids())
            for items in ([{'contentId': 'plex:2'}], [{'mediaUrl': '/media/2'}], []):
                self.server.answers[path] = queue('1', '3')
                self.server.answers[path]['items'].extend(items)
                errors = []
                self.assertFalse(self.lists.prepare(1, 'test', url, start=start, on_error=errors.append))
                self.assertEqual(['missing-media'], errors)

    def test_a_queue_that_did_not_ask_for_a_start_begins_at_the_top(self):
        self.lists.prepare(1, 'test', self.serve('1', '2', startIndex=1))
        self.assertEqual(['1'], self.ids())

    def test_the_bumper_comes_first_once(self):
        way_in = self.serve('2', path='/bumper')
        self.lists.prepare(1, 'test', self.serve('1', '2', '3'), bumper=way_in)
        self.assertEqual(['2', '1'], self.ids())
        self.assertEqual('2\n', (self.folder / '.bumper_pending').read_text())
        self.lists.finish(1, 'test')
        self.assertEqual(['2', '1', '3'], self.ids())
        self.assertTrue(self.lists.prepare(1, 'test', self.url + '/queue', bumper=self.url + '/missing'))
        self.assertEqual(['1'], self.ids())

    def test_a_track_that_cannot_be_had_is_skipped(self):
        url = self.serve('1', '2', '3', '4')
        self.server.answers['/media/1'] = self.server.answers['/media/3'] = None
        self.assertTrue(self.lists.prepare(1, 'test', url))
        self.lists.finish(1, 'test')
        self.assertEqual(['2', '4'], self.ids())
        self.server.answers = {'/queue': queue('8', '9')}
        self.assertFalse(self.lists.prepare(1, 'test', url))

    def test_wind_down_has_every_track_first_and_the_main_queue_is_whole(self):
        url = self.serve('1', '2', '3')
        self.assertTrue(self.lists.prepare(1, 'test', url, wind_down='primary'))
        self.assertEqual(['1', '2', '3'], self.ids())
        self.cache.path('2').unlink()
        self.server.answers['/media/2'] = None
        self.assertFalse(self.lists.prepare(1, 'test', url, wind_down='primary'))
        self.assertTrue(self.lists.prepare(1, 'test', url, wind_down='fallback'))
        self.assertEqual(['1', '3'], self.ids())

    def test_url_start_fails_instead_of_substituting_neighbor(self):
        url = self.serve('1', '2', '3', path='/queue?start=3', startIndex=2)
        self.server.answers['/media/3'] = MANIFEST
        errors = []
        self.assertFalse(self.lists.prepare(1, 'test', url, on_error=errors.append))
        self.assertEqual(['unsupported-media'], errors)
        self.assertEqual([], self.ids())
        self.assertFalse(any(path == '/media/1' for _, path, _ in self.server.asked))

    def test_expired_playlist_does_not_probe_audio(self):
        url = self.serve('1')
        self.lists.prepare(1, 'test', url)
        self.lists.finish(1, 'test')
        (self.folder / '.last_teardown').write_text('1000\n')
        self.cache.is_valid = lambda _: self.fail('expired playlist read cache')
        self.assertFalse(self.lists.is_warm(1, url, 1001 + playlists_module.WARM_SECONDS))

    def test_explicit_start_reports_unsupported_media_without_skipping(self):
        url = self.serve('7', '8')
        self.server.answers.update({'/media/7': MANIFEST, RENDITION: MANIFEST})
        errors = []
        self.assertFalse(self.lists.prepare(1, 'test', url, fresh=True, on_error=errors.append))
        self.assertEqual(['unsupported-media'], errors)
        self.assertEqual([], self.ids())
        self.assertEqual(['/queue', '/media/7', RENDITION], [path for _, path, _ in self.server.asked])

    def test_warm_and_offline_lists_reject_stale_manifests(self):
        url = self.serve('7')
        self.lists.prepare(1, 'test', url)
        self.lists.finish(1, 'test')
        (self.folder / '.last_teardown').write_text('1000\n')
        self.cache.path('7').write_bytes(MANIFEST.ljust(len(AUDIO)))
        self.server.answers.clear()
        self.assertFalse(self.lists.is_warm(1, url, 1001))
        self.assertFalse(self.lists.prepare(1, 'test', url))

    def test_without_the_station_the_last_list_plays(self):
        url = self.serve('1', '2')
        self.lists.prepare(1, 'test', url)
        self.lists.finish(1, 'test')
        self.server.answers.clear()
        self.assertTrue(self.lists.prepare(1, 'test', url))
        self.assertTrue((self.folder / '.bg_done').exists(), 'the list is still complete')
        self.assertFalse(self.lists.prepare(1, 'test', url, fresh=True))
        self.assertTrue(self.lists.prepare(1, 'test', url, wind_down='primary'))
        self.assertFalse(self.lists.prepare(1, 'test', self.url + '/other', wind_down='primary'))

    def test_a_newer_play_is_never_mixed_with_the_old_one(self):
        old, new = self.serve('1', '2', '3', path='/old'), self.serve('7', '8', path='/new')
        self.lists.prepare(1, 'test', old)
        began, go_on, get = threading.Event(), threading.Event(), self.cache.get

        def slow(key, *rest):
            if key == '2':
                began.set()
                go_on.wait(5)
            return get(key, *rest)
        self.cache.get = slow
        worker = threading.Thread(target=self.lists.finish, args=(1, 'test'))
        worker.start()
        began.wait(5)
        self.lists.prepare(1, 'test', new)
        go_on.set()
        worker.join()
        self.assertEqual(['7'], self.ids())
        self.assertFalse((self.folder / '.bg_done').exists())
        self.assertEqual([], self.added)
        self.lists.finish(1, 'test')
        self.assertEqual(['7', '8'], self.ids())

    def test_a_stopped_play_writes_nothing(self):
        url = self.serve('1', '2')
        self.assertFalse(self.lists.prepare(1, 'test', url, wanted=lambda: False))
        self.assertFalse((self.folder / 'playlist.m3u').exists())
        self.lists.prepare(1, 'test', url)
        self.assertFalse(self.lists.finish(1, 'test', wanted=lambda: False))
        self.assertEqual(['1'], self.ids())

    def test_a_changed_queue_is_rebuilt_around_the_playing_track(self):
        self.serve('1', '2', '3')
        self.assertTrue(self.lists.rebuild(1, 'test', queue('1', '2', '3'), shuffled=False, lead='2'))
        self.assertEqual(['2'], self.ids())
        self.lists.finish(1, 'test')
        self.assertEqual(['1', '2', '3'], self.ids())

    def test_a_quick_return_uses_the_list_it_had(self):
        url = self.serve('1', '2')
        self.lists.prepare(1, 'test', url)
        (self.folder / '.last_teardown').write_text('1000\n')
        self.assertFalse(self.lists.is_warm(1, url, 1001), 'still downloading')
        self.lists.finish(1, 'test')
        self.assertTrue(self.lists.is_warm(1, url, 1000 + playlists_module.WARM_SECONDS))
        self.assertFalse(self.lists.is_warm(1, url, 1001 + playlists_module.WARM_SECONDS))
        self.assertFalse(self.lists.is_warm(1, url + '?x', 1001))

    def test_warming_changes_no_playlist(self):
        self.lists.warm_first('test', self.serve('1', '2', startIndex=1))
        self.assertTrue(self.cache.is_valid('2'))
        self.assertEqual([], list(self.folder.iterdir()))


class ExpectedFiles(Case):
    """Many queues, and the files each must leave. Checked against the shell script this program replaced."""

    FILES = ('playlist.m3u', '.membership', '.queue_ids', '.playlist_queue', '.playlist_order', '.bumper_pending')
    WANTED = json.loads((HERE / 'fixtures' / 'player-playlists.json').read_text())

    def files(self):
        found = {}
        for path in self.folder.iterdir():
            if path.name in self.FILES:
                found[path.name] = path.read_text().replace(self.url, '<url>').replace(str(self.base), '<base>')
            path.unlink()
        return found

    def test_files(self):
        self.cache.get = lambda key, *_rest: None if key == '5' else self.base / 'cache' / f'{key}.mp3'
        odd = {'items': [{'contentId': 'plex:1', 'mediaUrl': '/m/1', 'title': 'Tab\there  é'}, {'contentId': 'x'},
                         {'contentId': 'media:a/b.mp3', 'mediaUrl': '/m/2'}, {'contentId': 9, 'mediaUrl': '/m/9'}]}
        queues = [queue('1'), queue('3', '1', '2'), queue('5', '1', '5', '2'), queue('1', '2', '3', startIndex=2), queue(),
                  queue('1', '2', '2', '3'), odd, queue('5')]
        made = {}
        for number, answer in enumerate(queues):
            for asks in ('', '?start=3', '?shuffle=true'):
                for start in ('', 'plex:3', '99') if 'start' in asks else ('',):
                    for bumper in ('', '/bumper'):
                        name = f'q{number}{asks}'
                        for path, content in ((name, answer), ('bumper', queue('2', '8'))):
                            self.server.answers[f'/{path}'] = content
                        ready = self.lists.prepare(1, 'test', f'{self.url}/{name}', start=start, bumper=bumper and self.url + bumper)
                        self.lists.finish(1, 'test')
                        files = self.files()
                        made[f'{name} {start} {bumper}'] = files if ready else None  # what a failed play leaves is never read
        self.assertEqual(self.WANTED, made)


if __name__ == '__main__':
    unittest.main()
