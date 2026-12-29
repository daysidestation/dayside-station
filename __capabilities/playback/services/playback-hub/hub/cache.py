"""The hub's store of audio files, shared by every speaker. The only writer of its folder.

A file is live while some speaker's playlist names it. A live file is never deleted.
"""
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import time

from .arms import write_json
from .station import Unavailable

MAX_BYTES = 2 * 1024 ** 3
ORPHAN_DAYS = 7
CHECKS_PER_TICK = 12
TICKS_PER_PASS = 15

KEY = re.compile(r'[0-9]+|media-[0-9a-f]{64}')
_LIVE = re.compile(r'/.*/cache/([0-9]+|media-[0-9a-f]{64})\.mp3')


def media_problem(path: Path) -> str | None:
    """Decode a frame locally. Exclude playlist demuxers, even for disguised manifests."""
    try:
        with path.open('rb') as source:
            head = source.read(8192).lstrip().removeprefix(b'\xef\xbb\xbf').lstrip().lower()
        if head.startswith((b'#ext', b'[playlist]', b'ffconcat', b'<mpd')) or (head.startswith(b'<?xml') and b'<mpd' in head):
            return 'playlist'
        if head.startswith((b'<', b'{', b'[')):
            return 'error-body'
        result = subprocess.run([
            'ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-abort_on', 'empty_output',
            '-protocol_whitelist', 'file', '-format_whitelist',
            'mp3,wav,flac,ogg,aac,mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,asf,aiff,ac3,mpegts,mpeg,wv,ape',
            '-i', str(path), '-map', '0:a:0', '-frames:a', '1', '-f', 'null', '-',
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return 'probe-unavailable'
    return None if result.returncode == 0 else 'undecodable'


def _identity(path):
    stat = path.stat()
    return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns


class Cache:
    """`log(who, event, **details)` records an event."""

    def __init__(self, base, station, log, clock=time.time):
        self._base, self._station, self._log, self._clock = Path(base), station, log, clock
        self.folder = self._base / 'cache'
        self._verified = {}

    def path(self, key):
        return self.folder / f'{key}.mp3'

    def _facts_path(self, key):
        return self.folder / f'{key}.meta.json'

    def facts(self, key):
        try:
            facts = json.loads(self._facts_path(key).read_text())
        except (OSError, ValueError):
            return {}
        return facts if isinstance(facts, dict) else {}

    def _record(self, key, length, modified, url):
        path = self.path(key)
        write_json(self._facts_path(key), {'content_length': length, 'last_modified': modified or None, 'source_url': url,
                                           'size': path.stat().st_size if path.exists() else 0})

    def is_valid(self, key):
        path = self.path(key)
        try:
            identity = _identity(path)
            length = self.facts(key).get('content_length')
            if isinstance(length, int) and length > 0 and length != identity[2]:
                return False
            if self._verified.get(key) != identity:
                if media_problem(path) or _identity(path) != identity:
                    return False
                self._verified[key] = identity
            return True
        except OSError:
            return False

    def get(self, key, url, who, *, on_error=None):
        """The file's path, fetched first when it is missing or damaged. None when it cannot be had."""
        if not KEY.fullmatch(key):
            return None
        if not self.is_valid(key):
            self._log(who, 'cache.repair', plex_id=key, reason='invalid_or_missing')
            return self.path(key) if self._download(key, url, who, on_error=on_error) else None
        if key.startswith('media-') and not self._facts_path(key).exists():
            self._record(key, None, '', url)
        return self.path(key)

    def _download(self, key, url, who, *, force=False, on_error=None):
        self.folder.mkdir(parents=True, exist_ok=True)
        with (self.folder / f'{key}.lock').open('w') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if not force and self.is_valid(key):  # someone else fetched it while this one waited
                return True
            part = self.folder / f'{key}.mp3.partial'
            try:
                return self._fetch(key, url, who, part, on_error)
            finally:
                part.unlink(missing_ok=True)

    def _fetch(self, key, url, who, part, on_error):
        for attempt in range(2):
            try:
                length, modified = self._station.download(url, part)
            except Unavailable:
                problem = 'transport'
                break
            identity = _identity(part)
            got = identity[2]
            if length is not None and got != length:
                problem = 'short'
                break
            problem = media_problem(part)
            if not problem:
                break
            if attempt or problem != 'playlist':
                break
            rendition = self._station.audio_rendition(key)
            if not rendition or rendition == url:
                break
            url = rendition
        if problem:
            reason = 'unsupported-media' if attempt or problem not in ('transport', 'short') else problem
            if reason == 'short':
                self._log(who, 'cache.integrity_fail', plex_id=key, reason=reason, got=got, want=length, action='reject')
            else:
                self._log(who, 'cache.download_fail', plex_id=key, reason=reason, detail=problem)
            # Legacy playlists must not remain available to a player reading an old list.
            # A size mismatch or failed probe alone cannot establish that it is safe to delete.
            path = self.path(key)
            if path.exists() and media_problem(path) in ('playlist', 'error-body'):
                self._delete(path)
            if on_error:
                on_error(reason)
            return False
        with part.open('rb') as written:
            os.fsync(written.fileno())
        os.replace(part, self.path(key))
        self._verified[key] = identity
        self._record(key, length, modified, url)
        self._log(who, 'cache.download', plex_id=key, bytes=got, expected=length or 'unknown', ok='true')
        return True

    def replace(self, key, url, who):
        """Fetch the file again because the one here is bad or out of date."""
        return bool(KEY.fullmatch(key)) and self._download(key, url, who, force=True)

    def check_source(self, key, url, who):
        """Fetch the file again if the server now has a different one under the same id."""
        try:
            length, modified = self._station.facts(url)
        except Unavailable:
            return
        if length is None:
            return
        known = self.facts(key).get('content_length')
        if known is None:  # nothing to compare with yet, so this answer becomes the baseline
            self._record(key, length, modified, url)
        elif known != length:
            self._log(who, 'cache.content_changed', plex_id=key, content_length=f'{known}-{length}', action='redownload')
            self.replace(key, url, who)

    def live(self):
        keys = set()
        for playlist in self._base.glob('slots/*/playlist.m3u'):
            try:
                lines = playlist.read_text().split('\n')
            except OSError:
                continue
            keys.update(match[1] for line in lines if (match := _LIVE.fullmatch(line)))
        return keys

    def check_some_sources(self):
        """A few files each minute, in turn, so a whole pass takes about a quarter of an hour."""
        keys, place = sorted(self.live()), self._base / '.head_cursor'
        if not keys:
            return
        wanted = -(-len(keys) // TICKS_PER_PASS)
        if wanted > CHECKS_PER_TICK:
            self._log('sweep', 'cache.head_clamp', requested=wanted, clamped=CHECKS_PER_TICK, live=len(keys))
        batch = min(wanted, CHECKS_PER_TICK)
        try:
            cursor = int(place.read_text())
        except (OSError, ValueError):
            cursor = 0
        cursor = cursor if 0 <= cursor < len(keys) else 0
        checked = 0
        for step in range(batch):
            key = keys[(cursor + step) % len(keys)]
            if url := self.facts(key).get('source_url'):
                self.check_source(key, url, 'sweep')
                checked += 1
        cursor = (cursor + batch) % len(keys)
        place.write_text(f'{cursor}\n')
        self._log('sweep', 'cache.head_pass', batch=batch, checked=checked, cursor=cursor, live=len(keys))

    def _orphans(self, live):
        """Files no playlist names, the longest unused first, as (last used, path)."""
        found = []
        for path in self.folder.glob('*.mp3'):
            if path.stem not in live:
                try:
                    found.append((path.stat().st_atime, path))
                except OSError:
                    continue
        return sorted(found)

    def _delete(self, path):
        size = path.stat().st_size
        path.unlink(missing_ok=True)
        self._verified.pop(path.stem, None)
        self._facts_path(path.stem).unlink(missing_ok=True)
        return size

    def _total(self):
        return sum(path.stat().st_blocks * 512 for path in self.folder.glob('*') if path.is_file())

    def sweep(self):
        live, now = self.live(), self._clock()
        old = [path for used, path in self._orphans(live) if int(now - used) // 86400 >= ORPHAN_DAYS]
        freed = sum(self._delete(path) for path in old)
        self._keep_under_limit(live)
        self._log('sweep', 'cache.sweep', deleted=len(old), freed_bytes=freed, live=len(live))

    def _keep_under_limit(self, live):
        total = self._total()
        if total <= MAX_BYTES:
            return
        if not live:
            # Just started and no playlist written yet looks the same as idle. Look again next time.
            self._log('sweep', 'cache.size_cap_deferred', reason='live_set_empty', total=total)
            return
        for _used, path in self._orphans(live):
            if total <= MAX_BYTES:
                return
            total -= path.stat().st_blocks * 512
            self._delete(path)
            self._log('sweep', 'cache.evict', plex_id=path.stem, reason='size_cap')
