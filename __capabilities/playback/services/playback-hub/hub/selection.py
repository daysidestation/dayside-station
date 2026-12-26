"""What a speaker should play, from its settings, the time and any override.

Pure: no clock, no files. `now` is a datetime in the household's local time.
"""
import re
from urllib.parse import quote

DEFAULT_QUEUE_BASE = 'https://daysidestation.kckern.net/api/v1/queue/plex/'
FIRE_WINDOW_SECONDS = 60

DAYS = ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')
_WINDOW_TIME = re.compile(r'([01]?[0-9]|2[0-3]):([0-5][0-9])')
_FIRE_TIME = re.compile(r'([0-9]{1,2}):([0-9]{2})')
_WATCHLIST_ID = re.compile(r'[A-Za-z0-9_-]{1,128}')


def _or(value, fallback):
    """The settings treat a missing, null or false value alike."""
    return fallback if value is None or value is False else value


def _minutes(value):
    match = _WINDOW_TIME.fullmatch(str(value))
    return int(match[1]) * 60 + int(match[2]) if match else None


def in_window(start, end, now):
    """Start is included, end is not. Equal times mean all day; a window may pass midnight."""
    first, last = _minutes(start), _minutes(end)
    if first is None or last is None:
        return False
    minute = now.hour * 60 + now.minute
    if first == last:
        return True
    if first < last:
        return first <= minute < last
    return minute >= first or minute < last


def day_matches(days, now):
    today = DAYS[now.weekday()]
    if isinstance(days, str):
        return days == 'all' or (days == 'weekdays' and now.weekday() < 5) or (days == 'weekends' and now.weekday() >= 5)
    return isinstance(days, list) and today in days


def in_fire_window(time_of_day, now):
    match = _FIRE_TIME.fullmatch(str(time_of_day))
    if not match:
        return False
    target = int(match[1]) * 3600 + int(match[2]) * 60
    second = now.hour * 3600 + now.minute * 60 + now.second
    return target <= second < target + FIRE_WINDOW_SECONDS


def active_schedule(device, now):
    for schedule in device.get('schedules') or []:
        start, end = _or(schedule.get('start'), ''), _or(schedule.get('end'), '')
        if start == '' and end == '':
            return schedule
        if start != '' and end != '' and in_window(start, end, now):
            return schedule
    return None


def _alternate(device, now):
    queue, start, end = (_or(device.get(f'alternate_{key}'), '') for key in ('queue', 'start', 'end'))
    return bool(queue and start and end) and in_window(start, end, now)


def resolve_queue(value, queue_base=None):
    """A configured queue as an address, '' for none, None for one that cannot be used."""
    value, base = str(_or(value, '')), queue_base or DEFAULT_QUEUE_BASE
    if not value:
        return ''
    if value.startswith('watchlist:'):
        identity = value[len('watchlist:'):]
        origin = re.match(r'https?://[^/?#]+', base)
        if not _WATCHLIST_ID.fullmatch(identity) or not origin:
            return None
        return f'{origin[0]}/api/v1/queue/watchlist/{identity}'
    return value if re.match(r'https?://', value) else base + value


def queue_for(device, now, phase='primary', queue_base=None):
    if 'wind_down' in device:
        raw = device['wind_down']['fallback_queue'] if phase == 'fallback' else device.get('queue')
    elif (schedule := active_schedule(device, now)) is not None:
        raw = schedule.get('queue')
    else:
        raw = device.get('alternate_queue' if _alternate(device, now) else 'queue')
    return resolve_queue(raw, queue_base)


def shuffle_for(device, now, phase='primary'):
    if 'wind_down' in device:
        return phase == 'fallback'
    if (schedule := active_schedule(device, now)) is not None:
        return _or(schedule.get('shuffle'), False)
    return _or(device.get('alternate_shuffle' if _alternate(device, now) else 'shuffle'), False)


def bumper_for(device, now, queue_base=None):
    schedule = active_schedule(device, now) or {}
    return resolve_queue(_or(schedule.get('bumper'), '') or device.get('bumper'), queue_base)


def set_param(url, key, value):
    """Set one query parameter, replacing any it already has. `value` is already encoded."""
    base, _, query = url.partition('?')
    kept = [part for part in query.split('&') if part and part != key and not part.startswith(key + '=')]
    return f"{base}?{'&'.join([*kept, f'{key}={value}'])}"


def armed_queue(arm, queue_base=None):
    """The address an override plays. The station does the shuffle and puts `start` first."""
    url = resolve_queue(arm.get('queue'), queue_base)
    if not url:
        return url
    if arm.get('shuffle') is True:
        url = set_param(url, 'shuffle', 'true')
    if start := str(_or(arm.get('start'), '')):
        url = set_param(url, 'start', quote(start, safe='-_.~'))
    return url


def playlist_shuffle(arm, default):
    """The hub never reshuffles a play that said how it should be ordered."""
    return False if arm and ('shuffle' in arm or 'start' in arm) else default


def volume_range(device):
    volume = _or(device.get('volume'), {})
    return tuple(_or(volume.get(key), fallback) for key, fallback in (('default', 60), ('min', 0), ('max', 100)))


def _whole(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def armed_volume(arm, low, high):
    """The volume an override asked for, within the speaker's limits; None when it named none."""
    asked = _whole((arm or {}).get('volume'))
    return None if asked is None else min(max(asked, low), high)


def volume_ceiling(device, arm):
    """A play that asked for its volume may pass the everyday limit, up to `explicit_max`."""
    everyday = volume_range(device)[2]
    if not arm or arm.get('volume_explicit') is not True:
        return everyday
    explicit = _whole(_or(device.get('volume'), {}).get('explicit_max'))
    return everyday if explicit is None else explicit
