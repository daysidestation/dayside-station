"""Where a playlist picks up again, and how repeat maps onto the player."""
from pathlib import Path
import re

_POSITION = re.compile(r'[0-9]+([.][0-9]+)?')

#: mode -> the player's (loop-file, loop-playlist, keep-open)
REPEAT = {'off': ('no', 'no', 'yes'), 'one': ('inf', 'no', 'no'), 'all': ('no', 'inf', 'no')}


def entries(playlist):
    """The playlist's tracks in order, without its comment lines."""
    try:
        lines = Path(playlist).read_text().split('\n')
    except OSError:
        return []
    return [line for line in lines if line and not line.startswith('#')]


def track_id(entry):
    return Path(entry).name.removesuffix('.mp3')


def index_of(tracks, identity):
    """The track's place in the list, or None."""
    return next((i for i, entry in enumerate(tracks) if track_id(entry) == identity), None)


def by_track(tracks, saved, track, position):
    """Follow the saved track to wherever a rebuilt playlist put it. If it is gone, start over."""
    identity = saved.get('track_id')
    if not identity:
        return track, position
    place = index_of(tracks, str(identity))
    return (0, 0) if place is None else (place, position)


def clamp(tracks, track, position, duration_of):
    """A place the player can start from.

    The player applies a start position to every file, so one past a track's end burns
    through the whole list and exits. Out of range starts over; past the end starts the
    track again; a track whose length cannot be read keeps its position.
    """
    track, position = str(track), str(position)
    if not re.fullmatch(r'[0-9]+', track) or int(track) >= len(tracks):
        return 0, '0'
    place = int(track)
    # Zero can be saved as -0.000000, which the player refuses.
    if position.startswith('-') and _POSITION.fullmatch(position[1:]):
        return place, '0'
    if _POSITION.fullmatch(position):
        duration = str(duration_of(tracks[place]) or '')
        if _POSITION.fullmatch(duration) and float(position) >= float(duration):
            return place, '0'
    return place, position


def is_stalled(previous, current, paused):
    return not paused and bool(previous) and bool(current) and previous == current


def repeat_flags(mode):
    loop_file, loop_playlist, keep_open = REPEAT.get(mode, REPEAT['all'])
    return [f'--loop-playlist={loop_playlist}',
            *([f'--loop-file={loop_file}'] if loop_file != 'no' else []),
            *([f'--keep-open={keep_open}'] if keep_open != 'no' else [])]
