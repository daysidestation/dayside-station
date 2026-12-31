"""Builds a speaker's playlist: the first track now, the rest while it plays.

Files in slots/<N>/: playlist.m3u is what the player loads. .membership says what
the station's queue held, .queue_ids every track in it, .playlist_queue where it
came from, .playlist_order the order to go back to, and .bg_done that every track
has arrived.
"""
from contextlib import contextmanager
import hashlib
from pathlib import Path
import random
import re
import threading
from urllib.parse import parse_qs, urlsplit

from cache_keys import cache_key_for_content, queue_rows
from . import resume
from .station import Unavailable

PRIMED = 1
WARM_SECONDS = 120


def is_shuffled(url):
    """The station deals this queue in a new order on every fetch."""
    return re.search(r'[?&]shuffle=(true|1)(&|$)', url) is not None


def membership(queue, shuffled):
    """Changes when a track is added, removed or moved; for a shuffled queue, not when it is only moved."""
    ids = [_text(item.get('contentId')) for item in queue['items'] if isinstance(item, dict)]
    if shuffled:
        ids.sort(key=str.encode)
    return hashlib.sha1(''.join(f'{identity}\n' for identity in ids).encode()).hexdigest()[:12]


def _text(value):
    return 'null' if value is None else str(value)


def _bare(identity):
    return _text(identity).removeprefix('plex:').removesuffix('.mp3')


def start_index(queue, wanted):
    """Where a play that named its first item begins: the station's answer, else the item itself."""
    place = queue.get('startIndex')
    place = place if isinstance(place, int) and not isinstance(place, bool) and place >= 0 else 0
    if not wanted:
        return place
    ids = [_bare(item.get('contentId')) if isinstance(item, dict) else None for item in queue['items']]
    if place < len(ids) and ids[place] == _bare(wanted):
        return place
    return ids.index(_bare(wanted)) if _bare(wanted) in ids else place


class Superseded(Exception):
    """A stop or a newer play took over."""


