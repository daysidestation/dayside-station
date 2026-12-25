"""The hub's speakers as Bluetooth sees them, and the moments they connect and leave.

Pairing, the steady search for a missing speaker and adapter resets are slot_link.py's.
"""
import json
from pathlib import Path
import re
import subprocess
import threading
import time

from slot_link import BusctlBlueZ, read_records, slot_record

SETTLE_SECONDS = 4
CONNECT_SECONDS = 25

_CHANGE = re.compile(r"^/org/bluez/(hci\d+)/dev_([0-9A-Fa-f_]{17}): .*'Connected': <(true|false)>")


def _busctl(*words, timeout=5):
    """The answer's text, or None."""
    try:
        done = subprocess.run(['busctl', '--system', '--json=short', *words], capture_output=True, text=True, timeout=timeout,
                              check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return done.stdout if done.returncode == 0 else None


class Speakers:
    def __init__(self, bluez=None, *, call=_busctl, inputs='/sys/class/input', clock=time.monotonic, wait=time.sleep):
        self._bluez, self._call, self._inputs = bluez or BusctlBlueZ(), call, Path(inputs)
        self._clock, self._wait = clock, wait
        self._guard, self._calling = threading.Lock(), set()

    def find(self, address):
        """(whether Bluetooth answered, the speaker's record or None).

        One speaker can be known to several adapters; the one it is connected or paired to counts.
        """
        records, answered = read_records(self._bluez)
        return answered, slot_record(records, address)

    def is_connected(self, address):
        """True or False, or None when Bluetooth did not answer: that is no reason to stop a player."""
        answered, record = self.find(address)
        return bool(record and record['connected']) if answered else None

    def holds(self, address, seconds=SETTLE_SECONDS):
        """Whether the connection lasts. A weak one drops again within a few seconds."""
        end = self._clock() + seconds
        while self._clock() < end:
            if not self.is_connected(address):
                return False
            self._wait(0.5)
        return bool(self.is_connected(address))

    def call_back(self, address):
        """Try once, in the background, to reach a speaker that has just dropped."""
        _, record = self.find(address)
        with self._guard:
            if not record or address in self._calling:
                return False
            self._calling.add(address)

        def connect():
            try:
                self._bluez.connect(record['path'], timeout=CONNECT_SECONDS)
            finally:
                with self._guard:
                    self._calling.discard(address)
        threading.Thread(target=connect, daemon=True, name=f"connect-{record['path'][-17:]}").start()
        return True

    def let_go(self, address):
        _, record = self.find(address)
        return bool(record) and self._call('call', 'org.bluez', record['path'], 'org.bluez.Device1', 'Disconnect') is not None

    def _property(self, path, interface, name):
        answer = self._call('get-property', 'org.bluez', path, interface, name)
        try:
            return json.loads(answer)['data'] if answer else None
        except (ValueError, KeyError, TypeError):
            return None

    def shows_media(self, address):
        """The speaker takes part in media control, so the player should publish what it plays."""
        _, record = self.find(address)
        return bool(record) and self._property(record['path'], 'org.bluez.MediaControl1', 'Connected') is True

    def buttons(self, address):
        """The input device for the speaker's own buttons, or None.

        Each connected speaker has one, told apart only by the address of the adapter it is on.
        """
        _, record = self.find(address)
        adapter = record and self._property(record['path'].rsplit('/', 1)[0], 'org.bluez.Adapter1', 'Address')
        if not adapter:
            return None
        for device in sorted(self._inputs.glob('event*/device')):
            try:
                name, on = (device / 'name').read_text(), (device / 'phys').read_text().strip()
            except OSError:
                continue
            if 'AVRCP' in name and on.lower() == adapter.lower():
                return f'/dev/input/{device.parent.name}'
        return None

    def wait_for_buttons(self, address, tries=10):
        """They can appear a moment after the speaker's sound does."""
        for _ in range(tries):
            if found := self.buttons(address):
                return found
            self._wait(0.5)
        return None


def read_change(line):
    """(address, connected) when a line of `gdbus monitor` says a speaker came or went."""
    match = _CHANGE.match(line)
    return (match[2].replace('_', ':').upper(), match[3] == 'true') if match else None


class Watch:
    """Calls `came(address)` and `left(address)`, once per change, for the given speakers.

    Messages can be missed, so every so often it also asks. Each speaker's changes are
    handled in order, on their own thread, so one slow speaker never holds up another.
    """

    COMMAND = ('gdbus', 'monitor', '--system', '--dest', 'org.bluez')

    def __init__(self, speakers, addresses, came, left, log):
        self._speakers, self._came, self._left, self._log = speakers, came, left, log
        self._seen = {address.upper(): threading.Condition() for address in addresses}
        self._wanted = dict.fromkeys(self._seen, False)
        self._stopping = threading.Event()
        self._reader = None

    def start(self):
        for address in self._seen:
            threading.Thread(target=self._follow, args=(address,), daemon=True, name=f'speaker-{address}').start()
        threading.Thread(target=self._listen, daemon=True, name='bluetooth').start()
        self.ask()

    def stop(self):
        self._stopping.set()
        if self._reader:
            self._reader.terminate()
        for condition in self._seen.values():
            with condition:
                condition.notify_all()

    def note(self, address, connected):
        address = address.upper()
        if address not in self._seen:
            return
        with self._seen[address]:
            if self._wanted[address] != connected:
                self._wanted[address] = connected
                self._seen[address].notify_all()

    def ask(self):
        """Compare with what Bluetooth says now."""
        for address in self._seen:
            connected = self._speakers.is_connected(address)
            if connected is not None:
                self.note(address, connected)

    def _listen(self):
        while not self._stopping.is_set():
            try:
                self._reader = subprocess.Popen(self.COMMAND, stdout=subprocess.PIPE, text=True)
                with self._reader.stdout:
                    for line in self._reader.stdout:
                        if change := read_change(line):
                            self.note(*change)
                self._reader.wait()
            except OSError as problem:
                self._log('monitor', 'bt.watch_failed', reason=str(problem))
            if not self._stopping.wait(2):
                self._log('monitor', 'bt.watch_restarted')
                self.ask()

    def _follow(self, address):
        """A drop and return in quick succession may be seen as nothing: the speaker is as it was."""
        known, condition = False, self._seen[address]
        while not self._stopping.is_set():
            with condition:
                condition.wait_for(lambda: self._stopping.is_set() or self._wanted[address] != known)
                if self._stopping.is_set():
                    return
                known = self._wanted[address]
            try:
                (self._came if known else self._left)(address)
            except Exception as problem:  # one speaker's trouble must not end its own watch
                self._log('monitor', 'bt.handler_failed', mac=address, reason=repr(problem))
