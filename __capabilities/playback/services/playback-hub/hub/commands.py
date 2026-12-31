"""What the web page, the station and other programs can ask of the hub.

Every answer lists the speakers it applied to and, for each other one, why not.
"""
import re
import threading
import time

from slot_link import read_json

from . import resume, selection

DISPATCH = re.compile(r'[A-Za-z0-9_-]{1,128}')
PREPARED_SECONDS = 10

NOT_PLAYING = {'pause': "{} isn't playing anything to pause.", 'next': "{} isn't playing anything to skip.",
               'prev': "{} isn't playing anything to go back in.", 'volume': "{} isn't playing anything, so its volume can't be set."}
MISSING = {'play': 'A play needs something to play.', 'volume': 'A volume change needs a value.', 'repeat': 'Repeat is off, all or one.',
           'shuffle': 'Shuffle is on or off.'}
REFUSED = {'disconnect': "{} didn't let go of its Bluetooth link.", 'play': "{} couldn't start playing."}


class Skip(Exception):
    """One speaker was passed over, for this reason."""


class Unusable(ValueError):
    """The request makes no sense, for any speaker."""


def _sentence(reason, name, action):
    return {
        'unknown_target': 'No speaker is called {}.', 'session_ended': "{}'s wind-down session has ended.",
        'not_allowed': "{} isn't allowed to play right now.", 'not_playing': NOT_PLAYING.get(action, "{} isn't playing anything."),
        'bad_request': MISSING.get(action, f'The {action} command was missing a value.'),
        'unknown_action': f'The hub has no command called {action}.', 'not_supported': f"{{}} doesn't take the {action} command.",
        'failed': REFUSED.get(action, f"{{}} didn't take the {action} command."),
    }[reason].format(name)


def _whole(value):
    return int(value) if re.fullmatch(r'[0-9]+', str(value)) else None


