import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { getActionBus } from '../input/ActionBus.js';
import { WidgetPlacement } from '../runtime/Placement.jsx';
import TouchChrome from './TouchChrome.jsx';
import BackdropLayer from './BackdropLayer.jsx';
import { useHasMenuNavigationContext, useMenuNavigationContext, useOptionalMenuNavigationContext } from "../navigation/useMenuNavigationContext.js";
import { BROWSE_NAV_TYPES } from '../screenActivity.js';
import { useOwnControls } from '../../../../frontend/src/lib/ui/ownControls.js';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import './ScreenOverlayProvider.css';

const ScreenOverlayContext = createContext(null);

// Lazy module-level logger: getLogger() must not run at import time.
let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'screen-overlay' });
  return _logger;
}

let toastIdCounter = 0;
let backdropIdCounter = 0;
/** How long one picture fades over the one before it (ScreenOverlayProvider.css). */
const BACKDROP_FADE_MS = 600;

// Content types on the MenuNavigation stack that are "just browsing" and must
// never light up the media transport: media:playback {command:'toggle'} is
// translated into a synthetic Enter keydown by ScreenActionHandler, and on a
// menu Enter activates the highlighted item. Showing play/pause while
// browsing would let a mis-tap launch whatever happens to be selected.
// BROWSE_NAV_TYPES (screenActivity.js) is the single source of truth for
// this distinction -- do not redeclare it here.
function isNavStackContent(currentContent) {
  return !!currentContent && !BROWSE_NAV_TYPES.has(currentContent.type);
}

// Elements whose own tap must not ALSO be read as a play/pause gesture on the
// surrounding surface. Covers generic controls, the Player's seek affordances
// (ProgressBar renders `.progress-bar`; ContentScroller renders `.seek-bar`
// inside `.controls`), and its click-to-resume overlay (`.loading-overlay`).
// `data-no-fullscreen` is this codebase's existing opt-out marker for surface
// tap gestures (see the Fitness player) -- honour it here too so a single
// annotation works for both. `data-no-tap-toggle` is the explicit opt-out.
const TAP_EXEMPT_SELECTOR = [
  'button', 'a', 'input', 'select', 'textarea',
  '[role="button"]', '[role="link"]', '[role="slider"]',
  '.progress-bar', '.seek-bar', '.controls', '.loading-overlay',
  '[data-no-fullscreen]', '[data-no-tap-toggle]',
].join(',');

// How long the media rail stays up after the last touch while something plays.
// Standard video-player practice (YouTube, Netflix, the Android media notification
// player all sit at 2-4 s).
export const CHROME_IDLE_MS = 3000;

const MEDIA_EVENTS = ['play', 'playing', 'pause', 'ended', 'emptied'];

// True while any <video>/<audio> inside `rootRef` is playing. Media events do not
// bubble, but every event still runs the capture phase through its ancestors, so
// one capture listener on the shell root hears every element the Player mounts
// without the chrome having to know about the Player. Media we cannot see (a
// cross-origin iframe) reads as "not playing", which keeps the rail up -- the
// same as before this hook existed.
function useMediaPlaying(rootRef, enabled) {
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root) { setPlaying(false); return undefined; }
    const scan = () => {
      const els = root.querySelectorAll('video, audio');
      setPlaying(Array.from(els).some((el) => !el.paused && !el.ended));
    };
    scan();
    MEDIA_EVENTS.forEach((type) => root.addEventListener(type, scan, true));
    return () => MEDIA_EVENTS.forEach((type) => root.removeEventListener(type, scan, true));
  }, [rootRef, enabled]);
  return playing;
}

