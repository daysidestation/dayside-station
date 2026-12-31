"""One speaker: what it should play, starting that, and ending it.

Everything that starts or stops a speaker's player goes through here. A start takes many
seconds, and a stop, a newer play or a lost connection may overtake it at any moment: each
of those begins a new turn, and a start belonging to an earlier turn gives up.
"""
from dataclasses import dataclass, field
from datetime import datetime
import json
from pathlib import Path
import subprocess
import sys
import threading
import time

from session_policy import apply_policy
from . import resume, selection
from .arms import write_json
from .health import Health
from .light import light_epoch
from .player import Player
from .playlists import is_shuffled

CODE = Path(__file__).resolve().parent.parent
NO_OUTPUT_PAUSE_SECONDS = 20


@dataclass
class Services:
    """What all speakers share. `settings()` gives the hub's current settings."""
    base: Path
    settings: object
    arms: object
    lists: object
    cache: object
    bluetooth: object
    sound: object
    log: object
    alert: object
    now: object = datetime.now


@dataclass
class Plan:
    queue: str
    shuffle: bool = False
    bumper: str = ''
    resume_track: bool = True       # begin at the saved track
    resume_position: bool = True    # and at the saved place in it
    arm: dict | None = None
    cast: str | None = None
    session: dict | None = None     # a wind-down speaker's session
    began: float = field(default_factory=time.monotonic, compare=False)


def _seconds_long(path):
    try:
        done = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path],
                              capture_output=True, text=True, timeout=10, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return ''
    return done.stdout.strip()


def _name(start):
    return str(start).removeprefix('plex:').removesuffix('.mp3')


