import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePianoOwnership } from '../../../../../__capabilities/screen-host/browser/piano.mjs';
import getLogger from '../../../lib/logging/Logger.js';
import { useScreenOverlay } from '../../../../../__capabilities/screen-host/browser/overlays.mjs';
import { usePip } from '../../../../../__capabilities/screen-host/browser/pip.mjs';
import { PianoVisualizer, createPairedPractice, readPractice, PairedPracticeContext, takeGame } from '../../../../../__app_modules/learning/piano/browser/widget.mjs';
import { clearHandoff, unclaimedHandoff } from '../../../../../__app_modules/games/together/browser/together.mjs';
import { createLiveChessApi } from '../../../../../__app_modules/games/chess/browser/live.mjs';
import { useWebSocketSubscription } from '../../../hooks/useWebSocket.js';
import { DataSlot } from '../../../lib/ui/DataSlot.jsx';
import { dataOutcome } from '../../../lib/ui/dataOutcome.js';
import { Skeleton } from '../../../lib/ui/Skeleton.jsx';

function PianoShape() {
  return <div className="piano-visualizer" aria-hidden="true">
    <div className="piano-header"><Skeleton width="90%" height="80%" /></div>
    <div className="waterfall-container"><Skeleton height="100%" /></div>
    <div className="keyboard-container"><Skeleton width="100%" height="100%" /></div>
  </div>;
}

const Resume = createContext(null);

// A subscription-only screen has no widget until the next MIDI session.
// Resolve the checkpoint once per grant above every possible launch site.
export function PianoResumeProvider({ children }) {
  const owner = usePianoOwnership();
  const { grant, isCurrent } = owner;
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!grant) return undefined;
    let attempt = 0;
    const logger = getLogger().child({ component: 'paired-piano' });
    let live = true;
    let timer;
    let pending = false;
    const retry = error => {
      if (!live || !isCurrent()) return;
      const refused = error.status === 401 || error.status === 403;
      logger.warn('piano.resume.failed', { status: error.status });
      setLoaded({ grant, error, refused, retry: refused ? null : load });
      // Subscription-only stations also need unattended recovery.
      if (!refused) timer = setTimeout(load, Math.min(1000 * 2 ** attempt++, 30000));
    };
    async function load() {
      if (pending || !live || !isCurrent()) return;
      pending = true;
      clearTimeout(timer);
      setLoaded(null);
      try {
        const snapshot = await readPractice(owner);
        if (!live || !isCurrent()) return;
        const practice = createPairedPractice({ grant, isCurrent: () => live && isCurrent(), snapshot, invalidate: retry });
        attempt = 0;
        logger.info('piano.resume.loaded', { active: Boolean(snapshot.checkpoint), confirm: !!practice.confirm });
        setLoaded({ grant, practice });
      } catch (error) { retry(error); } finally { pending = false; }
    }
    load();
    return () => { live = false; clearTimeout(timer); };
  }, [owner, grant, isCurrent]);
  return <Resume.Provider value={loaded?.grant === grant ? loaded : null}>{children}</Resume.Provider>;
}

export function PianoResumeOverlay() {
  const { grant, isCurrent } = usePianoOwnership();
  const practice = useContext(Resume)?.practice;
  const { showOverlay, dismissOverlay, fullscreenComponent } = useScreenOverlay();
  const pip = usePip();
  const checked = useRef(null);
  useEffect(() => {
    if (!practice || checked.current === practice || !isCurrent()) return;
    // An unrelated command can outlive the lookup. Try again when it leaves.
    if (fullscreenComponent && fullscreenComponent !== OwnedPiano) return;
    checked.current = practice;
    const game = practice.checkpoint ? 'sheet-music' : takeGame();
    if (!game || fullscreenComponent || (widgets.get(grant)?.size && !pip.hasPip)) return;
    pip.drop?.(OwnedPiano);
    const close = () => { if (isCurrent()) dismissOverlay('fullscreen'); };
    showOverlay(OwnedPiano, { onClose: close, onSessionEnd: close, initialGame: game }, { mode: 'fullscreen' });
    if (!practice.checkpoint) getLogger().child({ component: 'paired-piano' }).info('piano.game.reopened', { game });
  }, [grant, isCurrent, practice, pip, showOverlay, dismissOverlay, fullscreenComponent]);
  return null;
}

