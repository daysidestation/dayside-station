import { useCallback, useMemo, useRef } from 'react';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { resolveBriefMode } from '@shared-contracts/media/playerFeatures.mjs';
import { deliverPress } from '../input/deliverPress.js';
import { pickMoveParams } from '@shared-contracts/media/move.mjs';
import { reportActivity } from '../../../../frontend/src/lib/kioskBridge.js';
import { reloadPage } from '../../../../frontend/src/lib/reloadGuard.js';
import { useDeviceCommandReceiver } from './DeviceCommandReceiver.jsx';
import { runActivityControl } from '../activity.mjs';
import { screenHandlerTable } from './screenCapabilities.js';
import { noteCommand } from '../refresh/lastCommand.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'ScreenCommands' });
  return _logger;
}

/**
 * useScreenCommands - structured-envelope WebSocket command handler.
 *
 * Consumes CommandEnvelope messages (media foundation §6.2) delivered over
 * WebSocket and dispatches them onto the ActionBus. Flat-shape legacy messages
 * (e.g. `{ playback: 'play' }`, `{ play: 'contentId' }`) are rejected — they
 * were replaced in the Phase 1 hard cutover.
 *
 * Enabled by `websocket.commands: true` in the screen YAML config.
 * Guardrails (device, blocked_topics, blocked_sources) are YAML-driven.
 *
 * @param {object} wsConfig   - The `websocket:` block from screen YAML config
 * @param {object} actionBus  - ActionBus instance to emit events on
 * @param {string} screenId   - This screen's id; used for targetScreen matching
 * @param {object} [controls] - Screen session controls (session/screenSessionControls.js):
 *   Add only rewrites remote Play into Add, remote pause/stop/replace/move
 *   leave a screen note, and every playback command stamps its origin.
 */
// The ActionBus event each system action goes to ('reload' is the page itself).
const SYSTEM_EVENTS = Object.freeze({ reset: 'home', sleep: 'display:sleep', wake: 'display:wake', reload: 'reload' });
// How long reload waits after answering, so the answer is on the wire before the page goes.
const SYSTEM_RELOAD_DELAY_MS = 250;
const SESSION_SETTINGS = new Set(['addOnly', 'endOfQueue', 'stopAfterCurrent']);
const ORIGINLESS_SETTINGS = new Set(['volume', 'shader', 'playbackRate']);