class Speaker:
    """`dropped(cast)` is told when a shared speaker drops during a play that is kept for it."""

    def __init__(self, slot, services, light, *, dropped=lambda _cast: None, clock=time.time):
        self.slot, self.who, self._hub, self._light = slot, str(slot), services, light
        self._dropped, self._clock = dropped, clock
        self.folder = Path(services.base) / 'slots' / str(slot)
        self.folder.mkdir(parents=True, exist_ok=True)
        self.player = Player(self.folder, self.who, services.log, name=self.name)
        self.health = Health(self.player, services.cache, services.log, services.alert)
        self._starting = threading.RLock()  # one start at a time
        self._gate = threading.RLock()      # held only for moments: a turn cannot end while its player is launched
        self._turn, self._linked, self._pause_until, self._buttons = 0, False, 0, None
        self._playing_queue = None
        self._playing = None  # the play in the player, by its id
        self._player_light_since = None
        self._pending_light = None

    def _log(self, event, **details):
        self._hub.log(self.who, event, **details)

    @property
    def device(self):
        return next((d for d in self._hub.settings()['devices'] if d['slot'] == self.slot), {'slot': self.slot})

    @property
    def name(self):
        """What people call it."""
        device = self.device
        return device.get('label') or device.get('name') or device.get('color') or 'The speaker'

    @property
    def address(self):
        return self.device.get('mac') or ''

    @property
    def is_shared(self):
        return self.device.get('class') == 'public'

    # What to play

    def _policy(self, action, session=None):
        return apply_policy(self._hub.base, self.device, action, session_id=session)

    def plan(self):
        """What it should play now, or None."""
        if (self.folder / '.released').exists():
            return None  # handed back to a phone, until it is asked again or comes by itself
        device, base, now = self.device, self._hub.settings().get('queue_base'), self._hub.now()
        if device.get('wind_down'):
            session = self._policy('ensure')
            if not session['allowed']:
                return None
            queue, saved = selection.queue_for(device, now, session['phase'], base), self._saved()
            same = all(saved.get(key) == session[key] for key in ('session_id', 'phase'))
            return Plan(queue, selection.shuffle_for(device, now, session['phase']), resume_track=same, resume_position=same,
                        session=session) if queue else None
        arm = self._hub.arms.read(self.slot)
        if arm and not arm.get('played') and arm.get('dispatch_progress', {}).get('phase') == 'failed':
            return None  # Keep the failure visible until a new request replaces it.
        if arm and self.light_pending(self._hub.arms.cast_id(arm)):
            return None
        if arm is None and (self.is_shared or self._hub.arms.is_armed(self.slot)):
            return None  # nothing was asked for, or what was cannot be read
        own = selection.queue_for(device, now, 'primary', base)
        shuffle = selection.playlist_shuffle(arm, selection.shuffle_for(device, now))
        asked, ordered = self._shuffle_asked(self._shuffle_key(arm, own)), arm
        if asked is not None and arm:
            ordered, shuffle = {**arm, 'shuffle': asked}, False  # the station shuffles what was asked for
        elif asked is not None:
            shuffle = asked
        queue = (selection.armed_queue(ordered, base) if arm else None) or own
        if not queue:
            return None
        again = self.is_shared and arm['played'] is True  # its speaker came back during the play
        return Plan(queue, bool(shuffle),
                    selection.bumper_for(device, now, base) or '', again or device.get('resume_queue') is not False,
                    again or device.get('resume_track') is not False, arm, self._hub.arms.cast_id(arm) if arm else None)

    # In order, or shuffled

    @property
    def _shuffle_file(self):
        return self.folder / '.shuffle'

    def _shuffle_key(self, arm, queue):
        """What a choice of order belongs to: this play, or the speaker's own queue."""
        return self._hub.arms.cast_id(arm) if arm else queue

    def _shuffle_state(self):
        try:
            state = json.loads(self._shuffle_file.read_text())
        except (OSError, ValueError):
            return {}
        return state if isinstance(state, dict) else {}

    def _shuffle_asked(self, key):
        state = self._shuffle_state()
        return state['on'] if state.get('asked') is True and state.get('for') == key and isinstance(state.get('on'), bool) else None

    def _say_order(self, plan):
        """Keep whether the list just made is shuffled, for the web page and the station."""
        key = self._shuffle_key(plan.arm, plan.queue)
        if self._shuffle_asked(key) is None:
            write_json(self._shuffle_file, {'for': key, 'on': bool(plan.shuffle or is_shuffled(plan.queue)), 'asked': False})

    def ask_shuffle(self, on):
        """Remember the order someone chose for what is on now. `reorder` does the slow part. False with nothing on."""
        with self._gate:
            plan = self.plan()
            if not self.player.pid or not plan or self._playing != plan.cast:
                return False
            before = self._shuffle_state()
            own = selection.queue_for(self.device, self._hub.now(), 'primary', self._hub.settings().get('queue_base'))
            write_json(self._shuffle_file, {'for': self._shuffle_key(plan.arm, own), 'on': on, 'asked': True})
            return before

    def reorder(self, on, before):
        """Put the other tracks in the chosen order. The one playing goes on."""
        with self._starting:
            turn, plan = self._turn, self.plan()
            if not self.player.pid or not plan or self._playing != plan.cast or self._shuffle_state().get('on') is not on:
                return  # it ended, or was asked the other way meanwhile

            def wanted():
                return self._still(turn, plan)
            done = self._hub.lists.reorder(self.slot, self.who, plan.queue, shuffle=plan.shuffle, from_lead=on,
                                           lead=self.player.remote.track() or '')
            if not done:
                write_json(self._shuffle_file, before)  # nothing changed, so nothing may say it did
                self._log('shuffle.failed', on=on)
                return
            self.player.update_list('if_more')
            self.in_background(self._finish_list, wanted, 'if_more')

    def _saved(self):
        try:
            saved = json.loads((self.folder / 'state.json').read_text())
        except (OSError, ValueError):
            return {}
        return saved if isinstance(saved, dict) else {}

    def _still(self, turn, plan):
        """Whether nothing has overtaken a start."""
        if self._turn != turn or not self._hub.arms.is_current(self.slot, plan.cast):
            return False
        if plan.session:
            now = self._policy('tick', plan.session['session_id'])
            return now['accepted'] and now['allowed'] and now['phase'] == plan.session['phase']
        return True

    def _place(self, plan, tracks):
        fresh = plan.arm and plan.arm.get('played') is not True
        if fresh and plan.arm.get('dispatch_id') and not plan.arm.get('start'):
            return 0, '0'
        if fresh and plan.arm.get('start'):
            return self._named_start(plan.arm['start'], tracks), '0'
        saved = self._saved()
        track = saved.get('track', 0) if plan.resume_track else 0
        position = saved.get('position', 0) if plan.resume_position else 0
        if self.is_shared and plan.arm and not fresh:
            track, position = resume.by_track(tracks, saved, track, position)
        return resume.clamp(tracks, track, position, _seconds_long)

    def _named_start(self, start, tracks):
        place = resume.index_of(tracks, _name(start))
        if place is not None:
            return place
        known = (self.folder / '.queue_ids')
        listed = known.exists() and _name(start) in known.read_text().split('\n')
        self._log('cast.start_not_ready' if listed else 'cast.start_not_found', start=start)
        return 0

    def _volume(self, arm):
        usual, low, _ = selection.volume_range(self.device)
        asked = selection.armed_volume(arm, low, selection.volume_ceiling(self.device, arm))
        return usual if asked is None else asked

    # Starting

    def start(self):
        """Play what this speaker should be playing. True once it is, False when that failed,
        None when there is nothing to play or something else overtook it."""
        with self._starting:
            if self.player.pid:
                return True
            turn, plan = self._turn, self.plan()
            if plan is None:
                return None
            done = self._start(turn, plan)
            if done is False and not self._still(turn, plan):
                return None
            if done is False and plan.cast:
                self._hub.arms.progress(self.slot, plan.cast, 'failed')
            return done

    def _start(self, turn, plan):
        def wanted():
            return self._still(turn, plan)
        hub, address, wind_down = self._hub, self.address, plan.session['phase'] if plan.session else None
        self.player.clear_strays()
        # A sender waiting for this very play must not be told that an older list was it.
        fresh = bool(plan.arm and plan.arm.get('dispatch_id') and plan.arm.get('played') is not True)
        warm = not fresh and hub.lists.is_warm(self.slot, plan.queue, self._clock())
        if warm:
            self._log('playlist.warm_reuse')
        elif not self._prepare(plan, fresh, wanted):
            return False
        output = hub.sound.wait_for_output(address)
        if not output:
            self._log('audio.no_output', mac=address)
            return False
        track, position = self._place(plan, resume.entries(self.folder / 'playlist.m3u'))
        options = {'media_buttons': not plan.session and hub.bluetooth.shows_media(address)}
        self.player.session = {}
        if plan.session:
            self.player.session = {key: plan.session[key] for key in ('session_id', 'phase')}
            options |= {'loop': 'no' if wind_down == 'primary' else 'inf', 'scripts': [
                f'--script={CODE}/wind_down.lua', f'--script-opts=wind_down-base={hub.base},wind_down-code={CODE},'
                f"wind_down-slot={self.slot},wind_down-session_id={plan.session['session_id']}"]}
        if not self.check_light(plan.cast):
            return False
        with self._gate:
            if not wanted():
                return False
            self.player.spawn(output, self._volume(plan.arm), track, position, **options)
            self._player_light_since = light_epoch(plan.arm)
        def entry_ready(pid, first):
            if wanted():
                hub.arms.progress(self.slot, plan.cast, 'checking', pid, first)
                self._log('dispatch.ready', dispatch_id=plan.arm['dispatch_id'],
                          ms=round((time.monotonic() - plan.began) * 1000))

        early = fresh and plan.arm.get('start_seconds') is None
        status = self.player.settle(entry_ready if early else None)
        if not wanted():
            return False
        if status:
            self.health.died(status)
            return False
        self.health.stayed_up()
        self.health.started()
        if not self._reached(plan, wanted):
            return False
        self.in_background(self._connect_buttons, turn, plan)
        if not warm:
            self.in_background(self._finish_list, wanted)
        return True

    def _prepare(self, plan, fresh, wanted):
        began = time.monotonic()
        errors = []
        ready = self._hub.lists.prepare(
            self.slot, self.who, plan.queue, shuffle=plan.shuffle,
            bumper='' if fresh and plan.arm else plan.bumper, start=(plan.arm or {}).get('start', ''),
            fresh=fresh, wind_down=plan.session['phase'] if plan.session else None, wanted=wanted,
            on_error=errors.append)
        if ready and not plan.session:
            self._say_order(plan)
        if fresh and (plan.arm or {}).get('dispatch_id'):
            self._log('dispatch.verified' if ready else 'dispatch.failed', dispatch_id=plan.arm['dispatch_id'],
                      ms=round((time.monotonic() - began) * 1000), reason=errors[0] if errors else '')
        return ready

    def _reached(self, plan, wanted):
        """Only publish a transfer after the player reaches the requested position."""
        arm = plan.arm
        if arm and arm.get('played') is not True and arm.get('start_seconds') is not None:
            if not self._seek(plan, wanted):
                with self._gate:
                    if wanted():
                        self._hub.arms.progress(self.slot, plan.cast, 'failed')
                        self.halt(at_once=True)
                return False
            if not wanted():
                return False
            self._hub.arms.update_cast(self.slot, plan.cast,
                                       lambda a: {k: v for k, v in a.items() if k != 'start_seconds'})
        self._playing = plan.cast
        self._playing_queue = arm.get('queue') if arm else self.device.get('queue')
        if not arm:
            return True
        if arm.get('dispatch_id'):
            self._log('dispatch.loaded', dispatch_id=arm['dispatch_id'],
                      ms=round((time.monotonic() - plan.began) * 1000))
            first = self.player.remote.get('playlist/0/id')
            if isinstance(first, int):
                self._hub.arms.progress(self.slot, plan.cast, 'loaded', self.player.pid, first)
        else:
            self._hub.arms.mark_played(self.slot, plan.cast)
        return True

    def _seek(self, plan, wanted):
        seconds, tracks = plan.arm['start_seconds'], resume.entries(self.folder / 'playlist.m3u')
        track = _name(plan.arm['start']) if plan.arm.get('start') else resume.track_id(tracks[0]) if tracks else None
        if track is None or resume.index_of(tracks, track) is None:
            self._log('cast.start_seek', result='skipped', why='start_not_found', seconds=seconds)
            return False
        done = self.player.seek(track, seconds, wanted)
        self._log('cast.start_seek', result='ok' if done else 'fail', seconds=seconds)
        return done

    def _finish_list(self, wanted, carry_on='yes'):
        if self._hub.lists.finish(self.slot, self.who, wanted):
            self.player.update_list(carry_on)

    def in_background(self, work, *words):
        def run():
            try:
                work(*words)
            except Exception as problem:  # it must show in the log, and harm nothing else
                self._log('hub.task_failed', task=work.__name__, reason=repr(problem))
        threading.Thread(target=run, daemon=True, name=f'{work.__name__}-{self.slot}').start()

    def cast(self, queue, *, repeat='', **details):
        """Something was asked for. Returns its id at once; `deliver` does the slow part."""
        with self._gate:
            previous = self._playing_queue if self.player.pid else None
            arm = self._hub.arms.arm(self.slot, queue, previous_queue=previous, **details)
            self._pending_light = arm['cast_id'] if self._power_switch() else None
            self.player.set_repeat(repeat if repeat in resume.REPEAT else 'all')
        self._log('cast.armed', cast_id=arm['cast_id'], queue=queue, source=arm['source'])
        return arm['cast_id']

    def _power_switch(self):
        device = self.device
        if device.get('class') == 'public' and not device.get('wind_down'):
            return device.get('ha_entity_id')

    def light_pending(self, cast: str) -> bool:
        with self._gate:
            return bool(cast and cast == self._pending_light)

    def check_light(self, cast: str | None = None) -> bool:
        entity, arms = self._power_switch(), self._hub.arms
        if not entity:
            return True
        with self._gate:
            arm = arms.read(self.slot)
            if not arm:
                return False
            current = arms.cast_id(arm)
            if self.light_pending(current) or (cast and cast != current):
                return False
        result = self._light.verify(entity, current)
        if result == 'ok':
            return arms.is_current(self.slot, current)
        if result != 'ended':
            self.end(at_once=True, only=current, keep_light=True, reason='light_' + result)
        return False

    def watch_light(self) -> None:
        self.check_light()

    def _check_player_power(self, cast, since):
        # A new arm can outlive a failed playlist replacement. It cannot renew the old player's power.
        with self._gate:
            if self._pending_light != cast or not self._hub.arms.is_current(self.slot, cast):
                return
            if self.player.pid and (not since or since != self._player_light_since):
                self.halt(at_once=True)

    def deliver(self, cast):
        """Power the speaker for a fresh request, then play if it still stands."""
        entity, arms = self._power_switch(), self._hub.arms
        if entity:
            if not self.light_pending(cast):
                return 'ended'
            try:
                light = self._light.turn_on(entity, cast, self._hub.bluetooth.is_connected(self.address) is True,
                                            lambda: arms.progress(self.slot, cast, 'connecting'),
                                            observed=lambda since: self._check_player_power(cast, since))
                if light == 'ended' or not arms.is_current(self.slot, cast):
                    return 'ended'
                result = self._light.confirm(entity, cast) if light == 'on' else 'unknown'
                if result == 'ended':
                    return 'ended'
                if result != 'ok':
                    self.end(at_once=True, only=cast, keep_light=True, reason='light_' + result)
                    return 'failed'
            finally:
                with self._gate:
                    if self._pending_light == cast:
                        self._pending_light = None
        if not arms.is_current(self.slot, cast):
            return 'ended'
        self.play()
        return 'on' if arms.is_current(self.slot, cast) else 'ended'

    def play(self):
        """Something new was asked for: replace what is playing, or start.

        None also when the speaker is not connected: it starts when it comes.
        """
        if self._hub.bluetooth.is_connected(self.address) is False:
            return None
        with self._starting:
            if not self.player.pid or self.device.get('wind_down'):
                return self.start()
            turn, plan = self._turn, self.plan()
            if plan is None:
                return None
            if plan.cast and plan.cast == self._playing:
                return True  # it began while this waited, for the light or an earlier play

            def wanted():
                return self._still(turn, plan)
            if not self._prepare(plan, bool((plan.arm or {}).get('dispatch_id')), wanted):
                if not wanted():
                    return None
                self._hub.arms.progress(self.slot, plan.cast, 'failed')
                return False
            start = (plan.arm or {}).get('start')
            place = self._named_start(start, resume.entries(self.folder / 'playlist.m3u')) if start else 0
            if not self.check_light(plan.cast):
                return None
            with self._gate:
                if not wanted():
                    return None
                loaded = self.player.load(place)
                if loaded and plan.arm and plan.arm.get('volume') is not None:
                    self.player.remote.set('volume', self._volume(plan.arm))
            if not loaded:
                self._hub.arms.progress(self.slot, plan.cast, 'failed')
                return False
            if not self._reached(plan, wanted):
                return False
            self.in_background(self._finish_list, wanted)
            return True

    def refresh(self):
        """Follow changes to the queue while it plays. The track that is playing goes on."""
        if not self.player.pid or self.device.get('wind_down') or not self._starting.acquire(blocking=False):
            return
        try:
            turn, plan = self._turn, self.plan()
            if not plan or self._playing != plan.cast:
                return  # The latest request may have failed while the previous playlist kept playing.
            queue = self._hub.lists.changed(self.slot, self.who, plan.queue)
            if not queue:
                return
            track = self.player.remote.track()
            place = self.player.remote.get('playlist-pos')
            if not track and not (isinstance(place, int) and place < 0):
                self._log('reconcile.skip', reason='no_current')  # between two tracks: not the same as nothing playing
                return

            def wanted():
                return self._still(turn, plan)
            if not wanted():
                return
            if not self._hub.lists.rebuild(self.slot, self.who, queue, shuffled=is_shuffled(plan.queue),
                                           shuffle=plan.shuffle, lead=track or ''):
                self._log('reconcile.fail', reason='rebuild')
                return
            self.player.update_list('if_more')
            self.in_background(self._finish_list, wanted, 'if_more')
        finally:
            self._starting.release()

    def play_fallback(self, session):
        """A wind-down speaker was skipped past its last track: shuffle its second queue from now on.

        The same player goes on, paused meanwhile, so the end of the session stays where it was.
        """
        with self._starting:
            turn, plan = self._turn, self.plan()
            if not plan or not plan.session or plan.session['phase'] != 'fallback' or plan.session['session_id'] != session:
                return False

            def wanted():
                return self._still(turn, plan)
            if not self._prepare(plan, True, wanted):
                return False
            with self._gate:
                if not wanted() or not self.player.remote.set('loop-playlist', 'inf') or not self.player.load():
                    return False
                self.player.session = {key: plan.session[key] for key in ('session_id', 'phase')}
            self.player.remote.do('script-message', 'hub-fallback-loaded')
            self._finish_list(wanted)
            return True

    # The speaker's own buttons

    def _connect_buttons(self, turn, plan):
        found = self._hub.bluetooth.wait_for_buttons(self.address)
        if not found:
            self._log('buttons.not_found')
            return
        _, low, _ = selection.volume_range(self.device)
        with self._gate:
            if self._turn != turn:
                return
            self._release_buttons()
            with (self.folder / 'avrcp.log').open('ab') as said:
                self._buttons = subprocess.Popen(
                    [sys.executable, str(CODE / 'avrcp_dispatch.py'), found, str(self.folder / 'mpv-socket'), self.who,
                     '--min-volume', str(low), '--max-volume', str(selection.volume_ceiling(self.device, plan.arm)),
                     *(['--wind-down'] if plan.session else [])], stdin=subprocess.DEVNULL, stdout=said, stderr=said)
            self._log('buttons.connected', device=found)

    def _release_buttons(self):
        if self._buttons:
            self._buttons.terminate()
            self._buttons.wait()
            self._buttons = None

    # Ending

    def halt(self, at_once=False):
        """Stop the sound. What was asked for stands, so it can go on later."""
        with self._gate:
            self._turn += 1
            self._playing = self._playing_queue = None
            self._player_light_since = None
            if at_once:
                self.player.stop(at_once=True)  # before anything else: see Player.stop
            self._hub.lists.cancel(self.slot)
            self._release_buttons()
            if not at_once:
                self.player.stop()

    def end(self, at_once=False, *, only=None, keep_light=False, reason='', wait=True):
        """The play is over: forget it, stop, and put its light back.

        `only` names the play to end; when another has taken its place, nothing happens.
        `wait` False answers before the light has changed, which can take half a minute.
        """
        with self._gate:
            arm = self._hub.arms.take(self.slot, only)
            if only and arm is None:
                return
            self._pending_light = None
            self.halt(at_once)
            self._forget_repeat()
            if arm and reason in ('light_off', 'light_changed', 'light_unknown'):
                self._log('cast.ended', cast_id=self._hub.arms.cast_id(arm), reason=reason)
        words = self.device, bool(arm and arm.get('lit_by_play') is True), keep_light, reason
        if wait:
            self._light.put_back(*words)
        else:
            self.in_background(self._light.put_back, *words)

    def disarm(self, only=None):
        """Forget what was asked for. The player goes on, and follows the speaker's own queue again."""
        self._hub.arms.take(self.slot, only)
        self._forget_repeat()

    def _forget_repeat(self):
        """Repeat belongs to a play, unless a newer one has already set its own."""
        if (self.folder / '.repeat').exists() and not self._hub.arms.is_armed(self.slot):
            self.player.set_repeat(None)
            self._log('repeat.reset', reason='arm_ended')

    # Coming and going

    def came(self):
        address = self.address
        self._log('bt.connect', mac=address)
        (self.folder / '.released').unlink(missing_ok=True)  # it chose the hub again
        if self.device.get('wind_down'):
            # Before waiting for the connection to settle: an ended session's speaker is let go
            # within a second, and only this can open a new session.
            self._policy('connect')
        if not self._hub.bluetooth.holds(address):
            self._log('bt.connect_aborted', mac=address)
            return
        self._linked = True
        self.start()

    def left(self, reason='', at_once=True):
        arms = self._hub.arms
        with self._gate:
            if not self._linked and not self.player.pid:
                return
            self._linked = False
            arm = arms.read(self.slot)
            cast = arms.cast_id(arm) if arm else None
            keep = self.is_shared and arm and arm.get('played') is True
            self.halt(at_once)
        self._log('bt.disconnect', mac=self.address, **({'reason': reason} if reason else {}))
        with self._gate:
            if not arms.is_current(self.slot, cast):
                return
            if self.device.get('wind_down'):
                self._policy('drop')
            if keep:
                self._dropped(cast)
                return
            # Keep the identity check atomic, but restore power outside the gate.
            self.end(at_once, only=cast, wait=not self.device.get('ha_entity_id'))
        if not self.is_shared and selection.active_schedule(self.device, self._hub.now()):
            self._hub.bluetooth.call_back(self.address)

    def lost_output(self):
        """Its player was just stopped because its sound output is gone. Give that time to return."""
        self._pause_until = self._clock() + NO_OUTPUT_PAUSE_SECONDS
        self.halt(at_once=True)

    def session(self):
        """A wind-down speaker's session, begun if there is none."""
        return self._policy('ensure')

    def stop_session(self):
        """A wind-down speaker's session is over, by hand."""
        if self.device.get('wind_down'):
            self._policy('stop')

    def let_go(self):
        """Disconnect it, so that a phone can have it. False when Bluetooth would not."""
        answered, record = self._hub.bluetooth.find(self.address)
        return answered and (not record or self._hub.bluetooth.let_go(self.address))

    def wind_down(self):
        """Every second: once a wind-down session has ended, let the speaker go so it can switch itself off."""
        if not self.device.get('wind_down') or self._policy('tick').get('phase') != 'ended':
            return
        connected = self._hub.bluetooth.is_connected(self.address)
        if connected:
            self.end()
            self.let_go()
        elif connected is False:
            self._policy('drop')

    def look(self):
        """Every few seconds: is it playing if it should be, and is all well?"""
        connected = self._hub.bluetooth.is_connected(self.address)
        if connected is None:
            return
        if not connected:
            if self._linked or self.player.pid:
                self.left(reason='watchdog_reap')
            return
        if self.player.pid:
            self._linked = True
            if not self.health.look():
                self.lost_output()
                return
            self.player.save_place()
            self.player.drop_bumper()
            return
        if self._clock() < self._pause_until or not self._starting.acquire(blocking=False):
            return
        try:
            if self.plan() is None or not self._hub.bluetooth.holds(self.address):
                return
            self._linked = True
            self.health.missing()
            started = self.start()
        finally:
            self._starting.release()
        if started:
            self._hub.sound.started(self.address)
        elif started is False:
            self._hub.sound.failed(self.address, self.who, self.name)
