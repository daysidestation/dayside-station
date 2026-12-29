"""Requests to the household's station, with the hub's key.

The key goes only to the station's own HTTPS address: never over plain HTTP, and
never along with a redirect to another host.
"""
import json
from http.client import HTTPException
from pathlib import Path
import time
from urllib import error, request
from urllib.parse import urlsplit

_CHUNK = 64 * 1024


class Unavailable(Exception):
    """The station did not give a usable answer, at either address."""


class _Redirects(request.HTTPRedirectHandler):
    def __init__(self, key_header):
        self._key_header = key_header

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new and self._key_header and urlsplit(newurl)[:2] != urlsplit(req.full_url)[:2]:
            new.remove_header(self._key_header)
        return new


class Station:
    """`base` serves the media; `named_base` is the station address in the settings, if any."""

    def __init__(self, base, *, fallback_base='', named_base='', key_file=None, clock=time.monotonic):
        self.base, self._fallback, self._clock = base.rstrip('/'), fallback_base.rstrip('/'), clock
        self._trusted = tuple(f"{url.rstrip('/')}/" for url in (base, named_base) if url)
        self._key_file = Path(key_file) if key_file else None

    def address(self, path):
        return self.base + path

    def audio_rendition(self, key):
        """Only Plex cache keys are reversible. Use the station's scoped audio proxy."""
        if key.isascii() and key.isdecimal():
            return self.address(f'/api/v1/proxy/audio/plex/{key}?stream=audio')
        return None

    def _key(self, url):
        """The key file holds one whole header line."""
        if not self._key_file or not url.startswith('https://') or not url.startswith(self._trusted):
            return None
        try:
            name, separator, value = self._key_file.read_text().strip().partition(':')
        except OSError:
            return None
        return (name.strip().capitalize(), value.strip()) if separator else None

    def _open(self, url, method, timeout, body=None):
        key = self._key(url)
        headers = dict([key] if key else [], **({'Content-type': 'application/json'} if body else {}))
        req = request.Request(url, data=body, method=method, headers=headers)
        return request.build_opener(_Redirects(key[0] if key else None)).open(req, timeout=timeout)

    def _each_address(self, url, use):
        addresses = [url]
        if self._fallback and url.startswith(self.base):
            addresses.append(self._fallback + url[len(self.base):])
        for address in addresses:
            try:
                return use(address)
            except error.HTTPError as problem:
                # The station answered. Repeating a refusal or an unreadable
                # source on the LAN would make the same request without the key.
                problem.close()
                raise Unavailable(str(problem)) from None
            except ValueError as problem:
                raise Unavailable(str(problem)) from None
            except (OSError, HTTPException) as problem:
                failure = str(problem)
        raise Unavailable(failure)

    def _copy(self, response, write, seconds):
        # A socket timeout only bounds a silence; this bounds the whole answer.
        deadline = self._clock() + seconds
        while chunk := response.read(_CHUNK):
            write(chunk)
            if self._clock() > deadline:
                raise TimeoutError('the answer took too long')

    def json(self, url, seconds=20):
        def use(address):
            parts = []
            with self._open(address, 'GET', min(seconds, 20)) as response:
                self._copy(response, parts.append, seconds)
            return json.loads(b''.join(parts))
        return self._each_address(url, use)

    def post(self, url, value, seconds=10):
        """Send a value. Never tried at the second address: the first may have acted on it."""
        try:
            with self._open(url, 'POST', seconds, json.dumps(value).encode()) as response:
                response.read()
                return True
        except error.HTTPError as problem:
            problem.close()
        except (OSError, ValueError, HTTPException):
            pass
        return False

    def queue(self, url):
        answer = self.json(url)
        if not isinstance(answer, dict) or not isinstance(answer.get('items'), list):
            raise Unavailable('the answer is not a queue')
        return answer

    def download(self, url, destination, seconds=60):
        """Save the body. Returns (content length or None, last-modified or '')."""
        def use(address):
            with self._open(address, 'GET', min(seconds, 20)) as response, open(destination, 'wb') as out:
                self._copy(response, out.write, seconds)
                return _facts(response.headers)
        return self._each_address(url, use)

    def facts(self, url, seconds=15):
        """What the server says about a file, without fetching it."""
        def use(address):
            with self._open(address, 'HEAD', seconds) as response:
                return _facts(response.headers)
        return self._each_address(url, use)


def _facts(headers):
    length = headers.get('Content-Length', '')
    return (int(length) if length.isdigit() else None), headers.get('Last-Modified', '')
