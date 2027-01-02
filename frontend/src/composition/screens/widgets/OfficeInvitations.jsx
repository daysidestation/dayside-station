import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TogetherInvites } from '../../../../../__app_modules/games/together/browser/together.mjs';
import { useWebSocketSubscription } from '../../../hooks/useWebSocket.js';
import { useScreenOverlay } from '../../../../../__capabilities/screen-host/browser/overlays.mjs';
import { usePip } from '../../../../../__capabilities/screen-host/browser/pip.mjs';
import { usePianoOwnership } from '../../../../../__capabilities/screen-host/browser/piano.mjs';
import { DaysideAPI } from '../../../lib/api.mjs';
import { useSoloKeyTap } from '../../../../../__app_modules/learning/piano/browser/game-platform/input/useSoloKeyTap.js';
import OwnedPiano from './OwnedPiano.jsx';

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
  return useMemo(() => (id ? { id, name: roster.find((user) => user.id === id)?.name || id } : null), [id, roster]);
}

/**
 * The office's place in the house's games. Somebody waiting to play takes the front of the TV, whatever it shows, and is
 * answered with the keyboard. Play opens the piano on the game, in place of whatever the piano was showing.
 */
function OfficeInvitationsHost({ deviceId }) {
  const activeNotes = useHeldNotes();
  const player = useOfficePlayer();
  const { showOverlay, dismissOverlay, fullscreenComponent } = useScreenOverlay();
  const pip = usePip();
  const { isCurrent } = usePianoOwnership();
  const open = useRef(null);
  open.current = { showOverlay, dismissOverlay, fullscreenComponent, pip, isCurrent };

  const onPlay = useCallback(() => {
    const { showOverlay: show, dismissOverlay: dismiss, fullscreenComponent: showing, pip: pipNow, isCurrent: current } = open.current;
    const close = () => { if (current()) dismiss('fullscreen'); };
    const launch = () => {
      pipNow.drop?.(OwnedPiano);
      show(OwnedPiano, { onClose: close, onSessionEnd: close, initialGame: 'chess-live' }, { mode: 'fullscreen' });
    };
    // Something is already on the screen: it is closed first, and the game opens in its place.
    if (showing) { dismiss('fullscreen'); setTimeout(launch, 150); } else launch();
  }, []);

  return <TogetherInvites screenId={deviceId} soloKeyTap={useSoloKeyTap} player={player} activeNotes={activeNotes} onPlay={onPlay} />;
}

/** `deviceId` is this screen's id in `together.screens` (the device the page is paired with). */
export default function OfficeInvitations({ screenId, deviceId = null }) {
  return screenId === 'office' && deviceId ? <OfficeInvitationsHost deviceId={deviceId} /> : null;
}
