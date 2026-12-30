import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePianoOwnership } from '../../../../../__capabilities/screen-host/browser/piano.mjs';
import getLogger from '../../../lib/logging/Logger.js';
import { useScreenOverlay } from '../../../../../__capabilities/screen-host/browser/overlays.mjs';
import { usePip } from '../../../../../__capabilities/screen-host/browser/pip.mjs';
import { PianoVisualizer, createPairedPractice, readPractice, PairedPracticeContext, takeGame } from '../../../../../__app_modules/learning/piano/browser/widget.mjs';

const Resume = createContext(null);

// A subscription-only screen has no widget until the next MIDI session.
// Resolve the checkpoint once per grant above every possible launch site.
export function PianoResumeProvider({ children }) {
  const owner = usePianoOwnership();
  const { grant, isCurrent } = owner;
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!grant) return undefined;
    const { generation, sessionId } = grant;
    const logger = getLogger().child({ component: 'paired-piano' });
    let live = true;
    let timer;
    const retry = error => {
      if (!live || !isCurrent()) return;
      logger.warn('piano.resume.failed', { generation, sessionId, status: error.status });
      setLoaded(null);
      timer = setTimeout(load, 1000);
    };
    async function load() {
      if (!live || !isCurrent()) return;
      try {
        const snapshot = await readPractice(owner);
        if (!live || !isCurrent()) return;
        const practice = createPairedPractice({ grant, isCurrent: () => live && isCurrent(), snapshot, invalidate: retry });
        logger.info('piano.resume.loaded', { generation, sessionId, active: Boolean(snapshot.checkpoint), confirm: !!practice.confirm });
        setLoaded({ grant, practice });
      } catch (error) { retry(error); }
    }
    load();
    return () => { live = false; clearTimeout(timer); };
  }, [owner, grant, isCurrent]);
  return <Resume.Provider value={loaded?.grant === grant ? loaded?.practice : null}>{children}</Resume.Provider>;
}

export function PianoResumeOverlay() {
  const { grant, isCurrent } = usePianoOwnership();
  const practice = useContext(Resume);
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
function GrantedPiano({ grant, isCurrent, props }) {
  const practice = useContext(Resume);
  const [selected, select] = useState(false);
  useLayoutEffect(() => {
    const queue = widgets.get(grant) ?? new Set();
    widgets.set(grant, queue);
    queue.add(select);
    select(queue.size === 1);
    return () => {
      queue.delete(select);
      if (isCurrent()) queue.values().next().value?.(true);
    };
  }, [grant, isCurrent]);
  if (!selected || !isCurrent() || !practice?.current()) return null;
  return <PairedPracticeContext.Provider value={practice}>
    <PianoVisualizer {...props} initialGame={practice.checkpoint ? 'sheet-music' : props.initialGame} />
  </PairedPracticeContext.Provider>;
}

// This is a presentation inside the host station. Keep both grant paths
// under its existing input and audio providers, including fullscreen and PiP.
export default function OwnedPiano(props) {
  const { grant, isCurrent } = usePianoOwnership();
  if (!isCurrent()) return null;
  return grant
    ? <GrantedPiano key={grant.generation} grant={grant} isCurrent={isCurrent} props={props} />
    : <PianoVisualizer {...props} />;
}
