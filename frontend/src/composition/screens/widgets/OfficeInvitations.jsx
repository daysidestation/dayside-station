import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TogetherInvites, guestIdFor, peekHandoff } from '../../../../../__app_modules/games/together/browser/together.mjs';
import { useWebSocketSubscription } from '../../../hooks/useWebSocket.js';
import { useScreenOverlay } from '../../../../../__capabilities/screen-host/browser/overlays.mjs';
import { usePip } from '../../../../../__capabilities/screen-host/browser/pip.mjs';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useSoloKeyTap } from '../../../../../__app_modules/learning/piano/browser/game-platform/input/useSoloKeyTap.js';
import useSchoolGameAccess from '../../../../../__app_modules/learning/piano/browser/PianoKiosk/useSchoolGameAccess.js';
import { mayStartGame } from '../../../../../__app_modules/learning/piano/browser/PianoKiosk/gameStartGate.js';
import OwnedPiano, { InvitedPiano } from './OwnedPiano.jsx';

/** Where the office's piano launcher remembers who is playing (the same key it writes). */
const PLAYER_KEY = 'dayside.piano.launcher.user';

function readPlayerId() {
  try {
    const raw = window.localStorage?.getItem(PLAYER_KEY);
    if (!raw) return null;
    return raw.startsWith('{') ? JSON.parse(raw)?.id ?? null : raw;
  } catch { return null; }
}

/** The notes held on the keyboard now, read from the station's MIDI feed: this screen has no piano widget open to ask. */
function useHeldNotes() {
  const [held, setHeld] = useState(() => new Map());
  useWebSocketSubscription('midi', (message) => {
    if (message?.topic !== 'midi') return;
    if (message.type === 'session' && message.data?.event === 'session_start') { setHeld(new Map()); return; }
    if (message.type !== 'note') return;
    const { event, note, velocity } = message.data ?? {};
    setHeld((before) => {
      const next = new Map(before);
      if (event === 'note_on' && velocity > 0) next.set(note, { velocity, timestamp: Date.now() });
      else next.delete(note);
      return next;
    });
  }, []);
  return held;
}

/** Who is playing at the office, with their name. Null when nobody has been picked. */
function useOfficePlayer() {
  const [id, setId] = useState(readPlayerId);
  const [roster, setRoster] = useState([]);
  useEffect(() => {
    const timer = setInterval(() => setId(readPlayerId()), 2000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let live = true;
    DaysideAPI('api/v1/piano/users')
      .then((res) => { if (live) setRoster(Array.isArray(res) ? res : res?.users ?? []); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  return useMemo(() => {
    if (!id) return null;
    const known = roster.find((user) => user.id === id);
    return { id, name: known?.name || id, schoolLearner: known?.schoolLearner };
  }, [id, roster]);
}

/** The admin lock (`gameAccess`) the office piano reads; null until it has answered, `undefined` when there is none. */
function useGameAccessConfig() {
  const [state, setState] = useState({ pending: true, gameAccess: undefined });
  useEffect(() => {
    let live = true;
    DaysideAPI('api/v1/piano/display-config')
      .then((res) => { if (live) setState({ pending: false, gameAccess: res?.parsed?.gameAccess }); })
      .catch(() => { if (live) setState({ pending: false, gameAccess: undefined }); });
    return () => { live = false; };
  }, []);
  return state;
}

/**
 * Whether the player who would sit down at the office may start a game: the same gate the office piano runs a game
 * under (`mayStartGame`: a player is needed, then the admin lock, then the school check, where a pass does not count).
 */
function useOfficeGameAccess(player) {
  const school = useSchoolGameAccess(player?.id ?? null, { schoolLearner: player?.schoolLearner });
  const config = useGameAccessConfig();
  // Asked of the invitation shown: an admin may keep some games for a player, so the answer depends on the title.
  return useCallback((invitation) => {
    const verdict = mayStartGame({ playerId: player?.id ?? null, gameAccess: config.gameAccess, school, configPending: config.pending, gameId: invitation?.title });
    return { blocked: verdict.reason, checking: verdict.checking };
  }, [player?.id, config.gameAccess, config.pending, school]);
}

/**
 * The office's place in the house's games. Somebody waiting to play takes the front of the TV, whatever it shows, and is
 * answered with the keyboard. Play opens the piano on the game, in place of whatever the piano was showing.
 */
function OfficeInvitationsHost({ deviceId }) {
  const activeNotes = useHeldNotes();
  const player = useOfficePlayer();
  const gateFor = useOfficeGameAccess(player);
  const { showOverlay, dismissOverlay, fullscreenComponent } = useScreenOverlay();
  const pip = usePip();
  const open = useRef(null);
  open.current = { showOverlay, dismissOverlay, fullscreenComponent, pip, player };

  const onPlay = useCallback(() => {
    const { showOverlay: show, dismissOverlay: dismiss, fullscreenComponent: showing, pip: pipNow, player: seated } = open.current;
    // The seat the game board will sit in (PianoLiveChess's own rule), so a seat closed before its board opens can leave the game.
    const handoff = peekHandoff();
    const seat = handoff?.mode === 'join' ? { gameId: handoff.gameId, by: seated?.id && seated.id !== 'guest' ? seated.id : guestIdFor(deviceId) } : null;
    const close = () => dismiss('fullscreen');
    const launch = () => {
      pipNow.drop?.(OwnedPiano);
      show(InvitedPiano, { onClose: close, onSessionEnd: close, initialGame: 'chess-live', seat }, { mode: 'fullscreen' });
    };
    // Something is already on the screen: it is closed first, and the game opens in its place.
    if (showing) { dismiss('fullscreen'); setTimeout(launch, 150); } else launch();
  }, [deviceId]);

  return <TogetherInvites screenId={deviceId} soloKeyTap={useSoloKeyTap} player={player} activeNotes={activeNotes} onPlay={onPlay} gateFor={gateFor} />;
}

/** The pages of the office: its own screen, and the two screens of the office device. */
const OFFICE_PAGES = new Set(['office', 'office-tv', 'office-monitor']);

/**
 * `deviceId` is this page's device (`websocket.guardrails.device`); `pair` is what `useScreenPair` says of it.
 *
 * Invitations go to the office device (`together.screens`), which is the first page of its two screens. Only the
 * main screen shows them, so one invitation is on one screen and is answered once. Until the station says which
 * screen is main, neither shows them.
 */
export default function OfficeInvitations({ screenId, deviceId = null, pair = null }) {
  if (!OFFICE_PAGES.has(screenId) || !deviceId) return null;
  if (pair?.paired) {
    if (!pair.ready || !pair.lead) return null;
    return <OfficeInvitationsHost deviceId={pair.tv ? deviceId : pair.other} />;
  }
  if (pair && pair.ready === false) return null;
  return <OfficeInvitationsHost deviceId={deviceId} />;
}
