"""Tells web.py's event stream when a slot's player moves to another track, pauses, goes on, starts or ends.

mpv sends a property's value to a client that observes it, at once and at every change. So a press of a button on
the headset itself is known here as soon as the player acts on it, with no poll.
"""
import json
import socket
import threading
import time

OBSERVED = ('path', 'pause')
# file-loaded: only now are a track's title and length known; it also comes when the same file plays again
TELLING = ('property-change', 'file-loaded')
LOOK_AGAIN_SECONDS = 0.5
SLOTS_SECONDS = 5


def follow(address, changed):
    """Call `changed()` for every change of the player at `address`, until it ends. OSError when there is none."""
    with socket.socket(socket.AF_UNIX) as connection:
        connection.connect(str(address))
        try:
            for number, name in enumerate(OBSERVED, 1):
                connection.sendall(json.dumps({'command': ['observe_property', number, name]}).encode() + b'\n')
            with connection.makefile('rb') as lines:
                for line in lines:
                    try:
                        said = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(said, dict) and said.get('event') in TELLING:
                        changed()
        except OSError:
            pass  # it ended abruptly
    changed()  # it ended


def watch(address, changed, stopped=lambda: False, sleep=time.sleep):
    """Follow one slot's player, and the next one after it."""
    ended = False
    while not stopped():
        try:
            follow(address, changed)
            ended = True
        except OSError:  # no player now
            if ended:
                changed()  # again: the process can outlive its socket for a moment, and status still read "playing"
            ended = False
        sleep(LOOK_AGAIN_SECONDS)


def follow_slots(slots_dir, read_slots, notify, log=print, stopped=lambda: False, sleep=time.sleep, watch=watch):
    """Watch every slot `read_slots()` names, and one added later within SLOTS_SECONDS. Settings that cannot be
    read are said once, and read again."""
    following, said = set(), None
    while not stopped():
        try:
            new, said = [slot for slot in read_slots() if slot not in following], None
        except Exception as error:  # a settings file with a mistake in it must not stop the web page
            if str(error) != said:
                said = str(error)
                log(f'player.events.settings.failed {said}')
            new = []
        for slot in new:
            following.add(slot)
            threading.Thread(target=watch, args=(slots_dir / str(slot) / 'mpv-socket', lambda slot=slot: notify(slot)),
                             daemon=True, name=f'player-events-{slot}').start()
        sleep(SLOTS_SECONDS)


def start(slots_dir, read_slots, notify, log=print):
    """Follow the players in the background. `notify(slot)` is called for each change."""
    threading.Thread(target=follow_slots, args=(slots_dir, read_slots, notify, log), daemon=True,
                     name='player-events').start()
