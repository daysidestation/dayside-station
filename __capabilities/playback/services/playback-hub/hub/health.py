"""Watches running players: tracks that freeze, and sound that lands on the wrong speaker."""
import re
import time

from . import resume

REPAIR_AGAIN_SECONDS = 120
HEARTBEAT_SECONDS = 180
NO_PLAYER_ALERT_SECONDS = 300
DEATHS_ALERT = 3


class Health:
    """One speaker's. `look()` runs every few seconds while its player is up.

    `alert(level, kind, message)` tells the household.
    """

    def __init__(self, player, cache, log, alert, clock=time.time):
        self._player, self._cache, self._log, self._alert, self._clock = player, cache, log, alert, clock
        self._deaths = 0
        self._beat = float('-inf')
        self._missing_since, self._told = None, False
        self._repaired = {}
        self.started()

    def started(self):
        """A new player: nothing seen of the last one applies."""
        self._position = self._track = None

    def look(self):
        """False when the player was playing to a speaker that is gone, and has been stopped."""
        player, remote = self._player, self._player.remote
        self._missing_since, self._told = None, False
        device, there = remote.output()
        if device and not there:
            # Its sound is already moving to another speaker, so there is no second look.
            self._log(player.who, 'audio.sink_reap', sink=device)
            player.stop(at_once=True)
            return False
        track, position, paused = remote.track(), remote.position(), remote.get('pause') is True
        if track and track != self._track:
            self._track = track
            self._announce(track, device)
        self._heartbeat(track, position, paused, device)
        frozen = track and resume.is_stalled(self._position, position, paused) and remote.get('eof-reached') is not True
        self._position = position
        if frozen:
            self._repair(track, position)
        return True

    def _announce(self, track, device):
        get, who = self._player.remote.get, self._player.who
        self._log(who, 'track.start', plex_id=track, idx=get('playlist-pos'), title=get('media-title') or '',
                  artist=get('metadata/by-key/artist') or '', album=get('metadata/by-key/album') or '', sink=device,
                  sink_live=int(bool(device)))

    def _heartbeat(self, track, position, paused, device):
        if self._clock() - self._beat >= HEARTBEAT_SECONDS:
            self._beat = self._clock()
            self._log(self._player.who, 'playback.heartbeat', plex_id=track or '', pos='' if position is None else position,
                      paused=str(paused).lower(), sink_live=int(bool(device)))

    def _repair(self, track, position):
        """The file is damaged where it stopped: fetch it again and go on from the same place."""
        who, now = self._player.who, self._clock()
        if now - self._repaired.get(track, float('-inf')) < REPAIR_AGAIN_SECONDS:
            return
        self._log(who, 'track.stall', plex_id=track, pos=position)
        url = self._cache.facts(track).get('source_url')
        if not url:
            self._log(who, 'track.stall_skip', plex_id=track, reason='no_source_url')
            return
        self._repaired = {track: now}
        if self._cache.replace(track, url, who):
            self._player.reopen(position)
        self._log(who, 'cache.revalidate', plex_id=track, reason='playback_stall')

    def died(self, status):
        """The player ended as soon as it started."""
        self._deaths += 1
        reason = self._player.last_words()
        self._log(self._player.who, 'mpv.exit_immediate', status=status, in_a_row=self._deaths, reason=reason)
        if self._deaths == DEATHS_ALERT:
            self._alert('error', 'player_dies', f'{self._player.name} is connected but its player stops as soon as it starts, '
                                                f'{self._deaths} times in a row: {reason}')

    def stayed_up(self):
        self._deaths = 0

    def missing(self):
        """The speaker is connected and should be playing, but has no player."""
        now = self._clock()
        if self._missing_since is None:
            self._missing_since = now
        elif now - self._missing_since >= NO_PLAYER_ALERT_SECONDS and not self._told:
            self._told, gone = True, int(now - self._missing_since)
            self._log(self._player.who, 'playback.silent_slot', silent_sec=gone)
            self._alert('warning', 'slot_silent', f'{self._player.name} is connected and should be playing, but has had no '
                                                  f'player for about {gone // 60} minutes. Its sound output may be missing.')


_SINK = re.compile(r'bluez_output\.([0-9A-Fa-f_]+)(?:\.[0-9]+)?:playback_FL')


def speakers_fed(graph):
    """From `pw-link -l`: how many players feed each Bluetooth speaker, by address."""
    fed, speaker = {}, None
    for line in graph.split('\n'):
        if line and not line[0].isspace():
            match = _SINK.fullmatch(line.strip())
            speaker = match[1].replace('_', ':').upper() if match else None
        elif speaker and '|<-' in line and 'mpv' in line:
            fed[speaker] = fed.get(speaker, 0) + 1
    return fed


def speakers_present(graph):
    return {found.replace('_', ':').upper() for found in re.findall(r'bluez_output\.([0-9A-Fa-f_]+)', graph)}


class Strays:
    """Two players on one speaker means one of them lost its own speaker and moved over."""

    def __init__(self, log, alert):
        self._log, self._alert, self._told = log, alert, False

    def look(self, graph, players):
        """`players` maps a speaker's address to its running player. Returns the addresses stopped."""
        doubled = {address: count for address, count in speakers_fed(graph).items() if count > 1}
        if not doubled:
            self._told = False
            return []
        if not self._told:
            self._told = True
            for address, count in doubled.items():
                self._log(players[address].who if address in players else 'cross-bleed', 'audio.cross_bleed', sink=address, mpv_inputs=count)
            self._alert('warning', 'cross_bleed', "One speaker's sound moved onto another speaker, so the stray player is being "
                                                  f"stopped ({', '.join(doubled)}).")
        present = speakers_present(graph)
        stopped = [address for address in players if address.upper() not in present]
        for address in stopped:
            self._log(players[address].who, 'audio.cross_bleed_reap', mac=address)
            players[address].stop(at_once=True)
        return stopped