export function useScreenCommands(wsConfig, actionBus, screenId, controls = null) {
  const controlsRef = useRef(controls);
  controlsRef.current = controls;
  const enabled = wsConfig?.commands === true;
  const guardrailsRef = useRef(wsConfig?.guardrails || {});
  guardrailsRef.current = wsConfig?.guardrails || {};
  const busRef = useRef(actionBus);
  busRef.current = actionBus;
  const screenIdRef = useRef(screenId);
  screenIdRef.current = screenId;

  // This screen's own addressing: a command naming another device or screen is not for it, and the
  // screen YAML's guardrails (blocked topics and sources) apply.
  const accept = useCallback((data) => {
    const g = guardrailsRef.current;
    if (!busRef.current) return false;

    // Device targeting — if the envelope names a targetDevice, it must match
    // this screen's configured device.
    if (data.targetDevice) {
      if (!g.device || data.targetDevice !== g.device) {
        logger().debug('commands.ignored-target', {
          targetDevice: data.targetDevice,
          myDevice: g.device || 'none',
        });
        return false;
      }
    }

    // Screen targeting — if the envelope names a targetScreen, it must match
    // this hook's screenId.
    if (data.targetScreen && screenIdRef.current && data.targetScreen !== screenIdRef.current) {
      logger().debug('commands.ignored-screen', {
        targetScreen: data.targetScreen,
        myScreen: screenIdRef.current,
      });
      return false;
    }

    // Guardrails
    if (data.topic && g.blocked_topics?.includes(data.topic)) {
      logger().debug('commands.blocked-topic', { topic: data.topic });
      return false;
    }
    if (data.source && g.blocked_sources?.includes(data.source)) {
      logger().debug('commands.blocked-source', { source: data.source });
      return false;
    }
    return true;
  }, []);

  // One handler for every word of the screen's table (screenCapabilities.js): the envelope, put on the ActionBus.
  // Acks are CommandAckPublisher's, from the bus, except `system`, which answers through the receiver (its result, or ctx.ack).
  const handleMessage = useCallback((data, ctx) => {
    const g = guardrailsRef.current;
    const bus = busRef.current;
    if (!bus) return;

    const { command, commandId, params = {} } = data;
    const origin = data.origin;
    // A command for this screen is activity: the Android kiosk does not close
    // an idle window that is being told to do something (a move silences the
    // screen while the new item loads). No-op outside the Android WebView.
    reportActivity('command', true);
    // And the page does not update itself before what the command opens is up.
    noteCommand();
    const withOrigin = (payload) => (origin ? { ...payload, origin } : payload);
    const ctl = controlsRef.current;

    // A remote-control press from another device (the phone's D-pad). Delivered exactly
    // like a gamepad press, so an app that works with a TV remote works with the phone.
    // Not "who is playing this": no origin stamp, no screen note. It is a person in the
    // room, so unattended auto-continue limits restart. Acked once delivered. `home`
    // has no key: ScreenActionHandler unwinds it (Back, level by level, to the root).
    if (command === 'input') {
      const payload = params.action === 'navigate' ? { direction: params.direction }
        // A press from another device may close what is open, never the picture a show rests on.
        : params.action === 'home' ? {} : { remote: true };
      const went = deliverPress(bus, { action: params.action, payload }, { __remoteSynthetic: true });
      ctl?.markHumanInput?.();
      logger().sampled?.('commands.input', { action: params.action, direction: params.direction ?? null, went, origin: origin ?? null },
        { maxPerMinute: 30, aggregate: true });
      bus.emit('remote:input-delivered', { commandId, went });
      return;
    }

    // A reading command (turn, goTo, zoom, fit, pan, layout, close) is for the document on the screen. The open
    // reader takes it from the bus and answers `reading:handled`; with no reader open it is refused here. Like a
    // press it is a person in the room: no origin stamp, no screen note.
    if (command === 'reading') {
      ctl?.markHumanInput?.();
      const open = !bus.hasSubscribers || bus.hasSubscribers('reading:command');
      logger().sampled?.('commands.reading', { action: params.action, open, origin: origin ?? null },
        { maxPerMinute: 30, aggregate: true });
      if (!open) {
        bus.emit('command-handler-error', { commandId, code: 'NO_DOCUMENT', error: 'No document is open on this screen' });
        return;
      }
      bus.emit('reading:command', { ...params, commandId });
      return;
    }

    // A control an activity on this page offers. A person steered it, as with a press. Answered through the receiver.
    if (command === 'activity') {
      ctl?.markHumanInput?.();
      logger().info('commands.activity', { action: params.action, activityId: params.activityId, origin: origin ?? null });
      return runActivityControl(params);
    }

    // Show briefly (RQ-PLAY-11): a camera, or a clip asked to be brief, goes
    // OVER what is playing and then returns it — it is not a replace, so it
    // makes no screen note and leaves "started by" alone. Only a screen with
    // the player features attached knows how; any other screen is unchanged.
    if (command === 'queue' && params.op === 'play-now' && ctl?.extension && typeof params.contentId === 'string') {
      const isCamera = params.contentId.startsWith('camera:');
      const mode = resolveBriefMode({ brief: params.brief, briefSeconds: params.briefSeconds, origin, kind: isCamera ? 'camera' : 'clip' });
      if (isCamera || mode.brief) {
        const fromDevice = origin?.kind === 'device';
        const selfOrigin = fromDevice && !!g.device
          && String(origin.id ?? '').replace(/^fleet:/, '') === g.device;
        // Add only protects a programme from another DEVICE's start; a brief
        // is a start. Routines and the screen's own input are exempt.
        if (fromDevice && !selfOrigin && ctl.isAddOnly?.() && ctl.hasPlayback?.()) {
          logger().info('commands.brief-refused-add-only', { commandId, contentId: params.contentId, origin });
          bus.emit('command-handler-error', { commandId, code: 'ADD_ONLY', error: 'This screen is in Add only' });
          return;
        }
        if (fromDevice && !selfOrigin) {
          // A person steered this screen: say so on the screen and in "started by".
          ctl.stampOrigin?.(origin);
          ctl.markHumanInput?.();
          ctl.noteBrief?.(origin);
        }
        logger().info('commands.brief', { commandId, contentId: params.contentId, brief: mode.brief, seconds: mode.seconds, origin: origin ?? null });
        bus.emit('media:brief', withOrigin({
          kind: isCamera ? 'camera' : 'clip',
          contentId: params.contentId,
          ...(isCamera ? { cameraId: params.contentId.slice('camera:'.length) } : {}),
          ...(typeof params.title === 'string' ? { title: params.title } : {}),
          seconds: mode.seconds,
          // A camera that is NOT brief takes the screen: the programme stops.
          replace: isCamera && !mode.brief,
          commandId,
        }));
        return;
      }
    }

    // Provenance + screen notes (RQ-STEER-21). Volume/shader changes are
    // neither "who is playing this" nor note-worthy.
    const isOriginless = command === 'config' && ORIGINLESS_SETTINGS.has(params.setting);
    if (ctl && !isOriginless && command !== 'system' && command !== 'display') {
      if (origin) ctl.stampOrigin(origin);
      // Someone steered this screen: unattended auto-continue limits restart.
      if (origin?.kind === 'device') ctl.markHumanInput?.();
    }

    // The screen's own origin (its fleet id) is local input, not "another
    // device": no Add-only rewrite and no screen note.
    const ownId = g.device;
    const isSelfOrigin = origin?.kind === 'device' && !!ownId
      && String(origin.id ?? '').replace(/^fleet:/, '') === ownId;
    // Add only (RQ-PLAY-10): another DEVICE's Play adds instead of replacing,
    // and the ack says so (appliedAs). Routine and originless starts (HA
    // buttons, triggers, schedules) are exempt — they always play (B5).
    // Nothing loaded → nothing to protect.
    let effectiveParams = params;
    if (ctl?.isAddOnly?.() && command === 'queue' && origin?.kind === 'device' && !isSelfOrigin && ctl.hasPlayback?.()) {
      if (params.op === 'play-now') {
        effectiveParams = { op: 'add', contentId: params.contentId, appliedAs: 'add', requestedOp: 'play-now' };
      } else if (params.op === 'item-action' && (params.kind === 'playNow' || params.kind === 'shuffle')) {
        const { clearRest: _clearRest, ...rest } = params;
        effectiveParams = { ...rest, kind: 'add', appliedAs: 'add', requestedKind: params.kind };
      }
      if (effectiveParams !== params) {
        logger().info('commands.add-only-applied', { commandId, requestedOp: params.op, requestedKind: params.kind ?? null, contentId: params.contentId ?? params.item?.contentId ?? null, origin: origin ?? null });
      }
    }
    if (ctl && effectiveParams === params && !isSelfOrigin) {
      ctl.noteRemoteCommand?.({ command, params, origin, commandId });
    }

    if (command === 'transport') {
      const { action, value } = params;
      logger().info('commands.transport', { commandId, params });
      if (action === 'seekAbs') {
        bus.emit('media:seek-abs', withOrigin({ value, commandId }));
        return;
      }
      if (action === 'goLive') {
        bus.emit('media:go-live', withOrigin({ commandId }));
        return;
      }
      if (action === 'seekRel') {
        bus.emit('media:seek-rel', withOrigin({ value, commandId }));
        return;
      }
      // Playback speed: the playback owner applies it and acks by its outcome
      // (refused for a live stream or an embed).
      if (action === 'rate') {
        bus.emit('media:set-rate', withOrigin({ value, commandId }));
        return;
      }
      // play | pause | stop | skipNext | skipPrev
      bus.emit('media:playback', withOrigin({
        command: action, commandId, ...(action === 'retry' ? { target: value } : {}),
        // The sender's explicit answer to "Keep the music?" on a Stop.
        ...(action === 'stop' && typeof params.keepMusic === 'boolean' ? { keepMusic: params.keepMusic } : {}),
        // A move's pause (the phone's Move): the screen says where it went and goes
        // home once the target starts. A move's stop ends it: the screen lets go
        // of what went along (shared/contracts/media/move.mjs).
        ...(action === 'pause' || action === 'stop' ? pickMoveParams(params) : {}),
      }));
      return;
    }

    if (command === 'queue') {
      logger().info('commands.queue', { commandId, params: effectiveParams });
      bus.emit('media:queue-op', withOrigin({ ...effectiveParams, commandId }));
      return;
    }

    if (command === 'display') {
      logger().info('commands.display', { commandId, params });
      bus.emit('display:content', { id: params.contentId, commandId, ...(params.stay ? { stay: params.stay } : {}), ...(params.silent ? { silent: true } : {}),
        ...(params.page ? { page: params.page } : {}), ...(params.range ? { range: params.range } : {}) });
      return;
    }

    if (command === 'session') {
      const { action, ...rest } = params;
      logger().info('commands.session', { commandId, action, origin: origin ?? null });
      bus.emit('media:session-control', withOrigin({ kind: 'session', action, params: rest, commandId }));
      return;
    }

    if (command === 'config' && SESSION_SETTINGS.has(params.setting)) {
      logger().info('commands.session-config', { commandId, setting: params.setting, value: params.value });
      bus.emit('media:session-control', withOrigin({ kind: 'config', setting: params.setting, value: params.value, commandId }));
      return;
    }

    if (command === 'config') {
      const { setting, value } = params;
      logger().info('commands.config', { commandId, params });
      bus.emit('media:config-set', { setting, value, commandId });
      // Shader and volume are applied via media:config-set (ScreenActionHandler): a shader by the
      // foreground Player, or, with none, by the legacy dimming overlay (display:shader) there.
      // Emitting display:shader here as well stepped the overlay darker on every remote shader.
      return;
    }

    if (command === 'adopt-snapshot') {
      const { snapshot, autoplay } = params;
      logger().info('commands.adopt-snapshot', { commandId, params });
      bus.emit('media:adopt-snapshot', {
        snapshot,
        autoplay: autoplay ?? true,
        commandId,
      });
      return;
    }

    if (command === 'handoff') {
      // The receiving owner/executor is intentionally not installed in F3a.
      // Forward the complete validated envelope so its explicit terminal
      // unsupported result can be correlated without an optimistic receipt.
      logger().info('commands.handoff', { commandId, transferId: params.transferId, op: params.op });
      bus.emit('media:handoff', { ...params, commandId });
      return;
    }

    // A phone's `system` command is answered by what the screen did (remote-control protocol step 7): ok once the
    // action is initiated, UNSUPPORTED when nothing on the screen takes it. Reset and reload answer BEFORE they act
    // (the page may go with them); reload then waits a beat so the answer has left.
    if (command === 'system') {
      const { action } = params;
      logger().info('commands.system', { commandId, params });
      const event = SYSTEM_EVENTS[action];
      if (!event) {
        logger().warn('commands.system-unhandled', { action });
        return { ok: false, code: 'UNSUPPORTED', error: `This screen does not take the system action "${action}"` };
      }
      // A screen with nothing listening for the action cannot take it; a bus that cannot say is believed.
      if (event !== 'reload' && bus.hasSubscribers && !bus.hasSubscribers(event)) {
        return { ok: false, code: 'UNSUPPORTED', error: `This screen has nothing that takes "${action}"` };
      }
      if (action === 'reload') {
        ctx?.ack?.({ ok: true });
        setTimeout(() => { void reloadPage(); }, SYSTEM_RELOAD_DELAY_MS);
        return undefined;
      }
      if (action === 'reset') {
        ctx?.ack?.({ ok: true });
        // The same unwind as a Home press: Back, level by level, to the root view.
        bus.emit('home', { reason: 'reset' });
        return undefined;
      }
      bus.emit(event, {});
      return { ok: true };
    }

    // Unreachable if validation is correct.
    logger().warn('commands.unhandled-kind', { command });
  }, []);

  // Heard on exact topics only, when the screen has commands on: screen:<id> (every command, wake-and-load's load
  // included; the receiver also still takes a command on homeline:<id> for one release, its compatibility shim) and
  // the topic the server says this device's content is configured to go to (`websocket.commandTopics`, if it has one).
  // The handler table is the shared receiver's. Acks and presence are CommandAckPublisher's.
  const handlers = useMemo(() => screenHandlerTable(handleMessage), [handleMessage]);
  const deviceId = wsConfig?.guardrails?.device ?? null;
  const configured = wsConfig?.commandTopics;
  const topicKey = (Array.isArray(configured) ? configured : [])
    .filter((t) => typeof t === 'string' && t.length > 0).join('|');
  const topics = useMemo(() => (topicKey ? topicKey.split('|') : []), [topicKey]);
  useDeviceCommandReceiver({
    deviceId,
    handlers,
    enabled,
    topics,
    announce: false,
    dedupe: false,
    accept,
  });
}