class Playlists:
    """`log(who, event, **details)` records an event. `append(slot, path)` tells a running player."""

    def __init__(self, base, station, cache, log, append=lambda slot, path: None, rng=None):
        self._slots, self._station, self._cache, self._log = Path(base) / 'slots', station, cache, log
        self._append, self._random = append, rng or random.SystemRandom()
        self._guard, self._current = threading.Lock(), {}

    def folder(self, slot):
        return self._slots / str(slot)

    def prepare(self, slot, who, url, *, shuffle=False, bumper='', start='', fresh=False, wind_down=None,
                wanted=lambda: True, on_error=None):
        """Fetch a queue and write its playlist. False when there is nothing to play.

        `wind_down` is the profile's phase for a wind-down speaker: it gets every track
        before it starts, and its main queue is played whole or not at all.
        """
        folder = self.folder(slot)
        folder.mkdir(parents=True, exist_ok=True)
        self.cancel(slot)
        selection = start or parse_qs(urlsplit(url).query).get('start', [''])[0]
        try:
            queue = self._station.queue(url)
        except Unavailable as problem:
            usable = not fresh and not selection and self._usable(folder) and (wind_down is None or self._source(slot) == url)
            self._log(who, 'queue.unavailable', slot=slot, reason=str(problem), using='cached' if usable else 'nothing')
            return usable
        rows = list(queue_rows(queue))
        requested = cache_key_for_content(selection) or cache_key_for_content(_bare(selection))
        if (selection and not any(row[0] == requested for row in rows)) or (fresh and not rows):
            if on_error:
                on_error('missing-media')
            return False
        # Rotate after shuffle. A start names an item, never a hint to skip to its neighbour.
        if not self._build(slot, who, rows, lead=requested, shuffle=shuffle, bumper=bumper, wind_down=wind_down,
                           wanted=wanted, required=fresh or bool(selection), on_error=on_error,
                           baseline=membership(queue, is_shuffled(url))):
            return False
        (folder / '.playlist_queue').write_text(url)
        return True

    def rebuild(self, slot, who, queue, *, shuffled, shuffle=False, lead='', wind_down=None, from_lead=False):
        """Write the playlist again after the station's queue changed, starting from the playing track.

        `from_lead` leaves that track first for good: a new random order has nothing before it.

        No bumper: that is a way in, and this speaker is already playing.
        """
        self.cancel(slot)
        return self._build(slot, who, list(queue_rows(queue)), shuffle=shuffle, lead=lead, wind_down=wind_down,
                           baseline=membership(queue, shuffled), from_lead=from_lead)

    def reorder(self, slot, who, url, *, shuffle, from_lead, lead):
        """Write the playlist again in the other order, starting from the playing track. False when it cannot be read."""
        try:
            queue = self._station.queue(url)
        except Unavailable:
            self._log(who, 'queue.unavailable', slot=slot, using='current')
            return False
        if not self.rebuild(slot, who, queue, shuffled=is_shuffled(url), shuffle=shuffle, lead=lead, from_lead=from_lead):
            return False
        (self.folder(slot) / '.playlist_queue').write_text(url)
        return True

    def changed(self, slot, who, url):
        """The queue, when the station's differs from what this playlist was made of; else None."""
        try:
            queue = self._station.queue(url)
        except Unavailable:
            self._log(who, 'reconcile.skip', reason='api_down')
            return None
        now, path = membership(queue, is_shuffled(url)), self.folder(slot) / '.membership'
        try:
            before = path.read_text().strip()
        except OSError:
            before = ''
        if not before:
            path.write_text(now + '\n')  # nothing to compare with yet
        if before in ('', now):
            return None
        self._log(who, 'playlist.drift', membership_hash=f'{before}-{now}')
        return queue

    def _build(self, slot, who, rows, *, baseline, shuffle=False, bumper='', lead='', wind_down=None,
               wanted=lambda: True, required=False, on_error=None, from_lead=False):
        folder = self.folder(slot)
        if not rows:
            return False
        order = None
        if shuffle:
            self._random.shuffle(rows)
        place = next((i for i, row in enumerate(rows) if row[0] == lead), 0) if lead else 0
        if place:
            order = None if from_lead else [row[0] for row in rows]
            rows = rows[place:] + rows[:place]
            self._log(who, 'playlist.lead', index=place)
        selected = rows[0][0] if required else None
        way_in = self._bumper(slot, who, bumper)
        if way_in:
            rows = [way_in, *(row for row in rows if row[0] != way_in[0])]
        count = len(rows) if wind_down is not None else min(len(rows), PRIMED + bool(way_in))
        try:
            ready, rest = self._prime(who, rows, count, wind_down not in (None, 'fallback'), wanted, selected, on_error)
        except Superseded:
            return False
        if not ready:
            self._log(who, 'playlist.empty', slot=slot, total=len(rows))
            return False
        (folder / '.bg_done').unlink(missing_ok=True)
        self._write(folder, ready)
        (folder / '.membership').write_text(baseline + '\n')
        (folder / '.queue_ids').write_text(''.join(f'{row[0]}\n' for row in rows))
        if order:
            (folder / '.playlist_order').write_text(''.join(f'{key}\n' for key in order))
        else:
            (folder / '.playlist_order').unlink(missing_ok=True)
        with self._guard:
            self._current[slot] = {'rest': rest, 'stopped': False}
        self._log(who, 'playlist.primed', primed=len(ready), total=len(rows))
        return True

    def _prime(self, who, rows, count, whole, wanted, selected, on_error):
        ready = []
        for place, (key, path, title) in enumerate(rows):
            if len(ready) == count:
                return ready, rows[place:]
            if not wanted():
                raise Superseded
            options = {'on_error': on_error} if key == selected and on_error else {}
            if file := self._cache.get(key, self._station.address(path), who, **options):
                ready.append((title, str(file)))
                continue
            self._log(who, 'prime.skip', plex_id=key, reason='cache_fail')
            if whole or key == selected:
                return [], []
        if not wanted():
            raise Superseded
        return ready, []

    def _bumper(self, slot, who, url):
        """The track that always comes first. Going without it beats not playing at all."""
        pending = self.folder(slot) / '.bumper_pending'
        if not url:
            pending.unlink(missing_ok=True)
            return None
        try:
            row = next(queue_rows(self._station.queue(url)), None)
        except Unavailable:
            self._log(who, 'bumper.fetch_failed', slot=slot)
            return None
        if row:
            pending.write_text(row[0] + '\n')  # it is dropped from the list once heard
            self._log(who, 'bumper.leading', slot=slot, plex_id=row[0])
        return row

    @staticmethod
    def _write(folder, tracks):
        temporary = folder / 'playlist.m3u.tmp'
        temporary.write_text('#EXTM3U\n' + ''.join(f'#EXTINF:-1,{title}\n{path}\n' for title, path in tracks))
        temporary.replace(folder / 'playlist.m3u')

    @contextmanager
    def _mine(self, job):
        """Hold the lists still while changing one, unless a newer play already replaced this job."""
        with self._guard:
            if job['stopped']:
                raise Superseded
            yield

    def cancel(self, slot):
        """Stop fetching the rest. Once this returns, the old job writes nothing more."""
        with self._guard:
            if job := self._current.pop(slot, None):
                job['stopped'] = True

    def finish(self, slot, who, wanted=lambda: True):
        """Fetch the rest, adding each track as it arrives. True once the whole playlist is there."""
        folder = self.folder(slot)
        with self._guard:
            job = self._current.get(slot)
        if job is None:
            return False
        try:
            for key, path, title in job['rest']:
                if job['stopped'] or not wanted():
                    return False
                file = self._cache.get(key, self._station.address(path), who)
                if not file:
                    self._log(who, 'bg.skip', plex_id=key, reason='cache_fail')
                    continue
                with self._mine(job):
                    if not wanted():
                        return False
                    with (folder / 'playlist.m3u').open('a') as playlist:
                        playlist.write(f'#EXTINF:-1,{title}\n{file}\n')
                self._append(slot, str(file))
            with self._mine(job):
                if not wanted():
                    return False
                self._restore_order(folder, who)
                (folder / '.bg_done').touch()
                del self._current[slot]
        except Superseded:
            return False
        self._log(who, 'bg.complete', file_count=len(resume.entries(folder / 'playlist.m3u')))
        return True

    def _restore_order(self, folder, who):
        """Back to the queue's own order. A track that is not in it, such as a bumper, stays first."""
        path = folder / '.playlist_order'
        if not path.exists():
            return
        rank = {key: place for place, key in enumerate(path.read_text().split('\n')[:-1])}
        tracks, title = [], ''
        for line in (folder / 'playlist.m3u').read_text().split('\n'):
            if line.startswith('#EXTINF:-1,'):
                title = line[len('#EXTINF:-1,'):]
            elif line and not line.startswith('#'):
                tracks.append((title, line))
        self._write(folder, sorted(tracks, key=lambda track: rank.get(resume.track_id(track[1]), -1)))
        path.unlink()
        self._log(who, 'playlist.order_restored')

    def _source(self, slot):
        try:
            return (self.folder(slot) / '.playlist_queue').read_text()
        except OSError:
            return None

    def _usable(self, folder):
        entries = resume.entries(folder / 'playlist.m3u')
        return bool(entries) and all(
            self._cache.path(resume.track_id(entry)) == Path(entry) and self._cache.is_valid(resume.track_id(entry))
            for entry in entries
        )

    def is_warm(self, slot, url, now):
        """A speaker back within two minutes, for the same queue, plays on from the list it had."""
        folder = self.folder(slot)
        if not (folder / '.bg_done').exists() or self._source(slot) != url:
            return False
        try:
            left = int((folder / '.last_teardown').read_text())
        except (OSError, ValueError):
            return False
        return int(now) - left <= WARM_SECONDS and self._usable(folder)

    def warm_first(self, who, url):
        """Cache the one track a play would start with. Changes no playlist."""
        try:
            queue = self._station.queue(url)
        except Unavailable:
            self._log(who, 'prewarm.cache', result='failed', why='queue')
            return
        start = parse_qs(urlsplit(url).query).get('start', [''])[0]
        if start:
            key = cache_key_for_content(start) or cache_key_for_content(_bare(start))
            row = next((row for row in queue_rows(queue) if row[0] == key), None)
        else:
            items, place = queue['items'], start_index(queue, '')
            row = next(queue_rows({'items': items[place:place + 1] or items[:1]}), None)
        if row is None:
            self._log(who, 'prewarm.cache', result='skipped', why='empty_queue')
        elif self._cache.get(row[0], self._station.address(row[1]), who):
            self._log(who, 'prewarm.cache', result='ok', plex_id=row[0])
        else:
            self._log(who, 'prewarm.cache', result='failed', plex_id=row[0], why='download')
