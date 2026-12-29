"""The hub as one running program: its speakers, its regular jobs, and the door for commands."""
from datetime import datetime
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import threading
import time

from .arms import Arms
from .bluetooth import Speakers as Bluetooth, Watch
from .cache import Cache
from .commands import Commands, Unusable
from .health import Strays
from .journal import Journal
from .light import Light, Switches
from .playlists import Playlists
from .rescue import Rescue
from .schedule import Schedule
from .sound import Sound
from .speaker import Services, Speaker
from .station import Station

CODE = Path(__file__).resolve().parent.parent
DOOR = '.hub.sock'
CALL_SECONDS = 60


class Settings:
    """devices.yml, checked. A version with a mistake in it changes nothing."""

    def __init__(self, base):
        self._source, self._checked, self._value, self._seen, self._text = base / 'devices.yml', base / '.devices.runtime.json', {}, None, ''
        self.problem = ''

    def __call__(self):
        return self._value

    def load(self):
        """True when there is something new. The checked copy is what the hub's other programs read."""
        try:
            facts = self._source.stat()
        except OSError:
            self.problem = f'{self._source} is missing'
            return False
        if (facts.st_mtime_ns, facts.st_ino) == self._seen:
            return False
        done = subprocess.run([sys.executable, str(CODE / 'validate_config.py'), str(self._source)], capture_output=True, text=True,
                              timeout=60, check=False)
        self._seen = facts.st_mtime_ns, facts.st_ino
        if done.returncode:
            self.problem = done.stderr.strip()
            return False
        value, self.problem = json.loads(done.stdout), ''
        if done.stdout == self._text:
            return False  # sync_config.sh copies the file every minute, changed or not
        self._text = done.stdout
        temporary = self._checked.with_name(self._checked.name + '.new')
        temporary.write_text(done.stdout)
        temporary.replace(self._checked)
        station = ((value.get('dayside_station') or {}).get('base_url') or '').rstrip('/')
        if station:
            value.setdefault('queue_base', f'{station}/api/v1/queue/plex/')
        self._value = value
        return True


def _who(settings):
    return [(device['slot'], (device.get('mac') or '').upper()) for device in settings['devices']]