class Commands:
    def __init__(self, speakers, rescues, arms, bluetooth, lists, settings, log, clock=time.time):
        """`speakers` and `rescues` go by speaker number."""
        self._speakers, self._rescues, self._arms, self._bluetooth = speakers, rescues, arms, bluetooth
        self._lists, self._settings, self._log, self._clock = lists, settings, log, clock
        self._prepared = {}
        self._actions = {'play': self._play, 'stop': self._stop, 'disconnect': self._disconnect, 'pause': self._pause,
                         'next': self._next, 'prev': self._prev, 'volume': self._volume, 'repeat': self._repeat,
                         'shuffle': self._shuffle,
                         'prewarm': self._prewarm}

    def run(self, action, target, content='', **options):
        """`target` is a speaker's color, several with commas between, all, all-private or all-public."""
        if not action or not target:
            raise Unusable('an action and a target are needed')
        dispatch = options.get('dispatch_id')
        if dispatch and (action != 'play' or not DISPATCH.fullmatch(dispatch)):
            raise Unusable('invalid playback dispatch id')
        content = '' if content is None else str(content)
        if content.startswith('watchlist:'):
            if not selection.resolve_queue(content, self._settings().get('queue_base')):
                raise Unusable('invalid watchlist id')
        chosen, unknown = self._chosen(target)
        applied, extra = [], {}
        skipped = [self._skipped(color, 'unknown_target', color, action) for color in unknown]
        for speaker in chosen:
            color = speaker.device.get('color')
            try:
                if action not in self._actions:
                    raise Skip('unknown_action')
                extra = self._actions[action](speaker, content, options) or extra
                applied.append(color)
            except Skip as reason:
                skipped.append(self._skipped(color, str(reason), speaker.name, action))
        return {'ok': True, 'action': action, 'applied': applied, 'skipped': skipped, 'applied_count': len(applied),
                'skipped_count': len(skipped), **extra}

    @staticmethod
    def _skipped(color, reason, name, action):
        return {'color': color, 'reason': reason, 'message': _sentence(reason, name, action)}

    def _chosen(self, target):
        speakers = list(self._speakers.values())
        groups = {'all': speakers, 'all-private': [s for s in speakers if not s.is_shared], 'all-public': [s for s in speakers if s.is_shared]}
        if target in groups:
            return groups[target], [] if groups[target] else [target]
        colors = target.replace(',', ' ').split()
        by_color = {speaker.device.get('color'): speaker for speaker in speakers}
        return [by_color[c] for c in colors if c in by_color], [c for c in colors if c not in by_color] or ([] if colors else [target])

    def _later(self, work, *words):
        def run():
            try:
                work(*words)
            except Exception as problem:  # it must show in the log
                self._log('commands', 'hub.task_failed', task=work.__name__, reason=repr(problem))
        threading.Thread(target=run, daemon=True, name=f'command-{work.__name__}').start()

    # Playing

    def _play(self, speaker, content, options):
        if speaker.device.get('wind_down'):
            self._play_session(speaker, content, options)
            return
        if not content:
            raise Skip('bad_request')
        device, volume, minutes = speaker.device, _whole(options.get('volume')), _whole(options.get('duration'))
        asked = volume is not None
        if speaker.is_shared:
            minutes = minutes or _whole(device.get('cast_max_min'))
            volume = volume if asked else _whole(device.get('cast_volume'))
        shuffle = options.get('shuffle')
        cast = speaker.cast(content, volume=volume, minutes=minutes, source='api', shuffle=shuffle if isinstance(shuffle, bool) else None,
                            start=options.get('start') or '', start_seconds=options.get('start_seconds'), volume_explicit=asked,
                            dispatch_id=options.get('dispatch_id') or '', repeat=options.get('repeat') or '')
        self._later(speaker.deliver, cast)

    def _play_session(self, speaker, content, options):
        """It goes on with its own session. Nothing else can be put in its place."""
        if options.get('dispatch_id') or content.startswith('watchlist:'):
            raise Skip('not_allowed')
        if (now := speaker.session()) and not now['allowed']:
            raise Skip('session_ended' if now.get('phase') == 'ended' else 'not_allowed')
        if speaker.player.pid:
            speaker.player.remote.set('pause', False)
        else:
            self._later(speaker.play)

    def _stop(self, speaker, _content, _options):
        speaker.stop_session()
        speaker.end(wait=False)

    def _disconnect(self, speaker, _content, _options):
        speaker.stop_session()
        speaker.end(keep_light=True, reason='disconnect')  # its light powers it, also for the phone
        (speaker.folder / '.released').touch()
        if not speaker.let_go():
            self._log(speaker.who, 'bt.release_failed', mac=speaker.address)
            raise Skip('failed')
        self._log(speaker.who, 'bt.released', mac=speaker.address)

    # The player

    @staticmethod
    def _tell(speaker, *command):
        if not speaker.player.pid:
            raise Skip('not_playing')
        if not speaker.player.remote.do(*command):
            raise Skip('failed')

    def _pause(self, speaker, _content, _options):
        self._tell(speaker, 'cycle', 'pause')

    def _next(self, speaker, _content, _options):
        self._tell(speaker, *(('script-message', 'hub-next') if speaker.device.get('wind_down') else ('playlist-next',)))

    def _prev(self, speaker, _content, _options):
        self._tell(speaker, 'playlist-prev')

    def _volume(self, speaker, content, options):
        volume = _whole(content or options.get('volume'))
        if volume is None:
            raise Skip('bad_request')
        ceiling = selection.volume_ceiling(speaker.device, self._arms.read(speaker.slot))
        self._tell(speaker, 'set_property', 'volume', min(volume, ceiling))

    def _repeat(self, speaker, content, _options):
        if content not in resume.REPEAT:
            raise Skip('bad_request')
        if speaker.device.get('wind_down'):
            raise Skip('not_supported')
        if not speaker.player.set_repeat(content):
            raise Skip('failed')
        self._log(speaker.who, 'repeat.set', mode=content)

    def _shuffle(self, speaker, content, _options):
        if content not in ('on', 'off'):
            raise Skip('bad_request')
        if speaker.device.get('wind_down'):
            raise Skip('not_supported')
        on = content == 'on'
        before = speaker.ask_shuffle(on)
        if before is False:
            raise Skip('not_playing')
        self._log(speaker.who, 'shuffle.set', on=on)
        self._later(speaker.reorder, on, before)

    # Getting ready for a play that is about to be asked for

    def _prewarm(self, speaker, content, options):
        if speaker.device.get('wind_down'):
            raise Skip('not_supported')
        content, call = content.removeprefix('plex:'), options.get('link') is not False
        link, reach = self._link(speaker, call)
        key, now = (speaker.slot, call, content), self._clock()
        self._prepared = {k: at for k, at in self._prepared.items() if now - at < PREPARED_SECONDS}
        if key in self._prepared:
            return {'link': link, 'caching': False, 'deduped': True}
        self._prepared[key] = now
        base, arm = self._settings().get('queue_base'), self._arms.read(speaker.slot)
        queue = selection.resolve_queue(content, base) if content else selection.armed_queue(arm, base) if arm else None
        if reach:
            self._bluetooth.call_back(speaker.address)
        if queue:
            self._later(self._lists.warm_first, speaker.who, queue)
        self._log(speaker.who, 'prewarm', link=link, want_link=call, caching=bool(queue), content_id=content)
        return {'link': link, 'caching': bool(queue), 'deduped': False}

    def _link(self, speaker, call):
        """(how the speaker's connection stands, whether to call it)"""
        answered, record = self._bluetooth.find(speaker.address)
        if record and record['connected']:
            return 'connected', False
        now, note = self._clock(), read_json(speaker.folder / '.fix.json') or {}
        if ((read_json(speaker.folder / '.link.json') or {}).get('hold_until') or 0) > now \
                or note.get('state') == 'pairing' and (note.get('until') or 0) > now:
            return 'held', False
        if not call or not speaker.is_shared or not answered or not record or (speaker.folder / '.released').exists():
            return 'down', False
        # A play that is waiting for it is already calling.
        rescue = self._rescues.get(speaker.slot)
        return 'connecting', not (self._arms.is_armed(speaker.slot) or rescue and rescue.is_busy())
