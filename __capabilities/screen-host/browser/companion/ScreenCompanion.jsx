import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getMixStore } from '../../../audio-mix/browser/public.js';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { acquireGamepadCapture } from '../input/adapters/GamepadAdapter.js';
import { createCompanionTracker } from './companionView.js';
import { useOtherScreen } from './useOtherScreen.js';
import { UpNextView } from './UpNextView.jsx';
import './ScreenCompanion.scss';

const LOOK_MS = 1000;
const NO_CONFIG = Object.freeze({});
/** What the terminal reads off the page: `dark` turns the display off, `mirror` starts the copy of the other screen. */
const MARKS = { off: 'dark', mirror: 'mirror' };

/** The views are drawn at this size, in CSS pixels, and fitted to the screen's page, whatever its own size is. */
const STAGE = { width: 1920, height: 1080 };

function Stage({ children }) {
  const ref = useRef(null);
  const [fit, setFit] = useState(null);
  useLayoutEffect(() => {
    const page = ref.current.parentElement;
    const read = () => {
      const { clientWidth: width, clientHeight: height } = page;
      if (!width || !height) return;
      const scale = Math.min(width / STAGE.width, height / STAGE.height);
      setFit(`translate(${(width - STAGE.width * scale) / 2}px, ${(height - STAGE.height * scale) / 2}px) scale(${scale})`);
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(page);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref} className="screen-companion__stage" style={{ ...STAGE, transform: fit ?? undefined }}>{children}</div>;
}

/** No sound while the other screen is in charge. The level itself, which the station keeps, is not touched. */
function useSilence(silent) {
  useEffect(() => {
    if (!silent) return undefined;
    const store = getMixStore();
    const hush = () => { if (store.getFade() !== 0) store.setFade(0); };
    hush();
    const off = store.subscribe(hush);
    return () => { off(); store.setFade(1); };
  }, [silent]);
}

/**
 * Keys and buttons pressed at a screen that is not in charge do nothing. The listener is put on before any effect of
 * the page runs, and stays, so it is ahead of every other one on the window.
 */
function useNoKeys(deaf) {
  const deafRef = useRef(deaf);
  deafRef.current = deaf;
  useLayoutEffect(() => {
    const drop = event => {
      // A command (a transport, a phone's press) arrives as a made-up key event. Commands still count.
      if (!deafRef.current || !event.isTrusted) return;
      event.stopImmediatePropagation();
      event.preventDefault();
    };
    const kinds = ['keydown', 'keypress', 'keyup'];
    kinds.forEach(kind => window.addEventListener(kind, drop, true));
    return () => kinds.forEach(kind => window.removeEventListener(kind, drop, true));
  }, []);
  useEffect(() => (deaf ? acquireGamepadCapture(() => {}) : undefined), [deaf]);
}

/**
 * The page beside the screen in charge, on the monitor of a pair and never on its TV, drawn over this screen's own page. That page stays mounted underneath and
 * keeps answering commands, so an item sent here a moment before this screen is put in charge still plays.
 *
 * @param {object} pair from useScreenPair
 * @param {{ Component, accepts }} [follow] draws the document a progress counts through; `accepts(progress)` says whether it can
 * @param {Record<string, React.ComponentType>} [live] by activity name: shows what is being played, with no document. `options` is the
 *   household's own block for that activity (`companion.piano`)
 * @param {(view: string) => void} [onView] told which view is up
 */
export function ScreenCompanion({ pair, follow = null, live = null, onView = null }) {
  const beside = pair.paired && !pair.lead;
  // Only the monitor has a page beside the other. A TV not in charge yet is off or coming on, and keeps its own page.
  const showsOther = beside && !pair.tv;
  const frame = useOtherScreen(pair.other, showsOther);
  const [shown, setShown] = useState({ view: 'own', activity: null });
  const [track] = useState(createCompanionTracker);
  const latest = useRef(null);
  latest.current = { lead: !showsOther, frame, config: pair.companion ?? NO_CONFIG,
    hasDocument: activity => Boolean(activity.progress?.contentId && follow?.accepts(activity.progress)),
    hasLive: activity => Boolean(live?.[activity.name]) };
  useSilence(beside);
  useNoKeys(beside);

  useEffect(() => {
    const look = () => setShown(was => {
      const next = track({ now: Date.now(), ...latest.current });
      return next.view === was.view && next.activity === was.activity ? was : next;
    });
    look();
    if (!showsOther) return undefined;
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [track, showsOther, frame, pair.companion]);

  // Put in charge, the page is lit and its own at once, without waiting for the next look.
  const view = showsOther ? shown.view : 'own';
  const { activity } = shown;
  useEffect(() => { if (pair.paired) getLogger().child({ component: 'screen-companion' }).info('screen.companion.view', { view }); }, [view, pair.paired]);
  useEffect(() => { onView?.(view); }, [view, onView]);
  const mark = MARKS[view];
  useEffect(() => {
    if (!mark) return undefined;
    document.documentElement.dataset.companion = mark;
    return () => { delete document.documentElement.dataset.companion; };
  }, [mark]);

  // The terminal draws the copy of the other screen over this page; if it stops, this page is what shows.
  if (view === 'own' || view === 'mirror') return null;
  if (view === 'off') return <div className="screen-companion screen-companion--dark" data-testid="screen-companion" data-view={view} />;
  const Live = live?.[activity.name];
  return (
    <div className="screen-companion" data-testid="screen-companion" data-view={view}>
      <Stage>
        {view === 'follow' ? <follow.Component progress={activity.progress} picture={activity.picture} />
          : view === 'live' ? <Live options={pair.companion?.[activity.name] ?? null} />
            : <UpNextView activity={activity} items={frame?.items ?? []} readAt={frame?.readAt ?? 0} />}
      </Stage>
    </div>
  );
}