class Hub:
    def __init__(self, base, *, environment=os.environ, bluetooth=None, sound=None):
        self.base = Path(base)
        self.settings = Settings(self.base)
        self.settings.load()
        named = (self.settings().get('dayside_station') or {}).get('base_url')
        if not named:
            raise SystemExit(self.settings.problem or 'devices.yml does not say where the station is (dayside_station.base_url)')
        service = environment.get('PLAYBACK_HUB_SERVICE', 'playback-hub.service')
        self.journal = Journal(self.base, self.settings, self._notify)
        log, alert = self.journal.log, self.journal.alert
        self.station = Station(named, fallback_base=environment.get('PLAYBACK_HUB_API_FALLBACK', ''),
                               key_file=environment.get('PLAYBACK_HUB_KEY_FILE', '/etc/dayside/playback-hub.key'))
        self.arms, self.cache = Arms(self.base), Cache(self.base, self.station, log)
        self.lists = Playlists(self.base, self.station, self.cache, log, append=lambda slot, path: self.speakers[slot].player.add(path))
        self.bluetooth, self.sound = bluetooth or Bluetooth(), sound or Sound(self.base, log, alert, service=service)
        self.switches, self.strays = Switches(self.station, self.settings), Strays(log, alert)
        shared = Services(self.base, self.settings, self.arms, self.lists, self.cache, self.bluetooth, self.sound, log, alert)
        self.speakers, self.rescues = {}, {}
        for slot, _ in _who(self.settings()):
            light = Light(slot, self.switches, self.arms, log)
            speaker = self.speakers[slot] = Speaker(slot, shared, light, dropped=lambda cast, slot=slot: self.rescues[slot].dropped(cast))
            self.rescues[slot] = Rescue(speaker, self.switches, self.arms, self.bluetooth, log, alert)
        self._by_address = {speaker.address.upper(): speaker for speaker in self.speakers.values()}
        self.watch = Watch(self.bluetooth, list(self._by_address), lambda a: self._by_address[a].came(),
                           lambda a: self._by_address[a].left(), log)
        self.commands = Commands(self.speakers, self.rescues, self.arms, self.bluetooth, self.lists, self.settings, log)
        self.schedule = Schedule(self.base, self.settings, self.speakers, self.rescues, self.arms, self.bluetooth, log, alert, datetime.now)
        self._made_for, self._began = _who(self.settings()), time.monotonic()
        self._stopping, self._status = threading.Event(), 0
        self._keeper = self._door = None

    def _notify(self, service, message):
        return self.switches.call('notify', service, {'message': message}, tries=1)

    # Regular jobs

    def _every(self, seconds, work, *words, first=None):
        """Again and again, with a pause in between. A failure is written down and the next turn still comes."""
        def run():
            pause, failed = seconds if first is None else first, None
            while not self._stopping.wait(pause):
                pause = seconds
                try:
                    work(*words)
                    failed = None
                except Exception as problem:
                    if repr(problem) != failed:  # the same one every second would drown the log
                        failed = repr(problem)
                        self.journal.log('monitor', 'hub.job_failed', job=work.__qualname__, reason=failed)
        threading.Thread(target=run, daemon=True, name=work.__qualname__).start()

    def _start_jobs(self):
        for slot, speaker in self.speakers.items():  # each has its own, so a slow start holds up no other speaker
            self._every(1, speaker.watch_light, first=0)
            self._every(5, speaker.look)
            self._every(5, self.rescues[slot].check)
            self._every(60, speaker.refresh)
            self._every(1, speaker.wind_down)
        self._every(1, self._stop_strays)
        self._every(1, self._keep_keeper, first=0)
        self._every(5, self._ship)
        self._every(30, self.schedule.tick, first=1)
        self._every(60, self._reload)
        self._every(60, self._report)
        self._every(60, self.cache.check_some_sources, first=90)
        self._every(300, self.schedule.check, first=5)
        self._every(3600, self.cache.sweep)

    def _stop_strays(self):
        """Two players in one speaker: the one whose own speaker is gone ends within a second."""
        playing = {address: speaker.player for address, speaker in self._by_address.items() if speaker.player.pid}
        if len(playing) > 1:
            for address in self.strays.look(self.sound.graph(), playing):
                self._by_address[address].lost_output()

    def _keep_keeper(self):
        """slot_link.py calls speakers that are away. It runs beside this program."""
        if self._keeper is None or self._keeper.poll() is not None:
            if self._keeper:
                self.journal.log('monitor', 'link.keeper_restarted', status=self._keeper.returncode)
                if self._stopping.wait(5):
                    return
            self._keeper = subprocess.Popen([sys.executable, str(CODE / 'slot_link.py'), '--base', str(self.base), 'keep'],
                                            stdin=subprocess.DEVNULL)

    def _ship(self):
        subprocess.run([sys.executable, str(CODE / 'telemetry_ship.py'), '--once', '--base-dir', str(self.base)], timeout=120, check=False,
                       stdin=subprocess.DEVNULL)

    def _reload(self):
        before = self.settings.problem
        if self.settings.load():
            self.journal.log('monitor', 'config.loaded')
            if _who(self.settings()) != self._made_for:
                self.journal.log('monitor', 'hub.restart', why='speakers_changed')
                self.stop(1)  # the service starts it again, with the new speakers
        elif self.settings.problem and self.settings.problem != before:
            self.journal.log('monitor', 'config.failed', reason=self.settings.problem)

    def _report(self):
        """Once a minute what every speaker is doing, so that a gap in the log is a gap in the hub."""
        facts = {'uptime_sec': int(time.monotonic() - self._began), 'slots': len(self.speakers)}
        for slot, speaker in self.speakers.items():
            playing, remote = bool(speaker.player.pid), speaker.player.remote
            facts |= {f's{slot}_{key}': value for key, value in {
                'color': speaker.device.get('color'), 'label': speaker.name, 'bt': self.bluetooth.is_connected(speaker.address) is True,
                'playing': playing, 'paused': remote.get('pause') if playing else '', 'armed': self.arms.is_armed(slot),
                'volume': remote.get('volume') if playing else ''}.items()}
        self.journal.log('window', 'window', **facts)

    # The door: other programs on the hub ask here

    def _open_door(self):
        path = self.base / DOOR
        path.unlink(missing_ok=True)
        self._door = socket.socket(socket.AF_UNIX)
        before = os.umask(0o177)  # only for this account
        try:
            self._door.bind(str(path))
        finally:
            os.umask(before)
        self._door.listen(16)
        threading.Thread(target=self._answer_door, daemon=True, name='door').start()

    def _answer_door(self):
        while not self._stopping.is_set():
            try:
                caller, _ = self._door.accept()
            except OSError:
                return
            threading.Thread(target=self._hear, args=(caller,), daemon=True, name='caller').start()

    def _hear(self, caller):
        with caller:
            caller.settimeout(CALL_SECONDS)
            try:
                with caller.makefile('r') as said:
                    answer = self.answer(**json.loads(said.readline()))
                caller.sendall(json.dumps(answer).encode() + b'\n')
            except (OSError, ValueError, TypeError) as problem:
                self.journal.log('door', 'door.failed', reason=repr(problem))

    def answer(self, ask, **words):
        try:
            if ask == 'command':
                return self.commands.run(**words)
            if ask == 'alert':
                self.journal.alert(words['severity'], words['kind'], words['message'])
            elif ask == 'repair':
                speaker = self.speakers[int(words['slot'])]
                speaker.in_background(self.rescues[speaker.slot].repair, words.get('adapter') or '', words.get('why') or 'requested')
            elif ask == 'fallback':
                return {'ok': self.speakers[int(words['slot'])].play_fallback(words['session'])}
            else:
                return {'ok': False, 'error': f'the hub does not know {ask}'}
        except Unusable as problem:
            return {'ok': False, 'error': str(problem)}
        except Exception as problem:
            self.journal.log('door', 'door.failed', ask=ask, reason=repr(problem))
            return {'ok': False, 'error': f'the hub failed: {problem!r}'}
        return {'ok': True}

    # Its life

    def run(self):
        for name in (signal.SIGTERM, signal.SIGINT):
            signal.signal(name, lambda *_: self.stop())
        self.journal.log('monitor', 'hub.start', slots=len(self.speakers))
        self._open_door()
        self.watch.start()
        self._start_jobs()
        while not self._stopping.wait(3600):
            pass
        self._close()
        return self._status

    def stop(self, status=0):
        self._status = status
        self._stopping.set()

    def _close(self):
        self.watch.stop()
        self._door.close()
        (self.base / DOOR).unlink(missing_ok=True)
        if self._keeper and self._keeper.poll() is None:
            self._keeper.terminate()
        ends = [threading.Thread(target=speaker.halt) for speaker in self.speakers.values()]
        for end in ends:
            end.start()
        for end in ends:
            end.join(10)
        self.journal.log('monitor', 'hub.stop')


def ask(base, **words):
    """Ask the running hub. Raises OSError when there is none."""
    with socket.socket(socket.AF_UNIX) as door:
        door.settimeout(CALL_SECONDS)
        door.connect(str(Path(base) / DOOR))
        door.sendall(json.dumps(words).encode() + b'\n')
        with door.makefile('r') as said:
            return json.loads(said.readline())