// Shell layout for touch screens: a content box that doubles as a play/pause
// tap target, with the control rail at the bottom.
//
// The lane is CONTENT-ONLY (`showChrome`): it appears once something sits over
// the screen's own layout -- a fullscreen overlay (a cast) or anything on the
// nav stack (menu, player) -- and is absent while the screen shows nothing but
// its bare layout. There is no "back" to offer there, and the Portal's layout
// is the School app, which carries its own header, back-navigation and
// transport. A screen whose layout has no way back of its own must not rely on
// this lane.
//
// In 'media' mode the rail OVERLAYS the content (a gradient scrim over the
// bottom of the picture) instead of reserving a lane under it, so video keeps
// the full panel. It fades out CHROME_IDLE_MS after the last touch while media
// plays, and is always up while paused. A tap on the surface while the rail is
// hidden only brings it back: it does not also toggle playback, so the first
// touch on a playing video never pauses it by surprise. In 'back' mode
// (browsing) the rail stays in flow and never hides -- it is the way out.
//
// The surface gesture is armed ONLY in 'media' mode. In 'back' mode the user is
// browsing, and media:playback {command:'toggle'} is translated by
// ScreenActionHandler into a synthetic Enter keydown -- which on a menu
// activates the highlighted item. An always-armed surface would turn any stray
// tap on menu whitespace into "launch whatever is selected".
//
// Content with controls and a way out of its own (`holdOwnControls`, a document
// reader) gets neither: no rail over it, and its taps are its own.
function TouchShellLayout({ mode, showChrome: covered, children }) {
  const ownControls = useOwnControls();
  const isMedia = mode === 'media' && !ownControls;
  const showChrome = covered && !ownControls;
  const overlayRail = isMedia && showChrome;
  const shellRef = useRef(null);
  const playing = useMediaPlaying(shellRef, overlayRail);

  const [idle, setIdle] = useState(false);
  const [wakeTick, setWakeTick] = useState(0);
  const hidden = overlayRail && playing && idle;
  // Read only from event handlers, so syncing after render is soon enough.
  const hiddenRef = useRef(hidden);
  useEffect(() => { hiddenRef.current = hidden; }, [hidden]);
  const swallowTapRef = useRef(false);

  // Any touch wakes the rail and restarts the idle countdown.
  const wake = useCallback(() => {
    setIdle(false);
    setWakeTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!overlayRail || !playing) { setIdle(false); return undefined; }
    const t = setTimeout(() => setIdle(true), CHROME_IDLE_MS);
    return () => clearTimeout(t);
  }, [overlayRail, playing, wakeTick]);

  const handlePointerDown = useCallback(() => {
    // Record the state the finger SAW before waking the rail, so the click
    // that follows knows this tap was "show me the controls".
    swallowTapRef.current = hiddenRef.current;
    wake();
  }, [wake]);

  const handleSurfaceTap = useCallback((event) => {
    const swallow = swallowTapRef.current || hiddenRef.current;
    swallowTapRef.current = false;
    if (swallow) { wake(); return; }
    // Let real controls own their own taps -- otherwise seeking would also
    // toggle playback, and the chrome's own buttons would fire twice.
    if (event.target?.closest?.(TAP_EXEMPT_SELECTOR)) return;
    logger().debug('touch-surface.toggle', {});
    getActionBus().emit('media:playback', { command: 'toggle' });
  }, [wake]);

  return (
    <div
      ref={shellRef}
      className={`screen-overlay--touch-shell${overlayRail ? ' screen-overlay--touch-shell-overlay' : ''}`}
      onPointerDownCapture={overlayRail ? handlePointerDown : undefined}
    >
      <div
        className={`screen-overlay--touch-content${isMedia ? ' screen-overlay--touch-content-tappable' : ''}`}
        onClick={isMedia ? handleSurfaceTap : undefined}
      >
        {children}
      </div>
      {showChrome && <TouchChrome mode={mode} overlay={overlayRail} hidden={hidden} />}
    </div>
  );
}

// Reads currentContent from the nav stack and renders the shell with the
// derived mode. Only ever mounted when useHasMenuNavigationContext() is
// true (see TouchShell below), so calling the throwing accessor here is
// safe -- and it is called unconditionally within this component, satisfying
// the rules of hooks.
function NavAwareTouchShell({ overlayChrome, hasOverlay, children }) {
  const { currentContent } = useMenuNavigationContext();
  const mode = (overlayChrome === 'media' || isNavStackContent(currentContent)) ? 'media' : 'back';
  return (
    <TouchShellLayout mode={mode} showChrome={hasOverlay || !!currentContent}>
      {children}
    </TouchShellLayout>
  );
}

