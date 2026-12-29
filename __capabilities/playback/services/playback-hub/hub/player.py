"""One speaker's audio player: starting it, stopping it, and giving it a new list.

The player is mpv, one per speaker, spoken to over its socket in the speaker's folder.
"""
import json
import math
import os
from pathlib import Path
import signal
import socket
import subprocess
import threading
import time

from . import resume
from .arms import write_json


class Remote:
    """Talks to a running player. Every question may go unanswered: the player can end at any time."""

    def __init__(self, address, seconds=3):
        self._address, self._seconds = str(address), seconds

    def ask(self, *command, wait_for_file=False):
        """(whether it worked, its answer). A load is acknowledged while the old file
        can still be playing. Watch the same socket so we cannot miss the new start."""
        try:
            with socket.socket(socket.AF_UNIX) as connection:
                connection.settimeout(self._seconds)
                connection.connect(self._address)
                connection.sendall(json.dumps({'command': command}).encode() + b'\n')
                deadline = time.monotonic() + self._seconds
                result, started, playing = None, False, False
                with connection.makefile('rb') as lines:
                    for line in lines:
                        answer = json.loads(line)
                        if 'event' not in answer:
                            result = answer.get('error') == 'success', answer.get('data')
                            if not wait_for_file or not result[0]:
                                return result
                        elif answer['event'] == 'start-file':
                            started = True
                        elif started and answer['event'] == 'playback-restart':
                            playing = True
                        if result and playing:
                            return result
                        if time.monotonic() >= deadline:
                            break
        except (OSError, ValueError):
            pass
        return False, None

    def do(self, *command):
        return self.ask(*command)[0]

    def open_file(self, *command):
        return self.ask(*command, wait_for_file=True)[0]

    def get(self, name):
        return self.ask('get_property', name)[1]

    def set(self, name, value):
        return self.do('set_property', name, value)

    def position(self):
        """Seconds into the track, or None while nothing is open."""
        value = self.get('time-pos')
        if not isinstance(value, (int, float)) or isinstance(value, bool):
            return None
        if isinstance(value, float) and not math.isfinite(value):
            return None
        # mpv can report negative time during preroll after a track change.
        return max(0, value)

    def track(self):
        path = self.get('path')
        return resume.track_id(path) if path else None

    def count(self):
        return self.get('playlist-count') or 0

    def output(self):
        """(the speaker output it was given, whether that output exists right now)"""
        device = self.get('audio-device') or ''
        there = self.get('audio-device-list') or []
        return device, bool(device) and any(entry.get('name') == device for entry in there)


def _alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


