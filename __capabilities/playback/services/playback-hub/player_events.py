"""Tells web.py's event stream when a slot's player moves to another track, pauses, goes on, starts or ends.

mpv sends a property's value to a client that observes it, at once and at every change. So a press of a button on
the headset itself is known here as soon as the player acts on it, with no poll.
"""
import json
import socket
import threading
import time

OBSERVED = ('path', 'pause')
LOOK_AGAIN_SECONDS = 0.5


def follow(address, changed):
    """Call `changed()` for every change of the player at `address`, until it ends. OSError when there is none."""
    with socket.socket(socket.AF_UNIX) as connection:
        connection.connect(str(address))
        for number, name in enumerate(OBSERVED, 1):
            connection.sendall(json.dumps({'command': ['observe_property', number, name]}).encode() + b'\n')
        with connection.makefile('rb') as lines:
            for line in lines:
                try:
                    said = json.loads(line)
                except ValueError:
                    continue
                if isinstance(said, dict) and said.get('event') == 'property-change':
                    changed()
    changed()  # it ended


def watch(address, changed, stopped=lambda: False, sleep=time.sleep):
    """Follow one slot's player, and the next one after it."""
    while not stopped():
        try:
            follow(address, changed)
        except OSError:
            pass  # no player now, or it went away
        sleep(LOOK_AGAIN_SECONDS)


def start(slots_dir, slots, notify):
    """One thread for each slot. `notify(slot)` is called for each change."""
    for slot in slots:
        threading.Thread(target=watch, args=(slots_dir / str(slot) / 'mpv-socket', lambda slot=slot: notify(slot)),
                         daemon=True, name=f'player-events-{slot}').start()
