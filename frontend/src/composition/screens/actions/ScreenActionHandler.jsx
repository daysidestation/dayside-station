import { formatOf } from '@shared-contracts/media/itemFormat.mjs';
import { usePianoOwnership } from '../../../../../__capabilities/screen-host/browser/piano.mjs';
import BlackScene from '../widgets/BlackScene.jsx';
import {useActivityScope} from '../../../../../__app_modules/household/supervision/browser/index.js';
import {screenActionActivity} from './supervisionScope.mjs';
import { forgetBackdrop, keptBackdrop, keepBackdrop, BACKDROP_KEPT_MS } from './backdropStore.js';
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useScreenAction as useRawScreenAction } from "../../../../../__capabilities/screen-host/browser/input.mjs";
import { useScreenScene } from '../../../../../__capabilities/screen-host/browser/providers.mjs';
import { useScreenOverlay } from "../../../../../__capabilities/screen-host/browser/overlays.mjs";
import { useHasMenuNavigationContext, useMenuNavigationContext, useOptionalMenuNavigationContext } from "../../../../../__capabilities/screen-host/browser/menu-navigation.mjs";
import { usePip } from "../../../../../__capabilities/screen-host/browser/pip.mjs";
import { DaysideAPI } from '../../../lib/api.mjs';
import MenuStack from "../../../../../__app_modules/media/media-library/browser/menu.mjs";
import {menuSourceHost,resolveMenuSource,screenOwnership} from '../menuSourceHosts.js';
import {TVActionDialog} from '../../participants/TVActionDialog.jsx';
import { ScreenPlayer as Player } from '../publishers/ScreenPlayer.jsx';
import { setPlaybackFit, setPlaybackPicture } from "../../../../../__capabilities/playback/browser/playback-fit.mjs";
import { getPlayerQueueOpRegistry } from "../../../../../__capabilities/playback/browser/contracts.mjs";
import { usePlayerSessionBinding } from "../../../../../__capabilities/playback/browser/sessions.mjs";
import AppContainer, { createAppHost, parseAppInput } from '../../../modules/AppContainer/AppContainer.jsx';
import { getApp } from '../../../lib/appRegistry.js';
import { getWidgetRegistry } from "../../../../../__capabilities/screen-host/browser/public.mjs";
import { useStationOwner } from '../../../../../__capabilities/screen-host/browser/station.mjs';
import { useScreenVolume } from '../../../lib/volume/ScreenVolumeContext.js';
import { handleMixConfig } from "../../../../../__capabilities/audio-mix/browser/public.js";
import getLogger from '../../../lib/logging/Logger.js';
import { reloadPage } from '../../../lib/reloadGuard.js';
import { dispatchCyclePlaybackRate } from "../../../../../__capabilities/screen-host/browser/actions.mjs";
import { getActionBus, deliverPress, unwindToRoot, pollForChange } from "../../../../../__capabilities/screen-host/browser/input.mjs";
import { useSessionSourceContext } from "../../../../../__capabilities/playback/browser/sessions.mjs";
import { getScreenItemActions } from './screenItemActions.js';
import { isMoveCommand, beginReceiving, beginSending, abandonMove, releaseSource } from '../move/moveProgress.js';

function useScreenAction(action,handler){
  const scope=useActivityScope();
  const sessionSource=useSessionSourceContext();
  const guarded=useCallback((payload)=>{
    const snapshot=scope?.restricted?(sessionSource?.getBareSnapshot?.()??sessionSource?.getSnapshot?.()):null;
    const activity=screenActionActivity(action,payload,snapshot);
    if(scope?.restricted && activity!==null && activity!==scope.activityId){scope.onMismatch?.();return;}
    // A paused/held current item must keep its controls. Its idle secondary
    // selection could launch another activity, so it cannot borrow this grant.
    if(scope?.restricted && action==='media:playback')return handler({...payload,secondary:undefined});
    return handler(payload);
  },[action,handler,scope,sessionSource]);
  useRawScreenAction(action,guarded);
}
let _logger;
import { withLoopAlias } from './loopAlias.js';
import { withCurrentInitiation } from '../../../../../__capabilities/playback/browser/play-context.mjs';
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'ScreenActionHandler' });
  return _logger;
}

/**
 * ScreenActionHandler - Bridges ActionBus events to the overlay system.
 *
 * Listens for actions emitted by input adapters (e.g., NumpadAdapter)
 * and translates them into showOverlay/dismissOverlay calls or direct effects.
 *
 * Supported actions:
 *   menu:open       - Opens MenuStack as a fullscreen overlay
 *   media:play      - Opens Player with a single content item
 *   media:queue     - Opens Player with a queued content item
 *   media:queue-op  - Queue ops (play-now mounts Player; reorder/clear/remove via item actions; jump/add-up-next through the item-action owner; others refused QUEUE_OP_UNSUPPORTED)
 *   media:config-set - Remote shuffle/repeat (playback owner); volume/mix (the audio mix)
 *   media:playback  - Play/pause, prev, next, fwd, rew on active media
 *   media:rate      - Cycle playback speed (1x → 1.5x → 2x)
 *   display:volume  - Volume up/down/mute via API
 *   display:shader  - Cycle screen dimming overlay
 *   display:sleep   - Full blackout toggle with wake-on-keypress
 *   escape          - Dismisses the current fullscreen overlay
 *
 * This is a renderless component (returns null).
 */
/**
 * Bridges the hardware/browser Back button (popstate) to the overlay system.
 * MenuNavigationContext gives a registered back-consumer first dibs before it
 * pops the menu, so a fullscreen scene above the menu (e.g. a triggered ArtMode
 * slideshow) is dismissed by Back instead of silently popping the hidden stack.
 *
 * Rendered only when a MenuNavigationProvider is present (tests may mount
 * ScreenActionHandler standalone). The consumer is stable; it reads live state
 * from refs at back-press time, so no re-registration churn.
 */
function MenuBackConsumerBridge({ consumer }) {
  const { registerBackConsumer, unregisterBackConsumer } = useMenuNavigationContext();
  useEffect(() => {
    if (!registerBackConsumer) return undefined;
    registerBackConsumer(consumer);
    return () => unregisterBackConsumer?.();
  }, [registerBackConsumer, unregisterBackConsumer, consumer]);
  return null;
}

// A menuId is either a LEGACY MENU KEY (`music`, `tv` — resolved under
// `api/v1/list/watchlist/…`) or a SOURCE-PREFIXED CONTENT ID (`plex:663144`,
// `menu:music` — resolved under `api/v1/list/<source>/<id>`). Menu.jsx picks
// the endpoint from the SHAPE it is handed: a bare string always means the
// watchlist key, an object with `contentId` means the content id.
//
// Everything that mints a content-id menuId — `?list=`/`?open=` (see
// `toContentId` in parseAutoplayParams), NFC triggers, WS dispatch — was
// handing the string form, so `?list=plex:663144` asked the backend for the
// watchlist literally named "plex:663144". That returns 200 with `items: []`,
// which renders as an empty menu: the trigger looks like it did nothing.
// Colons cannot appear in a watchlist key, so the shape is unambiguous.
const toMenuRoot = (menuId) => (
  typeof menuId === 'string' && menuId.includes(':') ? { contentId: menuId } : menuId
);

class DisplayErrorBoundary extends Component {
  constructor(props) { super(props); this.state = {failed:false}; }
  static getDerivedStateFromError() { return {failed:true}; }
  componentDidCatch(error) {
    if (this.props.commandId) getActionBus().emit('command-handler-error', {
      commandId:this.props.commandId, code:'DISPLAY_FAILED', error:error?.message || 'Display failed',
    });
  }
  render() { return this.state.failed ? null : this.props.children; }
}

function DisplayWidget({ widget: Widget, commandId, displayMountKey, ...props }) {
  return <DisplayErrorBoundary key={displayMountKey} commandId={commandId}><Widget {...props} commandId={commandId} /></DisplayErrorBoundary>;
}

function MenuOwnershipError({retry,back}) {
  return <TVActionDialog role="alert" label="Menu error" onBack={back}><p>Unable to load menu.</p><button onClick={retry}>Retry</button><button onClick={back}>Back</button></TVActionDialog>;
}

