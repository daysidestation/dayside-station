#!/usr/bin/env python3
"""The player events of a real mpv, playing to no output. Skipped where mpv is not installed."""
import json
from pathlib import Path
import queue
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import wave

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import player_events  # noqa: E402
import web  # noqa: E402


@unittest.skipUnless(shutil.which('mpv'), 'mpv is not installed')
class RealPlayer(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(dir='/tmp')  # a socket's address must be short
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.address = self.folder / 'mpv-socket'
        for name, seconds in (('a', 30), ('b', 30), ('short', 1)):
            with wave.open(str(self.folder / f'{name}.wav'), 'wb') as sound:
                sound.setparams((1, 2, 8000, 0, 'NONE', ''))
                sound.writeframes(bytes(2 * 8000 * seconds))
        self.told = queue.Queue()
        going = [True]
        self.addCleanup(going.clear)
        threading.Thread(target=player_events.watch, args=(self.address, lambda: self.told.put(time.monotonic()), lambda: not going),
                         daemon=True).start()

    def play(self, *arguments):
        player = subprocess.Popen(['mpv', '--no-config', '--ao=null', '--no-video', '--really-quiet', '--input-terminal=no',
                                   f'--input-ipc-server={self.address}', *arguments])
        self.addCleanup(player.wait)
        self.addCleanup(player.kill)
        self.told.get(timeout=10)
        self.settle()
        return player

    def settle(self):
        """Wait until nothing has been told for a while."""
        while True:
            try:
                self.told.get(timeout=1.2)
            except queue.Empty:
                return

    def ask(self, *command):
        with socket.socket(socket.AF_UNIX) as connection:
            connection.connect(str(self.address))
            connection.sendall(json.dumps({'command': command, 'request_id': 7}).encode() + b'\n')
            with connection.makefile('rb') as lines:
                return next(said.get('data') for said in map(json.loads, lines) if said.get('request_id') == 7)

    def test_a_skip_a_pause_and_the_end_are_told_and_the_length_is_known_by_the_last_word(self):
        player = self.play(str(self.folder / 'a.wav'), str(self.folder / 'b.wav'))
        self.ask('playlist-next')
        self.told.get(timeout=2)
        self.settle()
        self.assertTrue(self.ask('get_property', 'path').endswith('b.wav'))
        self.assertAlmostEqual(30, self.ask('get_property', 'duration'), delta=0.5)
        self.ask('set_property', 'pause', True)
        self.told.get(timeout=2)
        self.settle()
        pid_file = self.folder / 'mpv.pid'
        pid_file.write_text(str(player.pid))
        self.assertEqual(player.pid, web.live_pid(pid_file))
        player.terminate()
        self.told.get(timeout=5)
        self.told.get(timeout=5)  # the second word, when the process is surely gone
        if sys.platform == 'linux':  # nobody has waited for it yet, so it still takes signals
            self.assertIsNone(web.live_pid(pid_file))

    def test_the_same_song_again_is_told(self):
        self.play('--loop-playlist=inf', str(self.folder / 'a.wav'))
        self.ask('playlist-play-index', 0)
        self.told.get(timeout=2)


if __name__ == '__main__':
    unittest.main()
