#!/usr/bin/env python3
"""The hub's player events, with a stand-in for mpv's socket."""
import json
from pathlib import Path
import socket
import sys
import tempfile
import threading
import unittest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import player_events  # noqa: E402


class PlayerEvents(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(dir='/tmp')  # a socket's address must be short
        self.addCleanup(folder.cleanup)
        self.address = Path(folder.name) / 'mpv-socket'
        self.server = socket.socket(socket.AF_UNIX)
        self.addCleanup(self.server.close)
        self.server.bind(str(self.address))
        self.server.listen()
        self.changes = threading.Semaphore(0)

    def test_every_change_and_the_end_are_told(self):
        follower = threading.Thread(target=player_events.follow, args=(self.address, self.changes.release), daemon=True)
        follower.start()
        player, _ = self.server.accept()
        with player, player.makefile('rb') as asked:
            commands = [json.loads(asked.readline())['command'] for _ in player_events.OBSERVED]
            self.assertEqual([['observe_property', 1, 'path'], ['observe_property', 2, 'pause']], commands)
            player.sendall(b'{"error":"success"}\n{"event":"seek"}\nnot json\n')
            self.assertFalse(self.changes.acquire(timeout=0.1))  # none of these is a change
            player.sendall(b'{"event":"property-change","name":"path","data":"/c/2.mp3"}\n')
            self.assertTrue(self.changes.acquire(timeout=2))
        self.assertTrue(self.changes.acquire(timeout=2))  # the player ended
        follower.join(2)
        self.assertFalse(follower.is_alive())

    def test_with_no_player_it_looks_again(self):
        looks = []
        player_events.watch(self.address.parent / 'none', self.fail, stopped=lambda: len(looks) == 3, sleep=looks.append)
        self.assertEqual([player_events.LOOK_AGAIN_SECONDS] * 3, looks)


if __name__ == '__main__':
    unittest.main()