export function ScreenActionHandler({ ownsVolume = true, actions = {}, inputType = null, deviceId = null }) {
  const sessionSource = useSessionSourceContext();
  const { artScene, artSceneActive } = useScreenScene();
  const sceneAnswers = artScene?.kind === 'active';
  const displayGeneration = useRef(0);
  useEffect(() => {
    const bus = getActionBus();
    const invalidate = () => { displayGeneration.current++; };
    const off = ['home','media:play','media:queue','media:queue-op','media:handoff','display:overlay','menu:open'].map(event => bus.subscribe(event, invalidate));
    return () => { invalidate(); off.forEach(unsubscribe => unsubscribe()); };
  }, []);
  const itemActions = useMemo(() => getScreenItemActions(sessionSource), [sessionSource]);
  const { showOverlay, dismissOverlay, hasOverlay, escapeInterceptorRef, fullscreenIdentity, showBackdrop, clearBackdrop, backdrop } = useScreenOverlay();
  const fullscreenRef = useRef(fullscreenIdentity);
  fullscreenRef.current = fullscreenIdentity;
  const appHost = useMemo(createAppHost, []);
  const openApp = useCallback((open, mode) => {
    if (fullscreenRef.current?.props?.appHost === appHost) return appHost.replace(open, mode);
    return new Promise(onDecision => {
      const transition = showOverlay(AppContainer, {open, mode, appHost, onDecision}, {priority:'high', call: getApp(parseAppInput(open).app)?.call === true});
      transition?.then(outcome => { if (outcome !== 'ready') onDecision(outcome); });
    });
  }, [appHost, showOverlay]);
  const backdropRef = useRef(backdrop); backdropRef.current = backdrop;

  const pip = usePip();
  const hasMenuNav = useHasMenuNavigationContext();
  const nav=useOptionalMenuNavigationContext();const navContentRef=useRef(nav?.currentContent);navContentRef.current=nav?.currentContent;
  const stationOwnsVolume = useStationOwner();
  const { step: stepVolume, toggleMute: toggleVolumeMute, stepSize: volumeStepSize } = useScreenVolume();
  const shaderRef = useRef(null);
  const prevShaderOpacity = useRef(null);

  // --- Ensure shader element exists ---
  const getShader = useCallback(() => {
    if (!shaderRef.current) {
      let el = document.querySelector('.screen-action-shader');
      if (!el) {
        el = document.createElement('div');
        el.className = 'screen-action-shader';
        Object.assign(el.style, {
          position: 'fixed', inset: '0', background: '#000',
          opacity: '0', pointerEvents: 'none', zIndex: '9998',
          transition: 'opacity 0.3s ease',
        });
        document.body.appendChild(el);
      }
      shaderRef.current = el;
    }
    return shaderRef.current;
  }, []);

  // --- Menu ---
  const currentMenuRef = useRef(null); // the menu last asked for
  const menuRequestRef = useRef(0);
  const pendingMenuLookupRef = useRef(false);
  useEffect(()=>()=>{menuRequestRef.current++;},[]);

  // Nav-stack Player session bridge: MenuStack overlays mount the legacy
  // Player for menu selections (type:player). Forward a ref so the mounted
  // player registers with the playerSessionRegistry (fleet device-state).
  const navPlayerRef = useRef(null);
  usePlayerSessionBinding(() => navPlayerRef.current);

  // A menu opened from a paused episode (Up / Down on its pause overlay) REPLACES the Player. The paused
  // snapshot is kept here so the screen can put it back when the menu closes with nothing newer started.
  const menuReturnRef = useRef(null);
  const startEpochRef = useRef(0);

  const handleMenuOpen = useCallback((payload) => {
    // Check if menuId matches a registered app (e.g., "videocall/livingroom-tv")
    const menuId = payload.menuId;
    if (payload.returnToPaused) {
      const held = sessionSource?.capture?.()?.snapshot;
      menuReturnRef.current = held?.currentItem && held.state === 'paused'
        ? { snapshot: structuredClone(held), epoch: startEpochRef.current, seen: false }
        : null;
    }
    const appId = menuId?.split('/')[0];
    if (appId && getApp(appId)) {
      menuRequestRef.current++;pendingMenuLookupRef.current=false;
      logger().info('app.open', { menuId, appId });
      openApp(payload.params === undefined ? menuId : {app:menuId,params:payload.params}, payload.remote ? 'remote' : 'agenda');
      return;
    }

    const duplicateMode = actions?.menu?.duplicate;
    // Asked for again while it is on the screen or still being looked up. A menu that a
    // player or an app has replaced is opened again.
    const alreadyOpen = fullscreenRef.current?.menuId === menuId
      || (pendingMenuLookupRef.current && currentMenuRef.current === menuId);
    if (duplicateMode && alreadyOpen) {
      if (duplicateMode === 'navigate') {
        // Dispatch synthetic ArrowRight so Menu.jsx advances to the next item sequentially
        // (ArrowDown skips by column count in grid layouts; ArrowRight always moves +1)
        logger().debug('menu.duplicate-navigate', { menuId });
        const ev = new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true });
        ev._menuNav = true;
        window.dispatchEvent(ev);
      } else {
        logger().debug('menu.duplicate-ignored', { menuId });
      }
      return;
    }
    currentMenuRef.current = menuId;
    pendingMenuLookupRef.current=false;
    const request=++menuRequestRef.current;
    let initialFullscreen=fullscreenRef.current;const initialNavContent=navContentRef.current;
    const menuTimeout = actions?.menu?.timeout ?? 0;
    // `ownsNavStack`: a MenuStack overlay RENDERS the shared MenuNavigation
    // stack, so for as long as it is up it is the stack's only renderer and the
    // screen's own menu widget yields (MenuWidget). Without it, a selection made
    // here mounted a Player in BOTH — two unmuted videos in sync.
    const open = id => {
      if(menuRequestRef.current!==request || fullscreenRef.current!==initialFullscreen || navContentRef.current!==initialNavContent) return;
      const host=menuSourceHost(id);
      showOverlay(host || MenuStack,
        host ? {contentId:id,initialFocusUid:payload.focusUid,playerRef:navPlayerRef,onClose:()=>dismissOverlay()} : {rootMenu:toMenuRoot(id),MENU_TIMEOUT:menuTimeout,playerRef:navPlayerRef,resolveMenuSource},
        {priority:'high',ownsNavStack:true,menuId});
    };
    const resolveAlias = () => {pendingMenuLookupRef.current=true;return screenOwnership(menuId).then(alias=>{if(menuRequestRef.current===request) pendingMenuLookupRef.current=false;open(alias?.canonicalContentId || menuId);}).catch(()=>{
      if(menuRequestRef.current!==request || fullscreenRef.current!==initialFullscreen || navContentRef.current!==initialNavContent) return;
      pendingMenuLookupRef.current=false;
      const back=()=>{menuRequestRef.current++;pendingMenuLookupRef.current=false;currentMenuRef.current=null;dismissOverlay();};
      const retry=()=>{initialFullscreen=fullscreenRef.current;resolveAlias();};
      showOverlay(MenuOwnershipError,{retry,back},{priority:'high',suspendsNavStack:true});
    });};
    if(typeof menuId==='string' && menuId.startsWith('menu:')) resolveAlias(); else open(menuId);
  }, [openApp, showOverlay, dismissOverlay, actions, sessionSource]);

  // --- Media play/queue ---
  const lastMediaRef = useRef(null);
  const MEDIA_DEDUP_WINDOW_MS = 3000;

  // All three idle starts share one suppression window. A pending guard
  // is not acceptance. Duplicates must observe the same transition result.
  const startMedia = useCallback((kind, payload) => {
    const { contentId } = payload;
    const previous = lastMediaRef.current;
    const now = Date.now();
    if (contentId && previous?.contentId === contentId
        && (previous.pending || now - previous.ts < MEDIA_DEDUP_WINDOW_MS)) {
      logger().debug('media.duplicate-suppressed', { contentId, windowMs: MEDIA_DEDUP_WINDOW_MS });
      return { duplicate: true, pending: previous.pending };
    }
    const attempt = { contentId, ts: now };
    lastMediaRef.current = attempt;
    const transition = showOverlay(Player, {
      [kind]: { contentId, ...payload },
      clear: () => dismissOverlay(),
    }, { priority:'high', chrome: 'media', suspendsNavStack: true });
    if (transition) {
      attempt.pending = transition.catch(() => 'unavailable').then(outcome => {
        attempt.pending = null;
        if (outcome === 'ready') {
          attempt.ts = Date.now();
          return { ok: true };
        }
        if (lastMediaRef.current === attempt) lastMediaRef.current = null;
        return { ok:false, code:'LAUNCH_REJECTED', error:outcome };
      });
    }
    return { duplicate: false, pending: attempt.pending };
  }, [showOverlay, dismissOverlay]);

  const handleMediaPlay = useCallback(payload => { startMedia('play', payload); }, [startMedia]);
  const handleMediaQueue = useCallback(payload => { startMedia('queue', payload); }, [startMedia]);

  // Register an idle playback owner when none is mounted. It holds a queue
  // without starting media and lets a later adoption start (or not) exactly
  // once. Screensavers and other idle fullscreen content must yield first:
  // ScreenOverlayProvider intentionally refuses a normal-priority overlay
  // while one is already mounted. Notify the screensaver controller before
  // replacing its overlay so it rearms its timer.
  const ensurePlaybackOwner = useCallback(async (reason) => {
    const hasOwner = () => !!(sessionSource?.getActionOwner?.() ?? sessionSource?.capture?.()?.identity);
    if (!sessionSource) return true;
    if (hasOwner()) return true;
    getActionBus().emit('screen:screensaver-dismiss', { reason });
    const transition = showOverlay(Player, { play: [], clear: () => dismissOverlay() }, { priority:'high', chrome: 'media', suspendsNavStack: true });
    if (transition && await transition !== 'ready') return false;
    const deadline = Date.now() + 3000;
    while (!hasOwner() && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    return hasOwner();
  }, [sessionSource, showOverlay, dismissOverlay]);

  // --- Restore a snapshot (Put it back, resume after sleep, power-cut) ---
  // Request/response over the ActionBus: `media:restore-snapshot`
  // { snapshot, autoplay, reason, requestId } → `media:restore-snapshot-result`
  // { requestId, ok, code? }. Old owner proof is stripped: the owner mints a
  // new identity for the restored visit.
  // Every start that can reach this screen bumps the epoch. A restore that
  // sees the epoch move while it waited (owner bootstrap is async) was
  // overtaken by a newer start — a WakeAndLoad play-now, a URL autoplay,
  // local input — and must not adopt over it. (`media:adopt-snapshot` bumps it
  // itself, inside handleAdoptSnapshot, so no subscription ordering can make
  // an adopt supersede itself.)
  useEffect(() => {
    const bus = getActionBus();
    const bump = () => { startEpochRef.current += 1; };
    const unsubs = ['media:play', 'media:queue', 'media:queue-op', 'media:handoff']
      .map((event) => bus.subscribe(event, bump));
    return () => unsubs.forEach((u) => u());
  }, []);

  // The menu a paused episode opened has closed (no overlay left) and nothing newer started in the meantime
  // (the start epoch held): put the paused episode back where it was, still paused.
  useEffect(() => {
    const held = menuReturnRef.current;
    if (!held) return;
    if (fullscreenIdentity) { held.seen = true; return; }
    if (!held.seen) return;
    menuReturnRef.current = null;
    if (startEpochRef.current !== held.epoch) {
      logger().debug('menu.return-skipped', { reason: 'newer-start' });
      return;
    }
    logger().info('menu.return-to-paused', { contentId: held.snapshot.currentItem?.contentId ?? null, position: held.snapshot.position ?? null });
    getActionBus().emit('media:restore-snapshot', { snapshot: held.snapshot, autoplay: false, reason: 'menu-return', requestId: `menu-return-${Date.now()}` });
  }, [fullscreenIdentity]);

  const handleRestoreSnapshot = useCallback((payload = {}) => {
    const { snapshot, autoplay = false, reason = 'restore', requestId, onResult } = payload;
    const reply = (result) => {
      getActionBus().emit('media:restore-snapshot-result', { requestId, ...result });
      try { onResult?.(result); } catch { /* a result observer must not break the restore */ }
    };
    if (!snapshot?.queue?.items?.length) { reply({ ok: false, code: 'NOTHING_TO_RESTORE' }); return; }
    const epochAtStart = startEpochRef.current;
    (async () => {
      if (!(await ensurePlaybackOwner(`restore-${reason}`))) return { ok: false, code: 'PLAYBACK_OWNER_UNAVAILABLE' };
      // Re-checked immediately before adopting: nothing may have started here
      // since the restore began, and a power restore never replaces an item
      // the owner already holds.
      const held = (sessionSource?.getBareSnapshot?.() ?? sessionSource?.getSnapshot?.())?.currentItem;
      if (startEpochRef.current !== epochAtStart || (reason === 'power-restore' && held)) {
        return { ok: false, code: 'RESTORE_SUPERSEDED' };
      }
      // A restored play continues someone's play: its context says `resumed`.
      const next = withCurrentInitiation(structuredClone(snapshot), 'resumed');
      next.meta = { ...next.meta };
      delete next.meta.playbackOwner;
      delete next.meta.queueOwner;
      delete next.controls;
      next.queue.items = next.queue.items.map(item => ({ ...item, format: formatOf(item) }));
      if (next.currentItem) next.currentItem.format = formatOf({ ...next.currentItem,
        format: next.currentItem.format ?? next.queue.items[next.queue.currentIndex]?.format });
      const result = sessionSource?.adopt?.(next, { operationId: `restore-${requestId ?? Date.now()}`, autoplay: !!autoplay })
        ?? { ok: false, code: 'UNSUPPORTED' };
      return result?.ok === false ? { ok: false, code: result.code ?? 'RESTORE_FAILED' } : { ok: true };
    })().then((result) => {
      logger()[result.ok ? 'info' : 'warn']('media.restore-snapshot', {
        reason, autoplay: !!autoplay, contentId: snapshot.currentItem?.contentId ?? null, position: snapshot.position ?? null, ...result,
      });
      reply(result);
    }, (error) => {
      logger().warn('media.restore-snapshot', { reason, ok: false, error: error?.message });
      reply({ ok: false, code: 'RESTORE_FAILED' });
    });
  }, [ensurePlaybackOwner, sessionSource]);

  // The answer to a play-now / play-next: what the Player (or this screen) said it did (see handleMediaQueueOp).
  const answerQueueStart = useCallback((payload, outcome) => {
    if (!payload?.commandId) return;
    if (outcome?.ok === false) {
      getActionBus().emit('command-handler-error', { commandId: payload.commandId, code: outcome.code, error: outcome.error });
      return;
    }
    getActionBus().emit('media:queue-op-applied', { ...payload });
  }, []);

  // --- Queue ops (envelope command=queue) ---
  // Both play-now and play-next share the same active-vs-idle routing.
  // Active player → dispatch to the single registered owner; the running Player
  // handles an in-place swap (play-now) or on-deck push (play-next), preserving
  // queue state.
  // Idle player → mount a fresh Player overlay.
  const handleMediaQueueOp = useCallback((rawPayload) => {
    const payload = withLoopAlias(rawPayload);
    const op = payload?.op;

    if (op === 'item-action' || op === 'undo') {
      const execute = async () => {
        if (op === 'undo') return itemActions.undo(payload.operationId);
        if (!(await ensurePlaybackOwner('item-action-owner-bootstrap'))) {
          return { ok: false, code: 'ITEM_ACTION_UNSUPPORTED', reason: 'The screen playback owner did not become ready.' };
        }
        if (sessionSource?.ownerId) {
          const claimed = await DaysideAPI(`api/v1/device/${encodeURIComponent(sessionSource.ownerId)}/session/item-action/${encodeURIComponent(payload.operationId)}/claim`, {}, 'POST');
          if (claimed?.ok === false) return claimed;
        }
        return itemActions.execute(payload);
      };
      execute().then(result => {
        if (result?.ok) getActionBus().emit('media:queue-op-applied', { ...payload, ...result });
        else getActionBus().emit('command-handler-error', { commandId: payload.commandId, code: result?.code, error: result?.reason ?? result?.code ?? 'Item action failed' });
      }).catch(error => getActionBus().emit('command-handler-error', { commandId: payload.commandId, error: error.message }));
      return;
    }

    // A remote queue reorder ({from,to} or {items}) goes through the same item-action owner as
    // remove/clear, so it is one undoable queue operation and the ack waits for the new order.
    if (op === 'reorder') {
      // No item-action claim here: a reorder is idempotent by operationId on this screen's own ledger and has no second owner to race.
      const operationId = payload.operationId ?? `reorder-${payload.commandId ?? Date.now()}`;
      (async () => {
        if (!(await ensurePlaybackOwner('reorder-owner-bootstrap'))) {
          return { ok: false, code: 'QUEUE_OWNER_UNAVAILABLE', reason: 'The screen playback owner did not become ready.' };
        }
        return itemActions.execute({ kind: 'reorder', from: payload.from, to: payload.to, items: payload.items, collectionItems: [], operationId, tappedAt: Date.now() });
      })().then((result) => {
        if (result?.ok) {
          logger().info('media.queue-op.reordered', { operationId, from: payload.from ?? null, count: payload.items?.length ?? null });
          getActionBus().emit('media:queue-op-applied', { ...payload, ...result });
        } else {
          logger().warn('media.queue-op.reorder-failed', { operationId, code: result?.code });
          getActionBus().emit('command-handler-error', { commandId: payload.commandId, code: result?.code, error: result?.reason ?? result?.code ?? 'Reorder failed' });
        }
      }).catch((error) => getActionBus().emit('command-handler-error', { commandId: payload.commandId, error: error.message }));
      return;
    }

    // A remote's Jump ({op:'jump', queueItemId}) and Add up next ({op:'add-up-next', contentId, ...quality}) go
    // through the same item-action owner as a reorder, so each is one undoable queue operation whose ack waits
    // for the new queue. A Jump plays the chosen row at once; an Add up next queues behind what is playing.
    if (op === 'jump' || op === 'add-up-next') {
      const operationId = payload.operationId ?? `${op}-${payload.commandId ?? Date.now()}`;
      (async () => {
        if (!(await ensurePlaybackOwner(`${op}-owner-bootstrap`))) {
          return { ok: false, code: 'QUEUE_OWNER_UNAVAILABLE', reason: 'The screen playback owner did not become ready.' };
        }
        if (op === 'jump') return itemActions.execute({ kind: 'jump', queueItemId: payload.queueItemId, operationId, tappedAt: Date.now() });
        const { op: _op, commandId: _commandId, operationId: _operationId, ...input } = payload;
        return itemActions.execute({ kind: 'playNext', item: payload.item ?? input, operationId, tappedAt: Date.now() });
      })().then((result) => {
        if (result?.ok) {
          logger().info('media.queue-op.applied', { op, operationId, queueItemId: payload.queueItemId ?? null, contentId: payload.contentId ?? null });
          getActionBus().emit('media:queue-op-applied', { ...payload, ...result });
        } else {
          logger().warn('media.queue-op.failed', { op, operationId, code: result?.code ?? null });
          getActionBus().emit('command-handler-error', { commandId: payload.commandId, code: result?.code, error: result?.reason ?? result?.code ?? `${op} failed` });
        }
      }).catch((error) => getActionBus().emit('command-handler-error', { commandId: payload.commandId, error: error.message }));
      return;
    }

    // A remote's Clear / Remove ({op:'clear'} / {op:'remove', queueItemId}) edits the queue the
    // playback owner holds through the item-action owner, like a reorder: one undoable queue
    // operation whose ack waits for the new queue. A STOPPED owner still holds its queue (Stop
    // retains it; Play starts it again), so these apply there too, without waking the screen.
    // With no owner mounted there is no queue to edit: a Clear is already done, and nothing
    // is mounted just to edit an empty queue.
    if (op === 'clear' || op === 'remove') {
      const operationId = payload.operationId ?? `${op}-${payload.commandId ?? Date.now()}`;
      (async () => {
        const hasOwner = !!(sessionSource?.getActionOwner?.() ?? sessionSource?.capture?.()?.identity);
        if (!hasOwner) {
          const held = (sessionSource?.getBareSnapshot?.() ?? sessionSource?.getSnapshot?.())?.queue?.items?.length ?? 0;
          if (op === 'clear' && held === 0) return { ok: true, operationId, alreadyEmpty: true };
          return { ok: false, code: 'QUEUE_OWNER_UNAVAILABLE', reason: 'No playback owner holds this queue.' };
        }
        // A Remove of a row that is not in the held queue changed nothing, and says so (a Jump says the same).
        if (op === 'remove') {
          const held = (sessionSource?.getBareSnapshot?.() ?? sessionSource?.getSnapshot?.())?.queue?.items;
          if (Array.isArray(held) && !held.some((item) => item?.queueItemId === payload.queueItemId)) {
            return { ok: false, code: 'QUEUE_ITEM_NOT_FOUND', reason: 'That row is no longer in the queue.' };
          }
        }
        return itemActions.execute({ kind: op, queueItemId: payload.queueItemId, operationId, tappedAt: Date.now() });
      })().then((result) => {
        if (result?.ok) {
          logger().info('media.queue-op.edited', { op, operationId, queueItemId: payload.queueItemId ?? null, alreadyEmpty: !!result.alreadyEmpty });
          getActionBus().emit('media:queue-op-applied', { ...payload, ...result });
        } else {
          logger().warn('media.queue-op.edit-failed', { op, operationId, code: result?.code ?? null });
          getActionBus().emit('command-handler-error', { commandId: payload.commandId, code: result?.code, error: result?.reason ?? result?.code ?? `${op} failed` });
        }
      }).catch((error) => getActionBus().emit('command-handler-error', { commandId: payload.commandId, error: error.message }));
      return;
    }

    if (op === 'play-now' || op === 'play-next' || op === 'add') {
      const resultCallbacks = op === 'add' ? {
        onApplied: (result) => getActionBus().emit('media:queue-op-applied', {
          ...payload, ...result,
        }),
        onError: (failure) => getActionBus().emit('command-handler-error', {
          commandId: payload?.commandId,
          ...failure,
        }),
      } : {};
      // A move here (the phone's Move, or any hand-off from another device): the move
      // card covers the screen in this tick, before any fetch, and the old media's
      // sound goes with it (screen/move/moveProgress.js).
      const moving = isMoveCommand(payload, deviceId);
      if (moving) beginReceiving(payload);
      // What a move carries besides the position: the volume it was heard at and how
      // the picture fits the screen, so the item sounds and looks the same here.
      if (op === 'play-now') {
        const volume = Number(payload.masterVolume);
        // The source screen's Master level (0 to 100, the `config volume` dial);
        // 0 or none carries no level, so this screen keeps its own.
        if (payload.masterVolume != null && payload.masterVolume !== '' && Number.isFinite(volume) && volume > 0) {
          // A remote change (it toasts here); a refusal (MIX_LOCKED) is logged, not dropped.
          const value = Math.min(100, volume);
          const moveId = payload.moveId ?? null;
          void handleMixConfig({ setting: 'volume', value, commandId: payload.commandId }).then((res) => {
            if (res.ok) logger().info('media.queue-op.master-volume', { value, appliedAs: res.appliedAs, moveId });
            else logger().warn('media.queue-op.master-volume-refused', { value, code: res.code, moveId });
          });
        }
        if (payload.fit != null && payload.fit !== '') setPlaybackFit(payload.fit);
      }
      // A start (play-now / play-next) is answered by the Player's own result: ok once it holds the item, a typed
      // refusal when it could not (CONTENT_RESOLVE_FAILED, PLAYBACK_CHANGED, ...). An owner still resolving after
      // OUTCOME_WAIT_MS has accepted it and is answered ok (a YouTube id resolves in ~5 s, wake-and-load waits 4).
      const pendingStart = op === 'add' ? null : getPlayerQueueOpRegistry().dispatchForResult({ op, ...payload });
      if (pendingStart) {
        if (payload.commandId) pendingStart.then((outcome) => answerQueueStart(payload, outcome));
        logger().info('media.queue-op.dispatched', { op, contentId: payload.contentId, ...(moving ? { moveId: payload.moveId ?? null } : {}) });
        return;
      }
      if (op === 'add' && getPlayerQueueOpRegistry().dispatch({ op, ...payload, ...resultCallbacks })) {
        logger().info('media.queue-op.dispatched', { op, contentId: payload.contentId, ...(moving ? { moveId: payload.moveId ?? null } : {}) });
        return;
      }
      if (op === 'add') {
        getActionBus().emit('command-handler-error', {
          commandId: payload?.commandId,
          code: 'QUEUE_OWNER_UNAVAILABLE',
          error: 'No queue owner is available to hold this item',
        });
        return;
      }
      // A media element with no registered owner is a short mount/unmount race
      // or a broken integration. Starting a new Player here would recreate the
      // exact overlapping-audio failure this arbitration exists to prevent.
      const unownedPlayerActive = !!document.querySelector(
        '.audio-player, .video-player audio, .video-player video, dash-video'
      );
      if (unownedPlayerActive) {
        logger().warn('media.queue-op.owner-missing', { op, contentId: payload.contentId });
        if (moving) abandonMove('owner-missing');
        answerQueueStart(payload, { ok: false, code: 'PLAYBACK_OWNER_UNAVAILABLE', error: 'The screen\'s player is not ready to take this' });
        return;
      }
      const {duplicate, pending} = startMedia('queue', payload);
      if (duplicate && moving) abandonMove('duplicate');
      if (pending) pending.then(outcome => answerQueueStart(payload, outcome));
      else answerQueueStart(payload, { ok: true });
      return;
    }

    // No handler applies this op here: say so, so the sender is never
    // told it was applied.
    logger().warn('media.queue-op.unhandled', { op, contentId: payload?.contentId ?? null });
    getActionBus().emit('command-handler-error', {
      commandId: payload?.commandId,
      code: 'QUEUE_OP_UNSUPPORTED',
      error: `This screen cannot apply the queue op "${op}"`,
    });
  }, [startMedia, itemActions, sessionSource, ensurePlaybackOwner, deviceId, answerQueueStart]);

  // --- Remote shuffle / repeat / volume / playback speed / shader (`config` command -> media:config-set) ---
  // Only the playback-config settings are handled here; the session-control settings
  // (addOnly, endOfQueue, stopAfterCurrent) have their own paths and are ignored.
  const handleMediaConfigSet = useCallback((payload = {}) => {
    const { setting, value, commandId } = payload;
    const fail = (code, error) => getActionBus().emit('command-handler-error', { commandId, code, error });
    // A player's own fullscreen is an app's (the garage player's); a screen has none, so it says so at once.
    if (setting === 'fullscreen') return fail('UNSUPPORTED', 'This screen has no fullscreen of its own');
    if (!['shuffle', 'repeat', 'volume', 'mix', 'playbackRate', 'fit', 'picture', 'shader'].includes(setting)) return fail('UNSUPPORTED', `This screen does not take the "${setting}" setting`);
    if (setting === 'shader') {
      // The foreground Player's shader: it validates the name and acks by its outcome.
      // Before 2026-12-17 this reached only the dimming overlay below, so a remote
      // "default" was acked while the Player stayed on blackout.
      if (value !== null && typeof value !== 'string') return fail('INVALID_VALUE', 'shader requires a name or null');
      const dispatched = getPlayerQueueOpRegistry().dispatch({ op: 'set-config', setting, value, commandId });
      logger().info('media.config-set.dispatched', { setting, value, dispatched });
      if (dispatched) return;
      // No Player: the screen's dimming overlay steps, as it always has.
      getActionBus().emit('display:shader', { shader: value });
      getActionBus().emit('media:session-control-applied', { commandId });
      return;
    }
    if (setting === 'fit') {
      // How the picture meets the screen: a screen-wide style, so it needs no player.
      if (!setPlaybackFit(value)) return fail('INVALID_VALUE', 'fit requires fit|zoom|fill');
      logger().info('media.config-set.fit', { value });
      getActionBus().emit('media:session-control-applied', { commandId });
      return;
    }
    if (setting === 'picture') {
      const done = setPlaybackPicture(value);
      if (done === 'invalid') return fail('INVALID_VALUE', 'picture requires { zoom: 1..4, x: 0..1, y: 0..1 }');
      if (done !== 'applied') return fail('UNSUPPORTED', 'This screen is not showing a film');
      logger().debug('media.config-set.picture', { value });
      getActionBus().emit('media:session-control-applied', { commandId });
      return;
    }
    if (setting === 'shuffle' && typeof value !== 'boolean') return fail('INVALID_VALUE', 'shuffle requires a boolean');
    if (setting === 'repeat' && !['off', 'one', 'all'].includes(value)) return fail('INVALID_VALUE', 'repeat requires off|one|all');
    if (setting === 'volume' && !Number.isFinite(Number(value))) return fail('INVALID_VALUE', 'volume requires a number');
    if (setting === 'playbackRate' && !(Number.isFinite(value) && value > 0)) return fail('INVALID_VALUE', 'playbackRate requires a positive number');
    if (setting === 'volume' || setting === 'mix') {
      // The screen's sound mix (spec §6b): a `mix` moves one channel, a legacy `volume`
      // is Master. It works with nothing playing and never touches the player's own
      // level or the OS mixer. Acked by its outcome; a refusal carries its code.
      // ScreenVolumeProvider always mounts the screen's mix.
      void handleMixConfig({ setting, value, commandId }).then((res) => {
        if (res.ok) {
          logger().info('media.config-set.mix', { setting, value, appliedAs: res.appliedAs });
          getActionBus().emit('media:session-control-applied', { commandId, appliedAs: res.appliedAs });
          return;
        }
        logger().info('media.config-set.mix-refused', { setting, value, code: res.code });
        fail(res.code, res.error);
      }).catch((error) => fail('COMMAND_FAILED', error?.message));
      return;
    }
    const dispatched = getPlayerQueueOpRegistry().dispatch({ op: 'set-config', setting, value, commandId });
    logger().info('media.config-set.dispatched', { setting, value, dispatched });
    if (!dispatched) fail('QUEUE_OWNER_UNAVAILABLE', 'No player is available to apply this setting');
    else getActionBus().emit('media:session-control-applied', { commandId });
  }, []);

  // --- Media playback controls ---
  // A remote transport command (play, pause, stop, skip, seek, go-live) is answered by what the playback owner says
  // when it has run it (`media:playback-applied`, ok or refused), never by the command having arrived. A command that
  // reaches no owner, or that this screen cannot run, is refused here, at once, in the same event.
  const answerPlayback = useCallback((commandId, command, outcome) => {
    if (!commandId) return;
    const { slow: _slow, ...answer } = outcome;
    getActionBus().emit('media:playback-applied', { command, commandId, ...answer });
  }, []);
  // Hands the command to the owner and answers with its result; false (nothing answered for) when no owner is mounted.
  const dispatchTransport = useCallback((request, command, onOutcome = null) => {
    const pending = getPlayerQueueOpRegistry().dispatchForResult(request);
    if (!pending) return false;
    pending.then((outcome) => {
      if (request.commandId) answerPlayback(request.commandId, command, outcome);
      onOutcome?.(outcome);
    });
    return true;
  }, [answerPlayback]);

  const handleMediaSeek = useCallback((op, payload) => {
    if (!Number.isFinite(payload?.value)) {
      getActionBus().emit('command-handler-error', {
        commandId: payload?.commandId,
        code: 'INVALID_SEEK_VALUE',
        error: 'Seek value must be finite',
      });
      return;
    }
    // A scene's own music has no queue owner: the scene seeks it and answers (ArtMode).
    if (sceneAnswers) { getActionBus().emit('media:playback', { command: op, value: payload.value, commandId: payload?.commandId }); return; }
    if (!dispatchTransport({ op, value: payload.value, commandId: payload?.commandId }, op)) {
      getActionBus().emit('command-handler-error', {
        commandId: payload?.commandId,
        code: 'PLAYBACK_OWNER_UNAVAILABLE',
        error: 'No playback owner is available to seek',
      });
    }
  }, [dispatchTransport, sceneAnswers]);

  const handleMediaGoLive = useCallback((payload) => {
    if (!dispatchTransport({ op: 'go-live', commandId: payload?.commandId }, 'go-live')) {
      getActionBus().emit('command-handler-error', {
        commandId: payload?.commandId,
        code: 'PLAYBACK_OWNER_UNAVAILABLE',
        error: 'No playback owner is available to go live',
      });
    }
  }, [dispatchTransport]);

  // A remote's playback speed (transport `rate`): the Player applies it and
  // acks by its outcome (refused for a live stream or an embed).
  const handleMediaSetRate = useCallback((payload) => {
    if (!getPlayerQueueOpRegistry().dispatch({ op: 'set-rate', value: payload?.value, commandId: payload?.commandId })) {
      logger().warn('media.set-rate.no-owner', { value: payload?.value ?? null });
      getActionBus().emit('command-handler-error', {
        commandId: payload?.commandId,
        code: 'PLAYBACK_OWNER_UNAVAILABLE',
        error: 'No playback owner is available to change the speed',
      });
    }
  }, []);

  const handleMediaSeekAbs = useCallback((payload) => handleMediaSeek('seek-abs', payload), [handleMediaSeek]);
  const handleMediaSeekRel = useCallback((payload) => handleMediaSeek('seek-rel', payload), [handleMediaSeek]);

  const handleMediaPlayback = useCallback((payload) => {
    if (sceneAnswers && ['stop', 'seek-abs', 'seek-rel'].includes(payload?.command)) return;
    if (artSceneActive && ['play','pause','toggle','next','prev','previous','skipnext','skipprev'].includes(payload?.command?.toLowerCase())) {
      // The scene owns the transport. One with music runs the command and answers it itself
      // (ArtMode); a still picture has nothing to command, so the sender is told so.
      if (payload?.commandId && !sceneAnswers) getActionBus().emit('command-handler-error', {
        commandId: payload.commandId, code: 'ART_SCENE_ACTIVE', error: 'An art scene is showing; it has no transport to command',
      });
      return;
    }
    if (payload?.command?.toLowerCase() === 'stop') {
      const stopping = fullscreenRef.current;
      // A stopped player stays up, black, ready to start again. During a show the picture under it is what
      // the room should see, so the player closes once it has stopped.
      const uncover = (outcome) => {
        // A move's stop: what was here is on the other screen now, so nothing of it stays behind here.
        if (outcome?.ok !== false && payload.moveId) {
          releaseSource(payload.moveId, 'stopped');
          getActionBus().emit('home', { reason: 'move' });
          return;
        }
        if (outcome?.ok !== false && backdropRef.current && stopping && fullscreenRef.current === stopping) dismissOverlay();
      };
      if (!dispatchTransport({ op: 'stop', commandId: payload?.commandId }, 'stop', uncover)) {
        getActionBus().emit('command-handler-error', {
          commandId: payload?.commandId,
          code: 'PLAYBACK_OWNER_UNAVAILABLE',
          error: 'No playback owner is available to stop',
        });
      }
      return;
    }

    const idleMode = actions?.playback?.when_idle || 'dispatch';

    // Check if media is currently active
    const media = document.querySelector('audio:not([data-role="ambient"]), video, dash-video');
    const isActive = media && !media.paused;

    // While an ArtMode scene is mounted it owns the transport (next/prev/fwd/rew/
    // pause), so the idle secondary fallback must not hijack the buttons — even when
    // its music is paused (which would otherwise read as "not active").
    const artScene = document.querySelector('audio[data-role="artmode-music"]');

    if (!isActive && !artScene && idleMode === 'secondary' && payload.secondary) {
      logger().debug('playback.secondary-fallback', { secondary: payload.secondary.action });
      const { action, payload: secPayload } = payload.secondary;
      if (action === 'media:queue') {
        showOverlay(Player, { queue: { contentId: secPayload.contentId, ...secPayload }, clear: () => dismissOverlay() }, { chrome: 'media', suspendsNavStack: true });
      } else if (action === 'media:play') {
        showOverlay(Player, { play: { contentId: secPayload.contentId, ...secPayload }, clear: () => dismissOverlay() }, { chrome: 'media', suspendsNavStack: true });
      } else if (action === 'menu:open') {
        handleMenuOpen(secPayload);
      }
      answerPlayback(payload?.commandId, payload?.command, { ok: true });
      return;
    }

    // Explicit remote transport commands must use the active owner's imperative
    // lifecycle. A synthetic Enter only toggles the renderer, which can resume
    // native media after Stop while leaving the owner's published state `ready`.
    const transportOp = payload?.command?.toLowerCase();
    // A photo slideshow has no media keyboard handler: a synthetic Tab never
    // reached it, so a remote Next did nothing (RQ-PLAY-12 needs "skip a
    // photo"). Images and held movies select the next queue visit directly.
    if (transportOp === 'skipnext') {
      const snapshot = sessionSource?.getBareSnapshot?.() ?? sessionSource?.getSnapshot?.();
      const current = snapshot?.currentItem;
      if ((current?.format === 'image' || snapshot?.meta?.problem?.target)
        && dispatchTransport({ op: 'skip-next', commandId: payload?.commandId }, 'skipNext')) {
        return;
      }
    }
    if (transportOp === 'skipprev') {
      if (!dispatchTransport({ op: 'skip-prev', commandId: payload?.commandId }, 'skipPrev')) {
        getActionBus().emit('command-handler-error', {
          commandId: payload?.commandId,
          code: 'PLAYBACK_OWNER_UNAVAILABLE',
          error: 'No playback owner is available to select the previous queue item',
        });
      }
      return;
    }
    if (transportOp === 'retry') {
      const onResult = result => getActionBus().emit('media:playback-applied', {
        command: 'retry', commandId: payload.commandId,
        ...(result ?? { ok: false, code: 'UNCONFIRMED', error: 'Playback owner did not report Retry admission' }),
      });
      if (!getPlayerQueueOpRegistry().dispatch({ op: 'retry', commandId: payload.commandId, target: payload.target, onResult })) {
        onResult({ ok: false, code: 'PLAYBACK_OWNER_UNAVAILABLE', error: 'No playback owner is available to retry' });
      }
      return;
    }
    if ((transportOp === 'play' || transportOp === 'pause' || transportOp === 'toggle')
      && dispatchTransport({ op: transportOp, commandId: payload?.commandId }, transportOp)) {
      // A move's pause: "Playing on <target>" over the paused frame, then Home once
      // the target starts (screen/move/moveProgress.js).
      if (transportOp === 'pause' && payload?.moveId) {
        const snapshot = sessionSource?.getBareSnapshot?.() ?? sessionSource?.getSnapshot?.();
        beginSending(payload, { contentId: snapshot?.currentItem?.contentId ?? null });
      }
      return;
    }

    // Default: dispatch synthetic keydown
    // Keyed on the LOWERCASED command, so every spelling a caller might send
    // has to appear in lower case here. `skipNext`/`skipPrev` are the transport
    // vocabulary the WebSocket command envelope actually uses
    // (shared/contracts/media/commands.mjs, via useScreenCommands'
    // `media:playback` emit) — they were missing, so every remote skip landed on
    // `playback.unknown-command` and did nothing at all. The numpad's own next
    // reaches the same Tab keydown, and now so does a WS skipNext.
    const keyMapping = {
      play: 'Enter', pause: 'Enter', toggle: 'Enter',
      next: 'Tab', skip: 'Tab', skipnext: 'Tab',
      prev: 'Backspace', previous: 'Backspace', back: 'Backspace',
      fwd: 'ArrowRight', forward: 'ArrowRight', ff: 'ArrowRight',
      rew: 'ArrowLeft', rewind: 'ArrowLeft', rw: 'ArrowLeft',
      clear: 'Escape',
    };
    const key = keyMapping[payload.command?.toLowerCase()];
    if (!key) {
      logger().warn('playback.unknown-command', { command: payload.command });
      if (payload?.commandId) getActionBus().emit('command-handler-error', {
        commandId: payload.commandId, code: 'UNSUPPORTED', error: `This screen does not take the transport "${payload.command}"`,
      });
      return;
    }
    // A synthetic key has no result to wait for, so it is the one transport answered on delivery, and only when
    // something is there to hear it: no registered owner and no media element means nothing is playing here.
    if (payload?.commandId && !getPlayerQueueOpRegistry().hasOwner()
      && !document.querySelector('audio, video, dash-video')) {
      getActionBus().emit('command-handler-error', {
        commandId: payload.commandId, code: 'PLAYBACK_OWNER_UNAVAILABLE', error: 'Nothing is playing on this screen',
      });
      return;
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true }));
    answerPlayback(payload?.commandId, payload?.command, { ok: true });
  }, [actions, showOverlay, dismissOverlay, sessionSource, handleMenuOpen, artSceneActive, sceneAnswers, dispatchTransport, answerPlayback]);

  // --- Playback rate ---
  // ArtMode's background music is excluded: rate is meaningless for it, and the
  // office screen repurposes the rate button to cycle ArtMode's view mode instead.
  const handleMediaRate = useCallback(() => {
    dispatchCyclePlaybackRate();
  }, []);

  // --- Volume (software master, applied as a multiplier on every audio source
  //     rendered inside the screen-framework — see lib/volume/ScreenVolumeContext.js) ---
  const handleVolume = useCallback((payload) => {
    const cmd = payload?.command;
    const stepSize = volumeStepSize ?? 0.1;
    if (cmd === '+1') {
      stepVolume(+stepSize);
    } else if (cmd === '-1') {
      stepVolume(-stepSize);
    } else if (cmd === 'mute_toggle') {
      toggleVolumeMute();
    } else {
      logger().warn('volume.unknown-command', { command: cmd });
    }
  }, [stepVolume, toggleVolumeMute, volumeStepSize]);

  // --- Shader (dimming) ---
  const handleShader = useCallback(() => {
    const el = getShader();
    const levels = [0, 0.25, 0.5, 0.75, 0.9];
    const current = parseFloat(el.style.opacity) || 0;
    const idx = levels.findIndex(l => Math.abs(l - current) < 0.01);
    const nextIdx = (idx + 1) % levels.length;
    el.style.opacity = String(levels[nextIdx]);
  }, [getShader]);

  // --- Sleep (full blackout toggle) ---
  const handleSleep = useCallback(() => {
    const el = getShader();
    const current = parseFloat(el.style.opacity) || 0;
    const wakeMode = actions?.sleep?.wake || 'click';

    if (current >= 0.99) {
      // Wake up — restore previous opacity
      el.style.opacity = String(prevShaderOpacity.current ?? 0);
      el.style.pointerEvents = 'none';
      prevShaderOpacity.current = null;
    } else {
      // Sleep — save current and go full black
      prevShaderOpacity.current = current;
      el.style.opacity = '1';
      el.style.pointerEvents = 'auto';
      logger().debug('sleep.enter', { wakeMode });

      const wake = (e) => {
        if (e) { e.stopPropagation(); e.preventDefault(); }
        el.style.opacity = String(prevShaderOpacity.current ?? 0);
        el.style.pointerEvents = 'none';
        prevShaderOpacity.current = null;
        logger().debug('sleep.wake', { wakeMode });
        if (wakeMode === 'click' || wakeMode === 'both') {
          el.removeEventListener('click', wake);
        }
        if (wakeMode === 'keydown' || wakeMode === 'both') {
          window.removeEventListener('keydown', wake, true);
        }
      };

      if (wakeMode === 'click' || wakeMode === 'both') {
        el.addEventListener('click', wake);
      }
      if (wakeMode === 'keydown' || wakeMode === 'both') {
        window.addEventListener('keydown', wake, true);
      }
    }
  }, [getShader, actions]);

  // A system `wake`: puts the screen back if it is asleep (full black), and is a no-op when it is awake, so it can be
  // repeated safely (sleep is the toggle; wake never blacks the screen out).
  const handleWake = useCallback(() => {
    const el = getShader();
    if ((parseFloat(el.style.opacity) || 0) >= 0.99) handleSleep();
  }, [getShader, handleSleep]);

  // --- The picture that stays under everything that opens (`display` with `stay`) ---
  const backdropGeneration = useRef(0);
  const removeBackdrop = useCallback((reason) => {
    backdropGeneration.current++;
    forgetBackdrop();
    if (backdropRef.current) logger().info('screen.backdrop.removed', { sceneRef: backdropRef.current.props.sceneRef, reason });
    clearBackdrop();
  }, [clearBackdrop]);
  const mountBackdrop = useCallback((id, preset, { commandId = null, onReady = null } = {}) => {
    const widget = preset.black ? BlackScene : getWidgetRegistry().get('art');
    if (!widget) throw new Error('Art widget unavailable');
    showBackdrop(DisplayWidget, {
      widget, rawKeys: inputType === 'remote', ...preset, sceneRef: id, commandId,
      onExit: (press) => { if (!press?.remote) removeBackdrop('exit'); },
    }, { onReady });
  }, [showBackdrop, inputType, removeBackdrop]);
  // A reload in the middle of a show (a game that closes by reloading, a cold load) comes back to the
  // picture, before the menu is ever drawn and without asking the server.
  useLayoutEffect(() => {
    const kept = keptBackdrop();
    if (!kept || backdropRef.current) return;
    logger().info('screen.backdrop.restored', { sceneRef: kept.id });
    try { mountBackdrop(kept.id, kept.preset); } catch (error) { logger().warn('screen.backdrop.restore-failed', { error: error.message }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the page comes up
  }, []);
  // A show nobody ended does not hold the screen for good.
  useEffect(() => {
    if (!backdrop) return undefined;
    const timer = setTimeout(() => removeBackdrop('expired'), BACKDROP_KEPT_MS);
    return () => clearTimeout(timer);
  }, [backdrop, removeBackdrop]);

  // --- Escape ---
  const pipRef = useRef(pip);
  pipRef.current = pip;
  const offerOverlayBack = useCallback(() => {
    if (pipRef.current?.hasPip) return false;
    const entry = fullscreenRef.current;
    const owner = entry?.props?.appHost ?? (!escapeInterceptorRef?.current && entry?.placement);
    if (!owner) return false;
    owner.back();
    return true;
  }, [escapeInterceptorRef]);

  const handleEscape = useCallback((payload) => {
    if(pendingMenuLookupRef.current){pendingMenuLookupRef.current=false;menuRequestRef.current++;currentMenuRef.current=null;return;}
    if (offerOverlayBack()) return true;
    // First priority: let any registered interceptor handle escape
    // (e.g., MenuStack pops its navigation stack before the framework acts)
    if (escapeInterceptorRef?.current) {
      const handled = escapeInterceptorRef.current();
      if (handled) {
        logger().debug('escape.intercepted', {});
        return true;
      }
    }

    // Second priority: dismiss PIP if visible
    if (pip.hasPip) {
      logger().debug('escape.pip-dismiss', {});
      pip.dismiss();
      return;
    }

    const shaderActive = shaderRef.current && parseFloat(shaderRef.current.style.opacity) > 0;

    // Only the show's own picture is up. Back at the TV or Home takes it down; a phone's game pad,
    // still sending Back as its game closes, does not.
    if (backdropRef.current && !hasOverlay && !shaderActive) {
      if (payload?.home || !payload?.remote) removeBackdrop('back');
      return true;
    }

    // Configurable fallback chain from YAML actions.escape
    if (Array.isArray(actions.escape)) {
      for (const step of actions.escape) {
        if (step.when === 'shader_active' && shaderActive) {
          logger().debug('escape.chain', { matched: step.when, action: step.do });
          if (step.do === 'clear_shader') {
            shaderRef.current.style.opacity = '0';
            shaderRef.current.style.pointerEvents = 'none';
            prevShaderOpacity.current = null;
          }
          return;
        }
        if (step.when === 'overlay_active' && hasOverlay) {
          logger().debug('escape.chain', { matched: step.when, action: step.do });
          if (step.do === 'dismiss_overlay') {
            currentMenuRef.current = null;
            dismissOverlay();
          }
          return;
        }
        if (step.when === 'idle') {
          // Home stops at the root view; it never runs the idle step (a reload).
          if (payload?.home) return;
          logger().debug('escape.chain', { matched: step.when, action: step.do });
          if (step.do === 'reload') {
            void reloadPage();
          }
          return;
        }
      }
      return;
    }

    // Default behavior (no actions.escape configured)
    if (shaderActive) {
      logger().debug('escape.default', { hadShader: true, dismissed: true });
      shaderRef.current.style.opacity = '0';
      shaderRef.current.style.pointerEvents = 'none';
      prevShaderOpacity.current = null;
      return;
    }
    logger().debug('escape.default', { hadShader: false, dismissed: hasOverlay });
    currentMenuRef.current = null;
    dismissOverlay();
  }, [offerOverlayBack, escapeInterceptorRef, pip, actions.escape, hasOverlay, dismissOverlay, removeBackdrop]);

  // A handled Back must not also become deliverPress's fallback keydown
  // on window. Register before child captures and read the current owner.
  const escapeHandler = useRef(handleEscape);
  escapeHandler.current = handleEscape;
  const ownsBack = Boolean(fullscreenIdentity?.props?.appHost || fullscreenIdentity?.widget || nav?.currentContent?.type === 'app');
  useLayoutEffect(() => {
    if (!ownsBack) return;
    return getActionBus().capture(['escape'], (_, payload) => {
      escapeHandler.current(payload);
      return true;
    });
  }, [ownsBack]);

  // --- Hardware Back (popstate) consumer ---
  // Mirror live overlay/pip state into refs so the consumer (invoked at
  // back-press time) reads fresh values without re-registering each render.
  const hasOverlayRef = useRef(hasOverlay);
  hasOverlayRef.current = hasOverlay;

  const navDepthRef = useRef(nav?.depth ?? 0);
  navDepthRef.current = nav?.depth ?? 0;

  const consumeBack = useCallback(() => {
    // The visible error owns Back even while Retry is pending. Its lifecycle
    // invalidates the lookup AND dismisses the dialog; cancellation alone
    // would leave its retry callback attached to an obsolete generation.
    if (fullscreenRef.current?.Component === MenuOwnershipError) {
      fullscreenRef.current.props.back();
      return true;
    }
    if(pendingMenuLookupRef.current){pendingMenuLookupRef.current=false;menuRequestRef.current++;currentMenuRef.current=null;return true;}
    if (offerOverlayBack()) return true;
    // An overlay that manages its own back navigation (MenuStack popping levels,
    // Piano blocking escapes) registers an escape interceptor — defer to the
    // normal menu pop for those. Otherwise a "dumb" fullscreen scene (e.g. a
    // triggered ArtMode slideshow) is on top: dismiss it and report consumed so
    // the hidden menu stack beneath isn't popped instead.
    if (escapeInterceptorRef?.current) return false;
    if (pipRef.current?.hasPip) {
      logger().debug('back.pip-dismiss', {});
      pipRef.current.dismiss();
      return true;
    }
    if (hasOverlayRef.current) {
      logger().debug('back.overlay-dismiss', {});
      currentMenuRef.current = null;
      dismissOverlay();
      return true;
    }
    if (backdropRef.current && navDepthRef.current === 0) {
      removeBackdrop('back');
      return true;
    }
    return false;
  }, [offerOverlayBack, dismissOverlay, escapeInterceptorRef, removeBackdrop]);

  // --- Home: Back, level by level, until the screen is at its root view ---
  // Each level is one `escape` delivered exactly as the phone's Back is (deliverPress:
  // the ActionBus, then the Escape keydown if no modal claimed it), so Home closes and
  // stops whatever Back closes and stops at that level, and nothing more. The probe
  // reads live refs, because the closures of one render go stale between levels.
  const navRef = useRef(nav);
  navRef.current = nav;
  const escapeChainRef = useRef(actions.escape);
  escapeChainRef.current = actions.escape;
  const homeRunningRef = useRef(false);
  // Each fullscreen overlay gets a number, so a swap of one overlay for another is a change.
  const identityIdsRef = useRef({ ids: new WeakMap(), next: 1 });
  const homeProbe = useCallback(() => {
    const chain = escapeChainRef.current;
    // An active shader is a level only where Back clears it.
    const backClearsShader = !Array.isArray(chain) || chain.some(step => step.when === 'shader_active');
    const shader = shaderRef.current;
    const shaderUp = backClearsShader && !!shader && parseFloat(shader.style.opacity) > 0;
    const fullscreen = fullscreenRef.current;
    const known = identityIdsRef.current;
    if (fullscreen && !known.ids.has(fullscreen)) known.ids.set(fullscreen, known.next++);
    const state = {
      lookup: pendingMenuLookupRef.current === true,
      overlay: fullscreen ? known.ids.get(fullscreen) : 0,
      pip: !!pipRef.current?.hasPip,
      shader: shaderUp,
      nav: navDepthRef.current,
      backdrop: backdropRef.current?.id ?? 0,
    };
    const atRoot = !state.lookup && !state.overlay && !state.backdrop && !state.pip && !state.shader && state.nav === 0;
    const captures = getActionBus().captureCount?.('escape') ?? 0;
    return { atRoot, signature: JSON.stringify({ ...state, captures }) };
  }, []);

  // An app opened by its own address keeps that address, so that a refresh opens it again. Once
  // Home has closed it by hand, the address goes back to the route the app was to return to
  // (ScreenRenderer names it in `return_to`); otherwise the next reload opens the app again.
  const leaveAppAddress = useCallback(() => {
    const { pathname, search } = window.location;
    const back = new URLSearchParams(search).get('return_to');
    if (!back || !pathname.startsWith(`${back}/`)) return;
    window.history.replaceState({}, '', back);
    logger().info('screen.home.address-left', { from: pathname, to: back });
  }, []);

  // Home's last resort: a page reload lands on the screen's home. Once per 30 s, so a
  // screen that cannot reach its root cannot reload in a loop.
  const reloadAsHome = useCallback((why, reason) => {
    try {
      const key = 'screen.home.reloadedAt';
      const last = Number(window.sessionStorage?.getItem(key) || 0);
      if (Date.now() - last < 30_000) { logger().warn('screen.home.reload-skipped', { why, reason }); return; }
      window.sessionStorage?.setItem(key, String(Date.now()));
    } catch (_) { /* storage blocked: reload anyway */ }
    logger().warn('screen.home.reload', { why, reason });
    leaveAppAddress();
    void reloadPage();
  }, [leaveAppAddress]);

  const handleHome = useCallback((payload = {}) => {
    const reason = payload?.reason ?? 'press';
    // Home ends any move shown here (a move's own release has already ended it).
    if (reason !== 'move') abandonMove('home');
    if (homeRunningRef.current) { logger().debug('screen.home.busy', { reason }); return; }
    homeRunningRef.current = true;
    const bus = getActionBus();
    unwindToRoot({
      probe: homeProbe,
      step: () => deliverPress(bus, { action: 'escape', payload: { home: true } }, { __homeUnwind: true }),
      waitForChange: pollForChange(homeProbe),
    }).then(({ levels, stopped }) => {
      logger().info('screen.home', { levels, stopped, reason });
      // Home always ends at the root with no player (owner, 2026-12-11): where Back stopped
      // short (an owner held `escape`, a dialog cycled, the cap), close what is left by hand.
      if (stopped === 'root') return;
      const left = homeProbe();
      if (left.atRoot) return;
      const closed = fullscreenRef.current;
      if (closed?.props?.appHost || closed?.placement || navRef.current?.appOwner?.current) return;
      if (closed) dismissOverlay();
      if (pipRef.current?.hasPip) pipRef.current.dismiss?.();
      if ((navDepthRef.current ?? 0) > 0) navRef.current?.reset?.();
      if (backdropRef.current) removeBackdrop('home');
      logger().info('screen.home.forced', { stopped, reason, before: left.signature });
      leaveAppAddress();
      // Still not at the root after closing everything by hand: reload, which is Home.
      return new Promise((resolve) => setTimeout(resolve, 150)).then(() => {
        const now = fullscreenRef.current;
        // Something new was put up meanwhile (a sender that goes home, then shows a picture): not stuck.
        if (now && now !== closed) { logger().info('screen.home.replaced', { reason }); return; }
        if (!homeProbe().atRoot) reloadAsHome('stuck', reason);
      });
    }).catch((error) => {
      logger().warn('screen.home.failed', { reason, error: error?.message });
      // Home must always land: when the unwind itself fails, reload the page.
      if (!fullscreenRef.current?.props?.appHost && !fullscreenRef.current?.placement && !navRef.current?.appOwner?.current) reloadAsHome('failed', reason);
    }).finally(() => { homeRunningRef.current = false; });
  }, [homeProbe, dismissOverlay, leaveAppAddress, reloadAsHome, removeBackdrop]);

  // --- Overlay: show a registered widget by name ---
  const { isCurrent: canOpenPiano } = usePianoOwnership();
  const handleDisplayOverlay = useCallback((payload) => {
    const { overlayId } = payload || {};
    if (!overlayId || (overlayId === 'piano' && !canOpenPiano())) return;
    const Component = getWidgetRegistry().get(overlayId);
    if (!Component) {
      logger().warn('action.overlay.notFound', { overlayId });
      return;
    }
    logger().info('action.overlay.show', { overlayId });
    showOverlay(Component, {}, { mode: 'fullscreen', widget: {
      name:overlayId, meta:getWidgetRegistry().getMeta(overlayId),
    } });
  }, [showOverlay, canOpenPiano]);

  // `display` with `stay`: the picture becomes what this screen shows whenever nothing is open on it.
  // `show` closes what is open once the picture is drawn; `under` leaves it alone.
  const handleStayingDisplay = useCallback(({ id, commandId, stay, silent = false }) => {
    const generation = ++backdropGeneration.current;
    const bus = getActionBus();
    const open = fullscreenRef.current;
    const uncover = () => {
      if (stay !== 'show') return;
      if ((navDepthRef.current ?? 0) > 0) navRef.current?.reset?.();
      // Something newer was opened while the picture was loading: that stays.
      if (!open || fullscreenRef.current !== open) return;
      bus.emit('screen:screensaver-dismiss', { reason: 'backdrop' });
      currentMenuRef.current = null;
      if (open.props?.appHost) {
        void appHost.leave().then(outcome => { if (outcome === 'closed') leaveAppAddress(); });
        return;
      }
      dismissOverlay();
      leaveAppAddress(); // an app opened by its address must not open again at the next reload
    };
    const up = backdropRef.current?.props;
    if (up?.sceneRef === id && Boolean(up.silent) === silent) {
      if (commandId) bus.emit('display:applied', { commandId });
      uncover();
      return;
    }
    DaysideAPI(`api/v1/art/preset/${encodeURIComponent(id.slice('art:'.length))}`).then((preset) => {
      if (generation !== backdropGeneration.current) return;
      if (!preset) throw new Error('Preset unavailable');
      // The same picture in a second room, where another room has the sound.
      const shown = silent ? { ...preset, music: null, silent } : preset;
      mountBackdrop(id, shown, { commandId, onReady: uncover });
      keepBackdrop(id, shown);
      logger().info('screen.backdrop.set', { sceneRef: id, stay, silent });
    }).catch((error) => {
      if (generation !== backdropGeneration.current) return;
      logger().warn('screen.backdrop.failed', { sceneRef: id, error: error?.message });
      if (commandId) bus.emit('command-handler-error', { commandId, code: 'DISPLAY_FAILED', error: error?.message });
    });
  }, [appHost, dismissOverlay, mountBackdrop, leaveAppAddress]);

  // Ad-hoc ArtMode scene: a display:content art:<preset> id (from a URL param
  // or a WS display command) fetches the preset props and shows ArtMode fullscreen.
  // Works on any screen, independent of the screensaver config.
  const handleDisplayContent = useCallback((payload) => {
    const id = payload?.id;
    const generation = ++displayGeneration.current;
    function reportLaunch(transition) {
      if (!payload.commandId) return;
      const answer = outcome => {
        if (outcome === 'ready') getActionBus().emit('display:applied', { commandId: payload.commandId });
        else getActionBus().emit('command-handler-error', {commandId:payload.commandId, code:'LAUNCH_REJECTED', error:outcome});
      };
      if (transition) transition.then(answer);
      else answer('ready');
    }
    // An app opens as an app: nothing about it is played, resumed or kept.
    const open = String(id ?? '').startsWith('app:') ? String(id).slice('app:'.length) : null;
    if (open !== null && !payload.stay) {
      if (!getApp(open.split('/')[0])) {
        if (payload.commandId) getActionBus().emit('command-handler-error', {commandId:payload.commandId,code:'LAUNCH_REJECTED',error:'invalid'});
        return;
      }
      startEpochRef.current += 1;
      const replacement = openApp(payload.params === undefined ? open : {app:open,params:payload.params}, 'remote');
      logger().info('app.open', { menuId: open, appId: open.split('/')[0] });
      reportLaunch(replacement);
      return;
    }
    // Anything but a picture opens in the Player, which picks its reader or player from the item. A document
    // opens at the page and article it was sent with. Only a picture can stay.
    if (id && !String(id).startsWith('art:') && !payload.stay) {
      startEpochRef.current += 1;
      const replacement = showOverlay(Player, {
        play: { contentId: String(id), ...(payload.page ? { page: payload.page } : {}), ...(payload.range ? { range: payload.range } : {}) },
        clear: () => dismissOverlay(),
      }, { priority:'high', chrome: 'media', suspendsNavStack: true });
      logger().info('action.display.open', { contentId: String(id), page: payload.page ?? null });
      reportLaunch(replacement);
      return;
    }
    if (!id || !String(id).startsWith('art:')) {
      if (payload?.commandId) getActionBus().emit('command-handler-error', {commandId:payload.commandId,code:'DISPLAY_FAILED',error:'Unsupported display content'});
      return;
    }
    if (payload.stay) { handleStayingDisplay({ ...payload, id: String(id) }); return; }
    const preset = String(id).slice('art:'.length);
    DaysideAPI(`api/v1/art/preset/${encodeURIComponent(preset)}`)
      .then((props) => {
        if (generation !== displayGeneration.current) return;
        if (!props) throw new Error('Preset unavailable');
        const Component = props.black ? BlackScene : getWidgetRegistry().get('art');
        if (!Component) throw new Error('Art widget unavailable');
        // Raw-key handling default depends on the screen's input device. Macro-keypad
        // (numpad) screens emit semantic ActionBus actions PLUS spurious companion nav
        // keys, so raw keys would double-trigger view-mode/shuffle there → default off.
        // Plain remotes (e.g. the living-room Shield) have no companion-key hazard and
        // an empty/partial keymap, so raw keys give the full interactive surface
        // (brightness, view-cycle, OK-exit) exactly like the idle screensaver → default
        // on. A preset may override either way with an explicit rawKeys.
        const rawKeysDefault = inputType === 'remote';
        showOverlay(
          DisplayWidget,
          { widget: Component, rawKeys: rawKeysDefault, ...props, sceneRef: id, commandId: payload?.commandId, displayMountKey: generation,
            onExit: () => dismissOverlay('fullscreen'), onClose: () => dismissOverlay('fullscreen') },
          { mode: 'fullscreen', priority: 'high' },
        );
        logger().info('action.scene.show', { preset, rawKeys: props?.rawKeys ?? rawKeysDefault });
      })
      .catch((err) => {
        if (generation !== displayGeneration.current) return;
        logger().warn('artmode.scene.unknown', { preset, error: err?.message });
        if (payload?.commandId) getActionBus().emit('command-handler-error', {commandId:payload.commandId,code:'DISPLAY_FAILED',error:err?.message});
      });
  }, [openApp, showOverlay, dismissOverlay, inputType, handleStayingDisplay]);

  // --- PIP doorbell (simulate doorbell event via webhook) ---
  const handlePipDoorbell = useCallback(() => {
    logger().info('pip.action.doorbell');
    DaysideAPI('api/v1/camera/doorbell/event', { event: 'ring' }).catch((err) => {
      logger().warn('pip.doorbell.error', { error: err.message });
    });
  }, []);

  // --- PIP promote ---
  const handlePipPromote = useCallback(() => {
    if (pip.state !== 'visible') return;
    logger().info('pip.action.promote');
    pip.promote();
  }, [pip]);

  // --- PIP dismiss ---
  const handlePipDismiss = useCallback(() => {
    if (!pip.hasPip) return;
    logger().info('pip.action.dismiss');
    pip.dismiss();
  }, [pip]);

  useScreenAction('display:overlay', handleDisplayOverlay);
  useScreenAction('display:content', handleDisplayContent);
  useScreenAction('pip:doorbell', handlePipDoorbell);
  useScreenAction('pip:promote', handlePipPromote);
  useScreenAction('pip:dismiss', handlePipDismiss);
  useScreenAction('menu:open', handleMenuOpen);
  useScreenAction('media:play', handleMediaPlay);
  useScreenAction('media:queue', handleMediaQueue);
  useScreenAction('media:queue-op', handleMediaQueueOp);
  useScreenAction('media:config-set', handleMediaConfigSet);
  useScreenAction('media:restore-snapshot', handleRestoreSnapshot);
  // §6.2.4 adopt-snapshot (a move here from another screen, PLACE.9a): the
  // command was acknowledged but never adopted. It is the restore path —
  // bootstrap an owner when idle, then adopt — playing unless told otherwise.
  // A failed adopt tells the mover at once (command-handler-error carries the
  // commandId back as the command's failure) instead of leaving the move to
  // wait out its observation window.
  const handleAdoptSnapshot = useCallback((payload = {}) => {
    startEpochRef.current += 1;
    handleRestoreSnapshot({
      snapshot: payload.snapshot, autoplay: payload.autoplay !== false, reason: 'adopt', requestId: payload.commandId,
      onResult: (result) => {
        if (!payload.commandId) return;
        if (result?.ok !== false) {
          getActionBus().emit('media:session-control-applied', { commandId: payload.commandId });
          return;
        }
        getActionBus().emit('command-handler-error', {
          commandId: payload.commandId,
          code: result.code ?? 'ADOPT_FAILED',
          error: result.code === 'PLAYBACK_OWNER_UNAVAILABLE'
            ? 'This screen could not start a player to take the move'
            : (result.code === 'RESTORE_SUPERSEDED' ? 'Something else started on this screen first' : (result.code ?? 'The move was not adopted')),
        });
      },
    });
  }, [handleRestoreSnapshot]);
  useScreenAction('media:adopt-snapshot', handleAdoptSnapshot);
  useScreenAction('media:seek-abs', handleMediaSeekAbs);
  useScreenAction('media:seek-rel', handleMediaSeekRel);
  useScreenAction('media:go-live', handleMediaGoLive);
  useScreenAction('media:set-rate', handleMediaSetRate);
  useScreenAction('media:playback', handleMediaPlayback);
  useScreenAction('media:rate', handleMediaRate);
  useScreenAction(ownsVolume && !stationOwnsVolume ? 'display:volume' : null, handleVolume);
  useScreenAction('display:shader', handleShader);
  useScreenAction('display:sleep', handleSleep);
  useScreenAction('display:wake', handleWake);
  useScreenAction('escape', handleEscape);
  useScreenAction('home', handleHome);

  // Renderless, except for the Back-button bridge when a menu nav context exists.
  return hasMenuNav ? <MenuBackConsumerBridge consumer={consumeBack} /> : null;
}