// Screen-level touch shell. Mode considers BOTH content paths: a showOverlay()
// fullscreen record (its `chrome` option) and MenuStack's nav-stack push
// (MenuStack.jsx:126 pushes the Player directly, with no fullscreen record at
// all -- the case this component exists to cover). Mode is derived ONCE here
// and drives both the chrome lane and whether the surface gesture is armed, so
// the two can never disagree.
// useHasMenuNavigationContext() is always called (never throws), and only
// gates which child renders -- it does not gate a hook call itself.
function TouchShell({ overlayChrome, hasOverlay, children }) {
  const hasNavContext = useHasMenuNavigationContext();
  if (hasNavContext) {
    return (
      <NavAwareTouchShell overlayChrome={overlayChrome} hasOverlay={hasOverlay}>
        {children}
      </NavAwareTouchShell>
    );
  }
  return (
    <TouchShellLayout mode={overlayChrome === 'media' ? 'media' : 'back'} showChrome={hasOverlay}>
      {children}
    </TouchShellLayout>
  );
}

function ToastWrapper({ Component, props, timeout, onDismiss }) {
  const timerRef = useRef(null);

  useEffect(() => {
    if (timeout > 0) {
      timerRef.current = setTimeout(() => {
        onDismiss();
      }, timeout);
    }
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, [timeout, onDismiss]);

  return (
    <div className="screen-overlay--toast">
      <Component {...props} dismiss={onDismiss} />
    </div>
  );
}

export function ScreenOverlayProvider({ children, inputType = null, widgetHost }) {
  const navigation = useOptionalMenuNavigationContext();
  const appOwner = navigation?.appOwner;
  const current = useRef(null);
  const replacing = useRef(false);
  const [fullscreen, setFullscreen] = useState(null);
  const [pip, setPip] = useState(null);
  const [toasts, setToasts] = useState([]);
  // Oldest first. More than one only while a new picture loads and fades in over the last.
  const [backdrops, setBackdrops] = useState([]);
  const escapeInterceptorRef = useRef(null);

  const registerEscapeInterceptor = useCallback((fn) => {
    escapeInterceptorRef.current = fn;
  }, []);

  const unregisterEscapeInterceptor = useCallback(() => {
    escapeInterceptorRef.current = null;
  }, []);

  // Guard at the slot itself. Subscriptions, PIP and action handlers all
  // write here. Only the exiting instance can commit its own dismissal.
  const commit = useCallback(next => {
    current.current = next;
    setFullscreen(next);
  }, []);
  const finish = useCallback(entry => {
    if (current.current === entry) commit(null);
  }, [commit]);

  // `ownsNavStack` (fullscreen only): this overlay RENDERS the shared
  // MenuNavigation stack — it is a MenuStack. The nav stack is screen-wide
  // state with exactly one legitimate renderer at a time, and the screen's own
  // menu widget renders it too; both reading the same stack meant a menu
  // selection mounted the Player TWICE (two unmuted videos in sync, two
  // transcode sessions). Declaring ownership here is what lets the widget yield
  // — see MenuWidget. Overlays that do NOT render the nav stack leave it
  // unclaimed; exclusive media may still suspend it under the separate rule
  // below, while passive scenes and apps leave it visible underneath.
  // `suspendsNavStack` is the adjacent but different rule: an exclusive media
  // overlay does not render the stack, yet the stack must yield so a Player it
  // already contains cannot keep playing underneath the overlay.
  const showOverlay = useCallback((Component, props = {}, options = {}) => {
    const {
      mode = 'fullscreen', position = 'top-right', priority, timeout = 3000,
      chrome = 'back', ownsNavStack = false, suspendsNavStack = false, call = false,
    } = options;

    if (mode === 'fullscreen') {
      const previous = current.current;
      if (previous && priority !== 'high') return;
      const next = { Component, props, priority, chrome, ownsNavStack, suspendsNavStack, call, widget:options.widget, menuId: options.menuId };
      const owner = previous?.props?.appHost ?? previous?.placement ??
        appOwner?.current;
      if (replacing.current) return Promise.resolve('busy');
      if (!owner) return commit(next);
      replacing.current = true;
      return owner.leave().then(outcome => {
        if (outcome !== 'closed') return outcome;
        if (current.current && current.current !== previous) return 'stale';
        commit(next);
        return 'ready';
      }).finally(() => { replacing.current = false; });
    } else if (mode === 'pip') {
      setPip({ Component, props, position });
    } else if (mode === 'toast') {
      const id = ++toastIdCounter;
      setToasts((prev) => [...prev, { id, Component, props, timeout }]);
    }
  }, [appOwner, commit]);

  const dismissOverlay = useCallback((mode = 'fullscreen') => {
    if (mode === 'fullscreen') {
      const entry = current.current;
      if (!entry) return;
      const owner = entry.props.appHost ?? entry.placement;
      if (owner) return owner.close();
      if (entry.ownsNavStack && appOwner?.current) {
        return appOwner.current.leave().then(outcome => {
          if (outcome === 'closed') finish(entry);
          return outcome;
        });
      }
      finish(entry);
    } else if (mode === 'pip') {
      setPip(null);
    } else if (mode === 'toast') {
      setToasts([]);
    }
  }, [appOwner, finish]);

  /**
   * What this screen shows whenever nothing is open on it, in place of its own
   * home layout. A new one takes over only once it is drawn, so the change is a
   * fade from picture to picture. `onReady` runs at that moment.
   */
  const showBackdrop = useCallback((Component, props = {}, { onReady = null } = {}) => {
    const entry = { id: ++backdropIdCounter, Component, props, onReady, ready: false };
    setBackdrops((current) => [...current, entry]);
  }, []);
  const clearBackdrop = useCallback(() => setBackdrops((current) => (current.length ? [] : current)), []);
  const backdropsRef = useRef(backdrops);
  backdropsRef.current = backdrops;
  const backdropReady = useCallback((id) => {
    const entry = backdropsRef.current.find((item) => item.id === id);
    if (!entry) return;
    setBackdrops((current) => current.map((item) => (item.id === id ? { ...item, ready: true } : item)));
    entry.onReady?.();
  }, []);
  // The pictures under one that has faded in are done.
  const newestReady = backdrops.reduce((id, entry) => (entry.ready ? entry.id : id), null);
  useEffect(() => {
    if (newestReady === null) return undefined;
    const timer = setTimeout(() => {
      setBackdrops((current) => (current[0]?.id < newestReady ? current.filter((entry) => entry.id >= newestReady) : current));
    }, BACKDROP_FADE_MS);
    return () => clearTimeout(timer);
  }, [newestReady]);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // hasOverlay intentionally reflects ONLY fullscreen state — pip is non-blocking
  // and must not release the menu-suppression gate or report as a blocking overlay.
  const hasOverlay = fullscreen !== null;

  // True only while the mounted fullscreen overlay is the nav stack's renderer.
  // Read by the screen's menu widget, which yields the stack for the duration.
  const overlayOwnsNavStack = fullscreen?.ownsNavStack === true;
  // A live call is up. A widget underneath that clears the screen for its own card leaves this one alone.
  const callShowing = fullscreen?.call === true;
  // Content on the navigation stack is drawn in the screen's own layout, so a
  // backdrop steps aside for it and is there again once the stack is empty.
  const navContent = navigation?.currentContent ?? null;
  const hasBackdrop = backdrops.length > 0;
  const backdropShowing = hasBackdrop && !fullscreen && !navContent;
  const onShowId = backdropShowing ? newestReady ?? backdrops[0].id : null;
  // A menu under a picture must not take the remote's keys either: it yields as it does to a player.
  const overlaySuspendsNavStack = overlayOwnsNavStack || fullscreen?.suspendsNavStack === true || backdropShowing;

  // Emit on the ActionBus when a fullscreen overlay first mounts.
  // Used by useInitialActionGate to release the menu-flash suppression
  // gate as soon as the player (or any other overlay) takes over the screen.
  useEffect(() => {
    if (!fullscreen) return;
    getActionBus().emit('screen:overlay-mounted', { mode: 'fullscreen' });
  }, [fullscreen]);
  useEffect(() => {
    if (hasBackdrop) getActionBus().emit('screen:overlay-mounted', { mode: 'backdrop' });
  }, [hasBackdrop]);

  const content = (
    <>
      {children}
      {backdrops.map((entry, index) => (
        <BackdropLayer key={entry.id} entry={entry} first={index === 0} onShow={entry.id === onShowId}
          hidden={Boolean(navContent)} onReady={backdropReady} />
      ))}
      {fullscreen && (
        <div className="screen-overlay--fullscreen">
          {fullscreen.widget ? (
            <WidgetPlacement {...fullscreen.widget} host={widgetHost} owner={fullscreen}
              dismiss={() => finish(fullscreen)}>
              <fullscreen.Component {...fullscreen.props} dismiss={() => {
                if (current.current === fullscreen) dismissOverlay();
              }} />
            </WidgetPlacement>
          ) : (
            <fullscreen.Component {...fullscreen.props}
              {...(fullscreen.props.appHost && {clear: () => finish(fullscreen)})}
              dismiss={() => { if (current.current === fullscreen) dismissOverlay(); }} />
          )}
        </div>
      )}
      {pip && (
        <div
          className={`screen-overlay--pip screen-overlay--pip-${pip.position || 'top-right'}`}
        >
          <pip.Component {...pip.props} dismiss={() => dismissOverlay('pip')} />
        </div>
      )}
    </>
  );

  return (
    <ScreenOverlayContext.Provider value={{ showOverlay, dismissOverlay, hasOverlay, callShowing, showBackdrop, clearBackdrop, hasBackdrop, backdrop: backdrops[backdrops.length - 1] ?? null, fullscreenComponent: fullscreen?.Component ?? null, fullscreenIdentity: fullscreen, overlayOwnsNavStack, overlaySuspendsNavStack, registerEscapeInterceptor, unregisterEscapeInterceptor, escapeInterceptorRef }}>
      {inputType === 'touch' ? (
        // Touch screens get the shell wrapping EVERYTHING, not just a fullscreen
        // overlay: MenuStack pushes the Player straight onto the nav stack (no
        // showOverlay call at all), so the lane has to sit above the whole screen
        // to guarantee a touch user always has a way back OUT OF CONTENT. It is
        // not drawn while the screen shows its own layout — see TouchShellLayout.
        <TouchShell overlayChrome={fullscreen?.chrome} hasOverlay={hasOverlay || hasBackdrop}>
          {content}
        </TouchShell>
      ) : (
        content
      )}
      {toasts.length > 0 && (
        <div className="screen-overlay--toast-stack">
          {toasts.map((toast) => (
            <ToastWrapper
              key={toast.id}
              Component={toast.Component}
              props={toast.props}
              timeout={toast.timeout}
              onDismiss={() => dismissToast(toast.id)}
            />
          ))}
        </div>
      )}
    </ScreenOverlayContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- useScreenOverlay is co-located with its Context/Provider (standard pattern); 22 consumers, splitting out of scope for a lint pass
export function useScreenOverlay() {
  const ctx = useContext(ScreenOverlayContext);
  if (!ctx) {
    return { showOverlay: () => {}, dismissOverlay: () => {}, hasOverlay: false, callShowing: false, showBackdrop: () => {}, clearBackdrop: () => {}, hasBackdrop: false, backdrop: null, overlayOwnsNavStack: false, overlaySuspendsNavStack: false };
  }
  return ctx;
}
