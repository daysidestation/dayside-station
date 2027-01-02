import { useWidgetHost } from '../../modules/Features/FeatureOff.jsx';
import { RoomContext, useRoomApp } from './RoomContext.js';
import {menuSourceHost,screenOwnership} from './menuSourceHosts.js';
import {focusUidFromSearch} from '../../../../__capabilities/screen-host/browser/return-navigation.mjs';
import {useActivityStop, useActivityScope} from '../../../../__app_modules/household/supervision/browser/index.js';
import React, { useState, useEffect, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import useDocumentTitle from '../../hooks/useDocumentTitle.js';
import { DaysideAPI } from '../../lib/api.mjs';
import { PanelRenderer } from "../../../../__capabilities/screen-host/browser/public.mjs";
import { ScreenDataProvider } from "../../../../__capabilities/screen-host/browser/data.mjs";
import { ScreenProvider } from "../../../../__capabilities/screen-host/browser/providers.mjs";
import { ScreenOverlayProvider, useScreenOverlay } from "../../../../__capabilities/screen-host/browser/overlays.mjs";
import { PipManager } from "../../../../__capabilities/screen-host/browser/pip.mjs";
import { usePip } from "../../../../__capabilities/screen-host/browser/pip.mjs";
import { StationApp, useStationOwner } from "../../../../__capabilities/screen-host/browser/station.mjs";
import { PortalInputBridge } from "../../../../__capabilities/screen-host/browser/lifecycle.mjs";
import { registerBuiltinWidgets } from './widgets/builtins.js';
import { getActionBus } from "../../../../__capabilities/screen-host/browser/input.mjs";
import { ScreenActionHandler } from './actions/ScreenActionHandler.jsx';
import { ScreenMoveProgress } from './move/ScreenMoveProgress.jsx';
import { getWidgetRegistry } from "../../../../__capabilities/screen-host/browser/public.mjs";
import { useScreenSubscriptions } from "../../../../__capabilities/screen-host/browser/subscriptions.mjs";
import { PianoOwnership, usePianoOwnership } from '../../../../__capabilities/screen-host/browser/piano.mjs';
import OwnedPiano, { PianoResumeProvider, PianoResumeOverlay } from './widgets/OwnedPiano.jsx';
import OfficeInvitations from './widgets/OfficeInvitations.jsx';
import { ScreenCompanion, useScreenPair, usePianoGrant } from "../../../../__capabilities/screen-host/browser/companion.mjs";
import { scoreFollow } from './companion/ScoreFollowView.jsx';
import { LIVE_VIEWS } from './companion/PlayedNotesView.jsx';
import { ScreenCommandReceiver } from './ScreenCommandReceiver.jsx';
import { ScreenScreensaver } from './ScreenScreensaver.jsx';
import { ScreenExit } from './ScreenExit.jsx';
import { ScreenRefresh } from "../../../../__capabilities/screen-host/browser/refresh.mjs";
import { useScreenScene } from "../../../../__capabilities/screen-host/browser/providers.mjs";
import { isContentActive } from "../../../../__capabilities/screen-host/browser/lifecycle.mjs";
import { ScreenPresencePublisher } from "../../../../__capabilities/screen-host/browser/publishers.mjs";
import { SessionSourceProvider } from "../../../../__capabilities/playback/browser/sessions.mjs";
import { createRegistrySessionSource } from "../../../../__capabilities/playback/browser/sessions.mjs";
import { createScreenSessionControls } from "../../../../__capabilities/screen-host/browser/session.mjs";
import { createScreenPlayerFeatures } from "../../../../__capabilities/screen-host/browser/session.mjs";
import { ScreenSessionControlsHost } from './session/ScreenSessionControlsHost.jsx';
import { getPlayerSessionRegistry } from "../../../../__capabilities/playback/browser/sessions.mjs";
import { ScreenSceneProvider } from "../../../../__capabilities/screen-host/browser/providers.mjs";
import { ScreenAmbientProvider } from "../../../../__capabilities/screen-host/browser/ambient.mjs";
import { SurroundSettingContext } from "../../../../__capabilities/playback/browser/surround-surround-setting-context.mjs";
import { PlaybackSurfaceProvider, inputFromScreenType, keyLabelsFromKeymap, levelingFromScreenConfig } from "../../../../__capabilities/playback/browser/public.mjs";
import { MenuNavigationProvider } from "../../../../__capabilities/screen-host/browser/menu-context.mjs";
import { useMenuNavigationContext } from "../../../../__capabilities/screen-host/browser/menu-navigation.mjs";
import { parseAutoplayParams, autoplayToAction, AUTOPLAY_ACTIONS } from '../../lib/parseAutoplayParams.js';
import { getApp } from '../../lib/appRegistry.js';
import { bindBackButton, enableGlobalKeyCapture } from '../../lib/kioskBridge.js';
import getLogger from '../../lib/logging/Logger.js';
import { reloadPage } from '../../lib/reloadGuard.js';
import { useInitialActionGate } from "../../../../__capabilities/screen-host/browser/lifecycle.mjs";
import { useFleetDeviceIdentity } from "../../../../__capabilities/screen-host/browser/lifecycle.mjs";
import { resolveScreenDevice, screenName, startScreenAnnounce, routeScreenId, screenFrame, lockPageScroll, lockTouchZoom, ScreenPreviewFrame } from "../../../../__capabilities/screen-host/browser/lifecycle.mjs";
import { isScreenPreview, inPreviewFrame, previewConfig } from "../../../../__capabilities/screen-host/browser/preview.mjs";
import { getDeviceId } from '../../lib/deviceIdentity.js';
import { ActionLoadingShell } from "../../../../__capabilities/screen-host/browser/lifecycle.mjs";
import { BootSurface } from '../../lib/ui/BootSurface.jsx';
import { ErrorState } from '../../lib/ui/states.jsx';
import { useScreenConfig } from './useScreenConfig.js';
import { layoutOwnsRouting } from "../../../../__capabilities/screen-host/browser/lifecycle.mjs";
import { resolveScreenAppPath, screenPathPersistence, appRouteReturnPath } from './screenAppPath.js';
import { listenForRescue, RESCUE_PRESSES, RESCUE_WINDOW_MS } from "../../../../__capabilities/screen-host/browser/input.mjs";

// Register built-ins on module load
registerBuiltinWidgets();
// Bind FKB back button → Escape on module load
bindBackButton();
// Log all remote button presses for Shield TV audit
enableGlobalKeyCapture();

/** Of the views beside another screen, those with nothing on them for anybody. */
const EMPTY_COMPANION = new Set(['own', 'off', 'mirror']);

/** What only the screen itself can say about being in use: something open on it, or a page followed beside the other screen. */
function IdleRefresh({ enabled, deviceId, companionView }) {
  const { currentContent } = useMenuNavigationContext();
  const { hasOverlay, hasBackdrop } = useScreenOverlay();
  const { artSceneActive } = useScreenScene();
  // Art over the screen is how it rests.
  const open = isContentActive(currentContent, (hasOverlay || hasBackdrop) && !artSceneActive);
  const busy = open ? 'open' : EMPTY_COMPANION.has(companionView) ? null : 'companion';
  return <ScreenRefresh enabled={enabled} deviceId={deviceId} busy={busy} />;
}

/**
 * ScreenAutoplay - Parses URL path suffix and query params into navigation actions.
 *
 * Supports two input forms:
 *   Path:  /screens/<screen>/<route> → navigates to menu:<route> submenu
 *   Query: ?queue=<source>:<id>      → queues content for playback
 *
 * Path-based navigation pushes directly onto the MenuNavigationContext stack
 * (no ActionBus) so it works with panel-based MenuWidgets.
 * Query-based autoplay emits on the ActionBus for the ScreenActionHandler.
 *
 * Runs once on mount, then cleans the URL to prevent re-triggering on reload.
 */

export function ScreenAutoplay({ routes, layout }) {
  const { push, subscribeNavigationIntent } = useMenuNavigationContext();
  const [initialLocation] = useState(() => ({ pathname: window.location.pathname, search: window.location.search }));
  const [ownershipError,setOwnershipError]=useState(false);
  const [ownershipRetry,setOwnershipRetry]=useState(0);
  const cancelOwnership = React.useRef(() => {});

  useEffect(() => {
    const { pathname, search } = initialLocation;
    let timer;
    let cancelled=false;
    const cancel = () => {
      if (!cancelled) getLogger().debug('screen-autoplay.cancelled', {});
      cancelled = true;
      clearTimeout(timer);
      setOwnershipError(false);
    };
    cancelOwnership.current = cancel;
    const onKey = event => { if (event.key === 'Escape') cancel(); };
    const unsubscribeIntent = subscribeNavigationIntent?.(cancel);
    const newerActions = new Set(['escape', 'home', 'menu:open', 'media:play', 'media:queue',
      'media:handoff', 'media:restore-snapshot', 'display:content', 'app:open', 'screen:overlay-mounted']);
    const unsubscribeActions = getActionBus().subscribe('*', (action, payload) => {
      // The picture a reload puts back under everything is not a newer request.
      if (action === 'screen:overlay-mounted' && payload?.mode === 'backdrop') return;
      if (newerActions.has(action)) cancel();
    });
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('popstate', cancel);
    const cleanup = () => {
      cancelled = true;
      clearTimeout(timer);
      unsubscribeIntent?.();
      unsubscribeActions();
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('popstate', cancel);
    };
    const ownershipFailed = error => {
      if (cancelled) return;
      getLogger().warn('screen-autoplay.ownership-error', {code:error.code});
      setOwnershipError(true);
    };
    // The timer is part of the same intent as the asynchronous ownership lookup.
    const schedule = action => {
      timer = setTimeout(() => { if (!cancelled) action(); }, 500);
    };

    // Path-based navigation: /screens/<screen>/<app> or /screens/<screen>/<route>
    const pathMatch = pathname.match(/\/screens?\/[^/]+\/(.+)/);
    if (pathMatch && !layoutOwnsRouting(layout)) {
      const subPath = pathMatch[1];
      const logger = getLogger().child({ component: 'ScreenAutoplay' });
      logger.info('screen-autoplay.path', { subPath });

      // The first suffix segment identifies the app; the remainder belongs to
      // that app (for example <app>/<definition>).
      const appRoute = resolveScreenAppPath(pathname, (appId) => Boolean(getApp(appId)), routes);
      if (appRoute) {
        logger.info('screen-autoplay.app', { app: appRoute.appId, appPath: appRoute.appPath });
        // The host names the app's return route (an app never parses screen routes).
        const location = new URL(window.location.href);
        const returnPath = appRouteReturnPath(pathname, (appId) => Boolean(getApp(appId)), routes);
        if (returnPath && !location.searchParams.has('return_to')) {
          location.searchParams.set('return_to', returnPath);
          window.history.replaceState({}, '', `${location.pathname}${location.search}${location.hash}`);
        }
        schedule(() => {
          const bus = getActionBus();
          bus.emit('menu:open', { menuId: appRoute.menuId });
        });
      } else if (routes?.[subPath]?.contentId) {
        // Route defined in screen config — use its content ID and props.
        // A route that only declares `persistPath` is still the default menu below.
        // Props like menuStyle go INSIDE the list object — MenuStack passes
        // props.list to TVMenu, dropping any sibling properties.
        const { contentId, persistPath, participantSource: _participantSource, ...routeProps } = routes[subPath];
        logger.info('screen-autoplay.route', { subPath, contentId });
        screenOwnership(contentId).then(alias=>{
          if (cancelled) return;
          schedule(()=>{
            if (alias || menuSourceHost(contentId)) getActionBus().emit('menu:open', {menuId:alias?.canonicalContentId || contentId,focusUid:focusUidFromSearch(search)});
            else push({ type:'menu', props:{list:{contentId,...routeProps}} });
          });
        }).catch(ownershipFailed);
      } else {
        // Default: treat suffix as menu name
        schedule(() => {
          push({ type: 'menu', props: { list: { contentId: `menu:${subPath}` } } });
        });
      }

      // App deep links are durable: keep the canonical URL so a refresh opens
      // the same app/game. One-shot menu suffixes retain the legacy cleanup.
      const persistence = screenPathPersistence(subPath, routes);
      if (persistence.persist && !persistence.declared) {
        // Kept as before, but the screen config should say so (screen-host housekeeping writes it).
        logger.warn('screen-autoplay.persist-path-undeclared', { subPath });
      }
      if (!appRoute?.appPath && !persistence.persist) {
        const cleanPath = pathname.replace(/\/[^/]+$/, '');
        window.history.replaceState({}, '', cleanPath);
      }
      return cleanup;
    }

    // Query-based autoplay: ?queue=<source>:<id>&shader=dark
    if (!search) return cleanup;

    const autoplay = parseAutoplayParams(search, AUTOPLAY_ACTIONS);
    if (!autoplay) return cleanup;

    const bus = getActionBus();
    const logger = getLogger().child({ component: 'ScreenAutoplay' });
    logger.info('screen-autoplay.parsed', { keys: Object.keys(autoplay) });

    // Emit appropriate action after a brief delay to let the screen framework mount
    const action = autoplayToAction(autoplay);
    const focusUid = focusUidFromSearch(search);
    if (action?.event === 'menu:open' && autoplay.list && focusUid) action.payload.focusUid = focusUid;
    if (action) {
      const lookup=action.event === 'menu:open' && autoplay.list ? screenOwnership(action.payload.menuId) : Promise.resolve(null);
      lookup.then(alias=>{
        if (cancelled) return;
        if (alias) {action.payload.menuId=alias.canonicalContentId;}
        schedule(()=>bus.emit(action.event,action.payload));
        window.history.replaceState({}, '', pathname);
      }).catch(ownershipFailed);
    }
    return cleanup;
  // Deliberately mount-once (see docblock): this parses the URL for a one-shot
  // autoplay action and then rewrites the URL specifically so it can't re-fire.
  // Adding layout/routes would let a later config reload re-trigger the very
  // autoplay this effect just cleaned up after.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [push, subscribeNavigationIntent, ownershipRetry]);

  if (ownershipError) return <div role="alert">Unable to check menu ownership. <button onClick={()=>{setOwnershipError(false);setOwnershipRetry(value=>value+1);}}>Retry</button><button onClick={()=>{cancelOwnership.current();window.history.back();}}>Back</button></div>;
  return null;
}

/**
 * ScreenSubscriptionHandler - Bridges WS subscription config to the overlay system.
 *
 * Reads the subscriptions block from screen YAML config, subscribes to declared
 * WS topics, and triggers showOverlay/dismissOverlay based on incoming events.
 *
 * Must be mounted inside ScreenOverlayProvider to access overlay context.
 * This is a renderless component (returns null).
 */
function ScreenSubscriptionHandler({ subscriptions, paused = false, catchUp = false }) {
  const { showOverlay, dismissOverlay, hasOverlay, fullscreenComponent, fullscreenIdentity } = useScreenOverlay();
  const pip = usePip();
  const registry = useMemo(() => getWidgetRegistry(), []);
  const { isCurrent } = usePianoOwnership();
  useEffect(() => {
    if (isCurrent()) return;
    pip.drop?.(OwnedPiano);
    if (fullscreenComponent === OwnedPiano) dismissOverlay('fullscreen');
  }, [fullscreenComponent, isCurrent, dismissOverlay, pip]);
  useScreenSubscriptions(subscriptions, showOverlay, dismissOverlay, registry, { hasOverlay, pip, paused, catchUp, fullscreenComponent, fullscreenIdentity, canOpenPiano: isCurrent });
  return null;
}

/**
 * ScreenRenderer - Config-driven kiosk screen.
 * Fetches YAML config, sets up theme + data + input, renders panel tree.
 */
/**
 * A numpad screen's own key labels (its key map), so on-screen text names the
 * keys as the keypad does — "Press play/pause to try again". Null elsewhere.
 */
function useScreenKeyLabels(input) {
  const keyboardId = input?.type === 'numpad' ? input?.keyboard_id : null;
  const [keys, setKeys] = useState(null);
  useEffect(() => {
    if (!keyboardId) { setKeys(null); return undefined; }
    let live = true;
    DaysideAPI(`api/v1/home/keyboard/${encodeURIComponent(keyboardId)}`)
      .then((keymap) => { if (live) setKeys(keyLabelsFromKeymap(keymap)); })
      .catch(() => { if (live) setKeys(null); });
    return () => { live = false; };
  }, [keyboardId]);
  return keys;
}

/** A config load failure in words for whoever is standing at the screen; the status code is in the log. */
function screenLoadFailure(error) {
  const status = error?.status;
  const what = status === 401 || status === 403
    ? 'This screen isn’t allowed to load its settings.'
    : status >= 500 || error?.transient || status == null
      ? 'The server isn’t answering.'
      : 'The screen settings didn’t load.';
  return `${what} Trying again automatically.`;
}

/**
 * The screen, or a preview of it. A `desktop: preview` screen opened in a desktop
 * browser is drawn in a scaled frame; only the page inside the frame runs the screen,
 * and it runs without the device's identity.
 */
export function ScreenRenderer({ screenId: propScreenId, captureBack = true }) {
  const params = useParams();
  // A bare /screen (or /screens) is the ad-hoc screen: /screen?queue=… plays in any browser.
  const screenId = propScreenId || routeScreenId(params.screenId);

  // The config fetch (prefetched at page load when it can be): see useScreenConfig.js.
  const load = useScreenConfig(screenId);
  const preview = useMemo(() => isScreenPreview(load.data, navigator.userAgent), [load.data]);
  const framed = inPreviewFrame(window);
  const configLoad = useMemo(
    () => (preview || (framed && load.data) ? { ...load, data: previewConfig(load.data) } : load),
    // `load` is a new object each render; its parts are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preview, framed, load.data, load.status, load.error, load.retry],
  );
  useEffect(() => {
    if (preview && !framed) getLogger().child({ component: 'ScreenRenderer', screenId }).info('screen.preview', {});
  }, [preview, framed, screenId]);

  if (preview && !framed) {
    return <ScreenPreviewFrame resolution={load.data.resolution} background={load.data.theme?.['screen-bg']} />;
  }
  return <ScreenSurface screenId={screenId} configLoad={configLoad} captureBack={captureBack} />;
}

// Only dual presentations have an app access contract in the room API.
function RoomPlacement({app, children}) {
  const room = useRoomApp(app);
  const supervision = useActivityScope();
  const activity = app === 'school' ? 'school:workspace' : `app:${app}`;
  if (!room || (supervision?.restricted && supervision.activityId !== activity)) {
    return <span role="status">Unavailable</span>;
  }
  return children;
}

function ScreenSurface({ screenId, configLoad, captureBack }) {
  useDocumentTitle('Screen');
  // `$browser` (an ad-hoc screen) becomes this browser's own id before anything
  // subscribes, publishes or acks under the device name.
  const resolvedConfig = useMemo(
    () => (configLoad.data ? resolveScreenDevice(configLoad.data, getDeviceId()) : null),
    [configLoad.data],
  );
  const config = resolvedConfig?.config ?? null;
  /** True on an ad-hoc screen: its device is this browser (`$browser` resolved), not a fleet name. */
  const browserScreen = resolvedConfig?.browserScreen ?? false;
  const embedded = useStationOwner();
  // Two screens in one room: the one that is not in charge hears no keys, opens nothing for an event
  // and makes no sound. The monitor then shows the page beside the TV's. The TV shows no such page: it opens what was last
  // asked for as soon as it is in charge. Both still answer commands. A screen with no partner is always in charge.
  const pairDevice = browserScreen ? null : config?.websocket?.guardrails?.device ?? null;
  const pair = useScreenPair(pairDevice);
  const piano = usePianoGrant(pairDevice, pair);
  const widgetHost = {
    ...useWidgetHost(),
    RoomPlacement,
    sources: config?.data ?? {},
    bindings: piano.isCurrent() ? {midi: {isCurrent: piano.isCurrent}} : {},
  };
  const beside = pair.paired && !pair.lead;
  const [companionView, setCompanionView] = useState('own');
  const besideRef = React.useRef(beside);
  besideRef.current = beside;
  const inputHealthyRef = React.useRef(false);
  const screenRootRef = React.useRef(null);

  // Sign this screen's requests with its fleet name (X-Dayside-Device:
  // fleet:<name>) as soon as the served config says which device it is. The
  // Home Line join depends on it; every backend log line benefits.
  // An ad-hoc screen is this browser, not a fleet device: it keeps its browser: id.
  useFleetDeviceIdentity(browserScreen ? null : config?.websocket?.guardrails?.device);

  // An ad-hoc screen names itself and reports in to the household's screen list while
  // it is open, so a phone can find it to connect to as a remote.
  useEffect(() => {
    if (!browserScreen) return undefined;
    const id = config?.websocket?.guardrails?.device;
    const name = screenName(typeof window !== 'undefined' ? window.location.search : '',
      typeof window !== 'undefined' ? window.localStorage : null);
    getLogger().child({ component: 'ScreenRenderer', screenId }).info('screen.adhoc.announce', { name });
    return startScreenAnnounce({
      id, name,
      post: (body) => DaysideAPI('api/v1/media/screens/announce', body, 'POST'),
    });
  }, [browserScreen, config, screenId]);

  // Initial-only menu-flash suppression gate. If the URL had ?play=/?queue=/etc
  // on first mount, suppress the YAML layout until an overlay opens or 5s lapse.
  // typeof window guard preserves SSR safety even though this codebase
  // doesn't currently SSR — keep it defensive.
  const { suppressLayout, releaseGate } = useInitialActionGate(
    typeof window !== 'undefined' ? window.location.search : '',
  );

  // Release the gate as soon as ScreenOverlayProvider mounts a fullscreen overlay.
  // Subscribe unconditionally so ActionBus never sees overlay-mounted as unhandled —
  // calling releaseGate() after the gate is already released is a React no-op.
  useEffect(() => {
    const bus = getActionBus();
    const unsub = bus.subscribe('screen:overlay-mounted', () => releaseGate());
    return () => unsub?.();
  }, [releaseGate]);

  // Viewport telemetry: report the WebView's actual CSS viewport + DPR once per
  // mount. This is how we right-size a screen's fixed `resolution` to the real
  // kiosk (e.g. the living-room Shield renders a 960x540 CSS viewport @ 2x DPR).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    getLogger().child({ component: 'ScreenRenderer', screenId }).info('screen.viewport', {
      cssWidth: window.innerWidth,
      cssHeight: window.innerHeight,
      dpr: window.devicePixelRatio,
      physicalWidth: Math.round(window.innerWidth * (window.devicePixelRatio || 1)),
      physicalHeight: Math.round(window.innerHeight * (window.devicePixelRatio || 1)),
    });
  }, [screenId]);

  // Failsafe: digit 4 gets the screen back, in two different situations.
  //
  // 1. INPUT IS DEAD — one press reloads, unless the page itself used the key
  //    (a document reader turns back a page with it). "Handling" means the adapter attached
  //    AND (where relevant) its keymap actually loaded. If the keymap fetch
  //    failed or returned empty, NumpadAdapter silently drops every keystroke,
  //    so the failsafe must stay armed for the user to escape at all.
  //
  // 2. INPUT IS HEALTHY BUT NOBODY IS LISTENING — {@link RESCUE_PRESSES} presses
  //    inside {@link RESCUE_WINDOW_MS} reloads anyway. A healthy adapter proves
  //    the keystroke was DELIVERED; it proves nothing about anyone acting on it.
  //    A fullscreen piano game registers an escape interceptor that returns
  //    "handled" and deliberately does nothing (PianoVisualizer.jsx — a stray
  //    keypress must not quit a game mid-move). That same interceptor also makes
  //    ScreenActionHandler's `consumeBack` stand down. On a screen whose only
  //    input is this keypad, that closed every exit at once and stranded the
  //    office TV on a stuck game with no way to even reload the page.
  //
  //    So the escape hatch is deliberate repetition rather than one press: it
  //    cannot fire by accident, and no interceptor gets a vote on it.
  //
  // The listening itself, and why it is in the capture phase: listenForRescue.
  useEffect(() => embedded ? undefined : listenForRescue({
    inputHealthy: () => inputHealthyRef.current,
    standsDown: () => Boolean(besideRef.current),
    reload: (inputHealthy) => {
      getLogger().child({ component: 'ScreenRenderer', screenId }).warn('screen.rescue-reload', {
        inputHealthy, presses: RESCUE_PRESSES, windowMs: RESCUE_WINDOW_MS,
      });
      void reloadPage();
    },
  }), [screenId, embedded]);

  // Focus probe: if the document loses focus, attempt to recover so keyboard input
  // from remotes/keyboards continues to route through the screen input adapters.
  useEffect(() => {
    const focusLogger = getLogger().child({ component: 'ScreenRenderer', screenId });
    const probeFocus = (reason) => {
      if (typeof document.hasFocus !== 'function') return;
      if (document.visibilityState === 'hidden') return;
      if (document.hasFocus()) return;
      // The keys belong to the screen in charge; do not take them back from it.
      if (besideRef.current) return;

      window.focus?.();
      if (!document.hasFocus()) {
        const fallbackTarget = screenRootRef.current || document.body || document.documentElement;
        fallbackTarget?.focus?.();
      }

      focusLogger.sampled(
        'screen.focus-probe',
        { reason, recovered: document.hasFocus() },
        { maxPerMinute: 12, aggregate: true }
      );
    };

    probeFocus('mount');
    const onBlur = () => probeFocus('blur');
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'hidden') probeFocus('visibilitychange');
    };
    const timer = window.setInterval(() => probeFocus('interval'), 2000);

    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [screenId]);


  // Registry-backed session source: bridges whatever Player is currently
  // registered (overlay or nav stack) to <SessionStatePublisher> via
  // SessionSourceContext. Idle snapshot when nothing is registered. Only
  // built when the screen has a device identity to publish as.
  const sessionDeviceId = config?.websocket?.guardrails?.device || null;
  // Screen session controls (sleep timer, Add only, end of queue, notes, …):
  // one per device identity, published inside every snapshot. Ports needing
  // the React tree are bound by <ScreenSessionControlsHost>.
  const sessionControls = useMemo(() => {
    if (!sessionDeviceId) return null;
    const controls = createScreenSessionControls({ ownerId: sessionDeviceId });
    // Player features (P2): subtitles/audio language, Show briefly, music behind.
    controls.attachExtension(createScreenPlayerFeatures({ ownerId: sessionDeviceId }));
    return controls;
  }, [sessionDeviceId]);
  useEffect(() => () => sessionControls?.dispose(), [sessionControls]);
  useActivityStop(()=>sessionControls?.dispose());
  const sessionSource = useMemo(() => {
    if (!sessionDeviceId) return null;
    try {
      return createRegistrySessionSource({
        registry: getPlayerSessionRegistry(),
        ownerId: sessionDeviceId,
        controls: sessionControls,
      });
    } catch (err) {
      getLogger().child({ component: 'ScreenRenderer', screenId }).warn(
        'session-source-create-failed',
        { error: String(err?.message ?? err) },
      );
      return null;
    }
  }, [sessionDeviceId, screenId, sessionControls]);

  // A full-bleed screen owns the page: html and body neither scroll nor keep a margin.
  const fullbleed = config?.fullbleed === true;
  useEffect(() => (fullbleed && typeof document !== 'undefined' ? lockPageScroll(document) : undefined), [fullbleed]);

  const canControl = React.useCallback(() => Boolean(pairDevice)
    && sessionControls?.ownerId === pairDevice && sessionSource?.ownerId === pairDevice,
  [pairDevice, sessionControls, sessionSource]);
  const stationConfig = useMemo(() => ({
    kind: 'screen', screen: screenId, deviceId: pairDevice, canControl,
    publishState: config?.websocket?.publishState === true, browserActivity: browserScreen, source: sessionSource,
    input: config?.input ?? null, station: config?.station, resolution: config?.resolution,
    diagnostics: config?.diagnostics, controls: config?.controls, audio: config?.audio, volume: config?.volume,
  }), [screenId, pairDevice, canControl, config, sessionSource, browserScreen]);

  // Convert theme to --screen-* CSS custom properties
  const themeStyle = useMemo(() => {
    if (!config?.theme) return {};
    return Object.fromEntries(
      Object.entries(config.theme).map(([k, v]) => [`--screen-${k}`, String(v)])
    );
  }, [config]);

  // A configured screen keeps its design resolution, centred; a full-bleed one (the
  // ad-hoc screen) is the whole window: no margin, letterbox or scroll.
  const frame = screenFrame(config);

  // The loaded screen sits in its viewport: design resolution centred on the theme background.
  const viewport = (content) => (
    <div className={frame.viewportClass} style={frame.viewportStyle}>
      {content}
    </div>
  );

  // Until the config lands the screen is the shared boot surface: the same black
  // surface the supervision check and the route chunk showed before it.
  if (configLoad.status === 'loading') {
    return <BootSurface tone="screen" label="Starting screen" />;
  }

  if (configLoad.status === 'not-found') {
    return (
      <BootSurface tone="screen">
        <ErrorState
          title="This screen isn’t set up"
          error={{ message: `No screen is named “${screenId}”.` }}
          onRetry={configLoad.retry}
        />
      </BootSurface>
    );
  }

  if (configLoad.status === 'error' || !config) {
    return (
      <BootSurface tone="screen">
        <ErrorState
          title="Can’t load this screen"
          error={{ message: screenLoadFailure(configLoad.error) }}
          onRetry={configLoad.retry}
        />
      </BootSurface>
    );
  }

  return (
    <PianoOwnership.Provider value={piano}>
    <PianoResumeProvider>
    <RoomContext.Provider value={config.room ?? null}>
    <ScreenDataProvider sources={config.data}>
      {viewport(
        <StationApp config={stationConfig} rootRef={screenRootRef} inputHealthyRef={inputHealthyRef}
          rootProps={({ resolution }) => ({
            tabIndex: -1,
            className: `screen-root screen-root--${screenId}${frame.rootClassExtra}`,
            style: {
              ...screenFrame({ ...config, resolution: resolution ?? config.resolution }).rootSize,
              display: 'flex', position: 'relative', overflow: 'hidden', ...themeStyle,
            },
          })}>
          {({ input }, binding) => <>
            <PortalInputBridge />
            {/* Screen-level surround setting: 'auto' (default) or 'off', and
                nothing else. Read by SurroundHost at the two player seams. */}
            <SurroundSettingContext.Provider value={config.surround ?? 'auto'}>
            <ScreenAmbientProvider value={config.ambient}>
            <MenuNavigationProvider captureBack={captureBack}>
              <ScreenSceneProvider>
              {/* How this screen is operated, for the Player's held card
                  (touch / remote / numpad; undeclared = no input), and whether
                  its Player levels loudness (`audio.leveling`, default off). */}
              <ScreenPlayback input={input} config={config}>
              <ScreenOverlayProvider widgetHost={widgetHost} inputType={input?.type}>
                <SessionSourceProvider source={sessionSource}>
                <PipManager config={config.pip}>
                  <ScreenAutoplay routes={config.routes} layout={config.layout} />
                  <ScreenActionHandler ownsVolume={!embedded} actions={config.actions} inputType={input?.type} deviceId={config.websocket?.guardrails?.device ?? null} />
                  <ScreenMoveProgress />
                  <ScreenCommandReceiver wsConfig={config.websocket} screenId={screenId} controls={sessionControls} source={sessionSource} />
                  {sessionControls && sessionSource && (
                    <ScreenSessionControlsHost stationBinding={binding} controls={sessionControls} source={sessionSource} />
                  )}
                  <PianoResumeOverlay />
                  <OfficeInvitations screenId={screenId} deviceId={config?.websocket?.guardrails?.device ?? null} pair={pair} />
                  <ScreenSubscriptionHandler subscriptions={config.subscriptions} paused={beside} catchUp={pair.tv} />
                  <ScreenScreensaver config={config.screensaver} />
                  <ScreenExit config={config.exit} />
                  <ScreenPresencePublisher deviceId={config.websocket?.guardrails?.device} />
                  <IdleRefresh enabled={config.refreshWhenIdle === true && !browserScreen && !inPreviewFrame(window)}
                    deviceId={config.websocket?.guardrails?.device ?? null} companionView={companionView} />
                  <ScreenProvider config={config.layout}>
                    {suppressLayout ? <ActionLoadingShell /> : <PanelRenderer host={widgetHost} />}
                  </ScreenProvider>
                  <ScreenCompanion pair={pair} follow={scoreFollow} live={LIVE_VIEWS} onView={setCompanionView} />
                </PipManager>
                </SessionSourceProvider>
              </ScreenOverlayProvider>
              </ScreenPlayback>
              </ScreenSceneProvider>
            </MenuNavigationProvider>
            </ScreenAmbientProvider>
            </SurroundSettingContext.Provider>
          </>}
        </StationApp>
      )}
    </ScreenDataProvider>
    </RoomContext.Provider>
    </PianoResumeProvider>
    </PianoOwnership.Provider>
  );
}

function ScreenPlayback({ input, config, children }) {
  const keys = useScreenKeyLabels(input);
  const touch = input?.type === 'touch';
  useEffect(() => (touch ? lockTouchZoom(document) : undefined), [touch]);
  return <PlaybackSurfaceProvider input={inputFromScreenType(input?.type)} keys={keys} leveling={levelingFromScreenConfig(config)}>
    {children}
  </PlaybackSurfaceProvider>;
}

export default ScreenRenderer;