class Player:
    """`log(who, event, **details)` records an event."""

    PROGRAM = 'mpv'
    SETTLE = 2  # a player that cannot use its output ends within this many seconds

    def __init__(self, folder, who, log, wait=time.sleep, name=None):
        self.name = name or who  # what people call the speaker
        self.folder, self.who, self._log, self._wait = Path(folder), who, log, wait
        self.remote = Remote(self.folder / 'mpv-socket')
        self._process = None
        self.session = {}  # saved with the place, for a speaker whose sessions end
        self._list = threading.RLock()  # changing the list takes several steps

    @property
    def _pid_file(self):
        return self.folder / 'mpv.pid'

    @property
    def pid(self):
        """The running player's process, also one this program did not start itself."""
        if self._process and self._process.poll() is not None:
            return None
        try:
            pid = int(self._pid_file.read_text())
        except (OSError, ValueError):
            return None
        return pid if _alive(pid) else None

    def repeat(self):
        try:
            mode = (self.folder / '.repeat').read_text().split('\n')[0]
        except OSError:
            mode = ''
        return mode if mode in resume.REPEAT else 'all'

    def _until(self, ready, seconds):
        for _ in range(int(seconds * 10)):
            if ready():
                return True
            self._wait(0.1)
        return ready()

    # Starting and stopping

    def clear_strays(self):
        """End any player left on this speaker's socket, so that two never play at once."""
        found = subprocess.run(['pgrep', '-f', f'input-ipc-server={self.folder}/mpv-socket'], capture_output=True, text=True, check=False)
        strays = [int(pid) for pid in found.stdout.split()]
        if strays:
            self._log(self.who, 'mpv.strays', pids=' '.join(map(str, strays)))
        for pid in strays:
            self._end(pid)
        (self.folder / 'mpv-socket').unlink(missing_ok=True)

    def _end(self, pid, at_once=False):
        """Returns when the process is gone: a new one must never overlap it."""
        for sign in ((signal.SIGKILL,) if at_once else (signal.SIGTERM, signal.SIGKILL)):
            try:
                os.kill(pid, sign)
            except ProcessLookupError:
                pass
            if self._until(lambda: self._gone(pid), 1):
                return

    def _gone(self, pid):
        if self._process and self._process.pid == pid:
            return self._process.poll() is not None
        return not _alive(pid)

    def launch(self, *plan, **options):
        """Start playing and wait until it is under way. See spawn and settle."""
        self.spawn(*plan, **options)
        return self.settle()

    def spawn(self, output, volume, track=0, position='0', *, loop=None, scripts=(), media_buttons=False):
        """Start playing playlist.m3u.

        `loop` overrides the speaker's own repeat mode.
        """
        log = self.folder / 'mpv.log'
        if log.exists():
            log.replace(self.folder / 'mpv.log.1')  # a crash can still be read after the next start
        flags = [f'--loop-playlist={loop}'] if loop else resume.repeat_flags(self.repeat())
        # --volume-max only limits amplification above 100, so volume limits are kept by whoever
        # sets the volume. Do not add --audio-fallback-to-null or an ao mute: together with
        # PipeWire they leave a player running with no sound.
        with log.open('wb') as said:
            self._process = subprocess.Popen(
                [self.PROGRAM, '--no-video', '--no-input-terminal', '--quiet',
                 '--msg-level=all=info,demuxer=warn,stream=warn,ao=warn,ffmpeg=warn',
                 f'--input-ipc-server={self.folder}/mpv-socket', f'--playlist={self.folder}/playlist.m3u',
                 f'--playlist-start={track}', f'--start=+{position}', *flags, *scripts, '--pause=no', f'--volume={volume}',
                 f"--load-scripts={'yes' if media_buttons else 'no'}", f'--audio-device={output}'],
                stdin=subprocess.DEVNULL, stdout=said, stderr=subprocess.STDOUT)
        self._pid_file.write_text(f'{self._process.pid}\n')
        self._log(self.who, 'mpv.start', pid=self._process.pid, resume_track=track, resume_pos=position)

    def settle(self, entry_ready=None):
        """Keep the exit guard while exposing the candidate entry to the live-output check."""
        process = self._process
        deadline = time.monotonic() + self.SETTLE
        while True:
            left = deadline - time.monotonic()
            try:
                status = process.wait(min(0.05, left) if entry_ready else left)
                break
            except subprocess.TimeoutExpired:
                if not entry_ready or time.monotonic() >= deadline:
                    return self._under_way()
                first = self.remote.get('playlist/0/id')
                if type(first) is int and self._process is process and process.poll() is None:
                    entry_ready(process.pid, first)
                    entry_ready = None
        if self._process is process:
            self._forget()
        return status or -1  # ending at once is a failure even when it says all was well

    def _under_way(self):
        if not self._until((self.folder / 'mpv-socket').is_socket, 8):
            self._log(self.who, 'mpv.socket_timeout')
            return 0
        # Some headsets send a pause just after they connect.
        self.remote.set('pause', False)
        self._release_start()
        self.remote.set('playlist-start', 'auto')  # else each new list would begin at this track's number
        self._log(self.who, 'mpv.loaded', count=self.remote.count())
        return 0

    def last_words(self):
        """What a player that ended had to say, for the alert."""
        try:
            lines = [line for line in (self.folder / 'mpv.log').read_text(errors='replace').split('\n') if line.strip()]
        except OSError:
            lines = []
        telling = ('error', 'fail', 'unavailable', 'stopping', 'cannot', 'could not', 'no such')
        for line in lines:
            if 'GLib' not in line and any(word in line.lower() for word in telling):
                return line
        return lines[-1] if lines else 'it said nothing'

    def _forget(self):
        for name in ('mpv.pid', 'mpv-socket'):
            (self.folder / name).unlink(missing_ok=True)

    def stop(self, at_once=False):
        """End the player, remembering its place.

        `at_once` is for a speaker that is gone: its sound moves to another speaker within
        moments, so nothing may come before the kill. The place was saved seconds ago.
        """
        pid = self.pid
        if not at_once:
            self.save_place()
        if pid:
            self._end(pid, at_once)
            self._log(self.who, 'mpv.stop', pid=pid, at_once=at_once)
        self._forget()
        (self.folder / '.last_teardown').write_text(f'{int(time.time())}\n')

    # The place in the list

    def save_place(self):
        """Remember the track and position. A player that has not opened its track yet has none,
        and saving a zero then would lose the real place."""
        track, position = self.remote.get('playlist-pos'), self.remote.position()
        if not isinstance(track, int) or track < 0 or position is None:
            return False
        place = {'track': track, 'position': position}
        if identity := self.remote.track():
            place['track_id'] = identity
        write_json(self.folder / 'state.json', {**self.session, **place})
        return True

    def _release_start(self):
        """`start` applies to every file the player opens, so left set, each later track would
        begin at the resumed track's place. Cleared before that track is open, the resume is lost."""
        self._until(lambda: self.remote.position() is not None, 5)
        self.remote.set('start', 'none')

    def seek(self, track, seconds, wanted=lambda: True):
        """Go to a place in a track once that track is open. False when it never was."""
        def ready():
            return not wanted() or self.remote.track() == track and self.remote.position() is not None
        if not self._until(ready, 15) or not wanted() or not self.remote.do('seek', seconds, 'absolute+exact'):
            return False

        # IPC success only acknowledges the command. Wait for the selected
        # track's playback clock before the sender can confirm this transfer.
        def landed():
            if not wanted():
                return True
            position = self.remote.position()
            return position is not None and abs(position - seconds) <= 1 and self.remote.track() == track
        return self._until(landed, 3) and wanted()

    def set_repeat(self, mode):
        """Keep a repeat mode for this speaker, and use it now if it is playing. None forgets it."""
        path = self.folder / '.repeat'
        if mode is None:
            path.unlink(missing_ok=True)
        else:
            temporary = self.folder / '.repeat.tmp'
            temporary.write_text(mode + '\n')
            temporary.replace(path)
        if not self.pid:
            return True
        values = resume.REPEAT[mode or 'all']
        return all([self.remote.set(name, value) for name, value in zip(('loop-file', 'loop-playlist', 'keep-open'), values)])

    # The list

    def add(self, path):
        """Add a track that has arrived. A list loaded a moment ago may already hold it."""
        with self._list:
            if any(entry.get('filename') == path for entry in self.remote.get('playlist') or []):
                return
            self.remote.do('loadfile', path, 'append')

    def _swap(self, tracks, place):
        """Put the new list in around the playing track, which goes on without a break.

        Loading a list the usual way opens the track again and loses its place. A track that
        has ended would run on into the new entries out of order, so it is held meanwhile.
        """
        remote, ended = self.remote, self.remote.get('eof-reached') is True
        if ended:
            remote.set('keep-open', 'always')
        done = (remote.do('playlist-clear') and remote.do('loadlist', str(self.folder / 'playlist.m3u'), 'append')
                and remote.do('playlist-remove', place + 1) and remote.do('playlist-move', 0, place + 1)
                and remote.get('playlist-pos') == place and remote.count() == len(tracks))
        if ended:
            remote.set('keep-open', 'yes')
        return done

    def _replace_list(self, place):
        """Select the track before loading so the first file opened is the one we want."""
        if place and not self.remote.set('playlist-start', place):
            return False
        try:
            return self.remote.open_file('loadlist', str(self.folder / 'playlist.m3u'), 'replace')
        finally:
            if place:
                self.remote.set('playlist-start', 'auto')

    def load(self, place=0):
        """Play the list from one of its tracks, whatever was playing."""
        with self._list:
            return self._replace_list(place) and self.remote.set('pause', False)

    def update_list(self, carry_on=''):
        """Give the player the current playlist.m3u without moving the track it is on.

        With repeat off a player pauses at the end of what it had. `carry_on` lets it go on:
        'yes' once the rest of its list is in, 'if_more' only when something follows its track.
        A pause someone asked for is left alone.
        """
        with self._list:
            tracks, remote = resume.entries(self.folder / 'playlist.m3u'), self.remote
            current, before, position = remote.track(), remote.count(), remote.position()
            if not tracks or not remote.do('get_property', 'playlist-count'):
                self._log(self.who, 'reconcile.skip', reason='no_player')
                return False
            ended = self.repeat() == 'off' and remote.get('eof-reached') is True
            place = resume.index_of(tracks, current) if current else None
            if place is None or not self._swap(tracks, place):
                if place is not None and position is not None:
                    remote.set('start', f'+{position}')
                loaded = self._replace_list(place)
                remote.set('start', 'none')
                if not loaded:
                    self._log(self.who, 'reconcile.fail', reason='loadlist')
                    return False
            if ended and (carry_on == 'yes' or carry_on == 'if_more' and place is not None
                          and self._something_follows(tracks, place, current)):
                remote.set('pause', False)
                self._log(self.who, 'reconcile.unpause', reason=carry_on)
            self._log(self.who, 'reconcile.loadlist', mpv_count=f'{before}-{remote.count()}',
                      cur_track_survived=str(place is not None).lower(), preserved_pos='' if position is None else position)
            return True

    def _something_follows(self, tracks, place, current):
        """While the rest is still arriving the list starts at the playing track, so the queue's
        own order says whether that track is its last."""
        try:
            order = (self.folder / '.playlist_order').read_text().split('\n')[:-1]
        except OSError:
            return place < len(tracks) - 1
        return current in order and order.index(current) < len(order) - 1

    def reopen(self, position):
        """Open the playing track's file again, at the same place, after the file was replaced."""
        with self._list:
            if position is not None:
                self.remote.set('start', f'+{position}')
            opened = self.remote.open_file('playlist-play-index', 'current')
            self.remote.set('start', 'none')
            if not opened:
                self._log(self.who, 'track.reopen_failed')

    def drop_bumper(self):
        """A bumper leads in once. Once it has been heard it leaves the list, which would
        otherwise play it again on every lap."""
        pending = self.folder / '.bumper_pending'
        if not pending.exists():
            return
        place = self.remote.get('playlist-pos')
        if not isinstance(place, int) or place < 1:
            return
        with self._list:
            bumper, path = pending.read_text().strip(), self.folder / 'playlist.m3u'
            pending.unlink(missing_ok=True)
            kept, title = ['#EXTM3U'], None
            for line in path.read_text().split('\n') if path.exists() else []:
                if line.startswith('#EXTINF'):
                    title = line
                elif line.strip() and not line.startswith('#'):
                    if resume.track_id(line) != bumper:
                        kept += [title, line] if title else [line]
                    title = None
            if len(kept) == 1:
                self._log(self.who, 'bumper.drop_skipped', reason='would_empty_playlist')
                return
            temporary = self.folder / 'playlist.m3u.bumperdrop'
            temporary.write_text('\n'.join(kept) + '\n')
            temporary.replace(path)
            self.update_list()
        self._log(self.who, 'bumper.dropped', plex_id=bumper)