// A subscription, a command and a configured panel can name this widget in
// the same page. Keep the first mounted one in charge until it leaves.
const widgets = new WeakMap();
function GrantedPiano({ grant, isCurrent, props, invited = false }) {
  const { practice, error, refused, retry } = useContext(Resume) ?? {};
  const [selected, select] = useState(false);
  useLayoutEffect(() => {
    const queue = widgets.get(grant) ?? new Set();
    widgets.set(grant, queue);
    if (invited) {
      // An answered invitation is the game the person asked for: it goes first, and a piano queued before it stands down.
      const others = [...queue];
      queue.clear();
      queue.add(select);
      others.forEach(other => { queue.add(other); other(false); });
      select(true);
    } else {
      queue.add(select);
      select(queue.values().next().value === select);
    }
    return () => {
      queue.delete(select);
      if (isCurrent()) queue.values().next().value?.(true);
    };
  }, [grant, isCurrent, invited]);
  if (!selected || !isCurrent()) return null;
  const ready = practice?.current() ? practice : null;
  const outcome = dataOutcome({ data: ready, error, isEmpty: value => !value.checkpoint });
  const piano = ready && <PairedPracticeContext.Provider value={ready}>
    <PianoVisualizer {...props} initialGame={ready.checkpoint ? 'sheet-music' : props.initialGame} />
  </PairedPracticeContext.Provider>;
  return <DataSlot componentId="OwnedPiano" regionId="checkpoint" name="piano practice"
    style={{ width: '100%', height: '100%' }} outcome={outcome} placeholder={PianoShape}
    refused={refused ? 'Piano access unavailable.' : null} onRetry={retry} empty={piano}>
    {piano}
  </DataSlot>;
}

// This is a presentation inside the host station. Keep both grant paths
// under its existing input and audio providers, including fullscreen and PiP.
export default function OwnedPiano({ invited = false, ...props }) {
  const { grant, isCurrent } = usePianoOwnership();
  if (invited) return <InvitedSeat grant={grant} isCurrent={isCurrent} props={props} />;
  if (!isCurrent()) return null;
  return grant
    ? <GrantedPiano key={grant.generation} grant={grant} isCurrent={isCurrent} props={props} />
    : <PianoVisualizer {...props} />;
}

/** How long the page waits for the piano before it says the keyboard is not ready. */
export const KEYBOARD_WAIT_MS = 30_000;
const BACK_KEY = 91;

function KeyboardWaiting({ onClose }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), KEYBOARD_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  // The piano is not this page's yet, so its own input is deaf: the keyboard is heard here, and only for Back.
  useWebSocketSubscription('midi', message => {
    if (!late || message?.topic !== 'midi' || message.type !== 'note') return;
    const { event, note, velocity } = message.data ?? {};
    if (event === 'note_on' && velocity > 0 && note === BACK_KEY) onClose?.();
  }, [late, onClose]);
  return <div className="keyboard-waiting" role="status" style={{ display: 'grid', placeItems: 'center', width: '100%', height: '100%', textAlign: 'center' }}>
    <p>{late ? 'The keyboard is not ready yet. Press G6 to go back.' : 'Getting the keyboard ready'}</p>
  </div>;
}

/**
 * The board of an answered invitation, opened through the piano like any other: one piano per page, the grant's
 * loss closes it. While the page does not hold the grant yet (an earlier page instance may keep the lease for up to
 * 24 s) it waits, and the board takes the keyboard as soon as the grant arrives. Waiting never ends the game.
 */
function InvitedSeat({ grant, isCurrent, props: { seat, ...props } }) {
  const had = useRef(false);
  const current = isCurrent();
  if (current) had.current = true;
  const lost = !current && had.current;
  const { onClose } = props;
  // Closing a seat whose board never opened leaves the accepted game, as the board's own unmount would have. Once the
  // board took the handoff, that unmount is what leaves.
  const close = useCallback(() => {
    if (seat && unclaimedHandoff()?.gameId === seat.gameId) {
      clearHandoff();
      createLiveChessApi().leave(seat.gameId, { by: seat.by });
    }
    onClose?.();
  }, [seat, onClose]);
  useEffect(() => { if (lost) close(); }, [lost, close]);
  if (lost) return null;
  if (!current) return <KeyboardWaiting onClose={close} />;
  return grant
    ? <GrantedPiano key={grant.generation} grant={grant} isCurrent={isCurrent} props={props} invited />
    : <PianoVisualizer {...props} />;
}

export function InvitedPiano(props) {
  return <OwnedPiano {...props} invited />;
}
