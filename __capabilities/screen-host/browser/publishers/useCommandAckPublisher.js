import { useEffect, useRef } from 'react';
import { SCREEN_COMMAND_CAPABILITIES } from '../commands/screenCapabilities.js';
import { createAckSender, announcePresence } from '../commands/DeviceCommandReceiver.jsx';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

let _logger;
function logger() {
  if (!_logger) _logger = getLogger().child({ component: 'CommandAckPublisher' });
  return _logger;
}

/**
 * Events emitted by `useScreenCommands` that carry a `commandId` correlator.
 * We listen for these on the ActionBus and ack them as "received by handler".
 */
// `media:adopt-snapshot` is deliberately absent: a move is acked by its outcome
// (media:session-control-applied / command-handler-error from ScreenActionHandler),
// so a failed adopt reaches the mover at once instead of after the 45 s window.
const ACKED_COMMAND_EVENTS = Object.freeze([
  'media:playback',
  'media:seek-abs',
  'media:go-live',
  'media:seek-rel',
  'media:queue-op',
  'media:config-set',
  'escape',
  'display:sleep',
  'display:wake',
  // An `input` press (a phone's D-pad), emitted once it reached the bus or a keydown.
  'remote:input-delivered',
]);

// Queue ops acked the moment they reach the bus (the owner swap/on-deck push
// has no outcome event yet). Everything else waits for media:queue-op-applied
// or command-handler-error.
const RECEIPT_ACKED_QUEUE_OPS = new Set(['play-now', 'play-next']);
// Queue ops whose success arrives as media:queue-op-applied.
const OUTCOME_ACKED_QUEUE_OPS = new Set(['add', 'item-action', 'undo', 'reorder', 'clear', 'remove']);

const ERROR_EVENT = 'command-handler-error';


/**
 * useCommandAckPublisher - emits CommandAck (§6.3) for every dispatched
 * command envelope reaching the ActionBus.
 *
 * v1 contract: an ack is sent the moment a command-dispatch event with a
 * `commandId` is emitted on the ActionBus (i.e. "the command reached a
 * handler"). Downstream handlers do not yet report their own success/failure;
 * Retry instead waits for media:playback-applied (owner admission), and
 * handlers that explicitly fail can emit `command-handler-error` with
 * `{ commandId, error, code? }` to produce an `ok: false` ack.
 *
 * Each commandId is acked at most once within a 60s rolling window to keep
 * the channel quiet if the same event is re-emitted on the bus.
 *
 * Future work (out of scope): handlers emit explicit acks after actually
 * applying state changes, replacing this dispatch-time optimism.
 *
 * @param {object} opts
 * @param {string} opts.deviceId   - Required; hook is a no-op when falsy.
 * @param {object} opts.actionBus  - ActionBus with `.subscribe(action, handler)`.
 */
// Config settings acked by their outcome rather than on receipt (see successHandler).
const OUTCOME_ACKED_SETTINGS = new Set(['shuffle', 'repeat', 'volume', 'mix', 'fit', 'fullscreen', 'shader']);

export function useCommandAckPublisher({ deviceId, actionBus, handoffExecutor = null, capabilities = SCREEN_COMMAND_CAPABILITIES } = {}) {
  const deviceIdRef = useRef(deviceId);
  deviceIdRef.current = deviceId;
  const busRef = useRef(actionBus);
  busRef.current = actionBus;

  useEffect(() => {
    if (!deviceId) return undefined;
    const bus = busRef.current;
    if (!bus || typeof bus.subscribe !== 'function') return undefined;

    // The receiver's own ack sender: one answer per commandId in a 60 s window, the frame built by the contract.
    const sender = createAckSender({ deviceId: deviceIdRef.current });
    const publishAck = ({ commandId, ok, error, code, handoff, appliedAs, requestedOp }) => {
      sender.ack(commandId, { ok, error, code, handoff, appliedAs, requestedOp });
    };

    const successHandler = (payload) => {
      const commandId = payload?.commandId;
      if (!commandId) return;
      // Retry is acknowledged only after the guarded owner admission result.
      if (payload?.command?.toLowerCase() === 'retry') return;
      // Add requires a durable queue-owner mutation. Its receipt event is not
      // success; ScreenActionHandler emits media:queue-op-applied only after the
      // owning Player exposes the appended item in its post-mutation snapshot.
      // Only play-now / play-next are still acked on receipt; every other queue op
      // (add, item actions, reorder, clear, remove, and any op the screen cannot
      // apply) is acked by its outcome, so a dropped op is never reported applied.
      if (payload?.op !== undefined && !RECEIPT_ACKED_QUEUE_OPS.has(payload.op)) return;
      // Shuffle/repeat/volume/mix/fit/fullscreen/shader are acked by their outcome (ScreenActionHandler.handleMediaConfigSet),
      // so a bad value, a missing owner or a setting the screen does not have reaches the Remote.
      if (payload?.setting && OUTCOME_ACKED_SETTINGS.has(payload.setting)) return;
      publishAck({ commandId, ok: true });
    };

    const queueOpAppliedHandler = (payload) => {
      if (!OUTCOME_ACKED_QUEUE_OPS.has(payload?.op)) return;
      // Add only (RQ-PLAY-10) rewrote a Play into an Add — the ack says so.
      publishAck({
        commandId: payload?.commandId, ok: true,
        ...(payload?.appliedAs ? { appliedAs: payload.appliedAs } : {}),
        ...(payload?.requestedOp ? { requestedOp: payload.requestedOp } : {}),
      });
    };

    // Session controls (sleep timer, put-back, countdown, session flags) are
    // acked by their outcome, emitted by ScreenSessionControlsHost.
    const sessionControlAppliedHandler = (payload) => {
      // Show briefly (RQ-PLAY-11) answers a play with `appliedAs: "brief"`.
      publishAck({ commandId: payload?.commandId, ok: true, ...(payload?.appliedAs ? { appliedAs: payload.appliedAs } : {}) });
    };

    const errorHandler = (payload) => {
      const commandId = payload?.commandId;
      if (!commandId) return;
      publishAck({
        commandId,
        ok: false,
        error: payload?.error != null ? String(payload.error) : undefined,
        code: payload?.code,
      });
    };

    // Receipt-time success is specifically unsafe for handoff: no F3a owner
    // executor exists to prove capture/start/stop. Return an explicit typed
    // terminal failure and leave every owner untouched.
    const handoffUnsupportedHandler = async (payload) => {
      const commandId = payload?.commandId;
      const transferId = payload?.transferId;
      if (!commandId || !transferId) return;
      if (handoffExecutor?.execute) {
        const { commandId: _commandId, ...params } = payload;
        try {
          const result = await handoffExecutor.execute({ commandId, params });
          publishAck({
            commandId,
            ok: result?.ok === true,
            error: result?.error,
            code: result?.code ?? result?.handoff?.code,
            handoff: result?.handoff,
          });
        } catch (err) {
          publishAck({ commandId, ok: false, error: String(err?.message ?? err) });
        }
        return;
      }
      publishAck({
        commandId, ok: false, code: 'HANDOFF_UNSUPPORTED', error: 'Handoff executor unavailable',
        handoff: { transferId, phase: 'failed', code: 'HANDOFF_UNSUPPORTED' },
      });
    };

    const unsubs = [];
    for (const evt of ACKED_COMMAND_EVENTS) {
      unsubs.push(bus.subscribe(evt, successHandler));
    }
    unsubs.push(bus.subscribe('display:applied', successHandler));
    unsubs.push(bus.subscribe('media:playback-applied', payload => {
      if (payload?.command === 'retry') publishAck({ ...payload, ok: payload.ok === true });
    }));
    unsubs.push(bus.subscribe('media:queue-op-applied', queueOpAppliedHandler));
    unsubs.push(bus.subscribe('media:session-control-applied', sessionControlAppliedHandler));
    unsubs.push(bus.subscribe('media:handoff', handoffUnsupportedHandler));
    unsubs.push(bus.subscribe(ERROR_EVENT, errorHandler));

    // Says a handler is here, with what it takes (the server refuses the rest at once, a phone draws only these);
    // the offline frame names nothing.
    const stopPresence = announcePresence({ deviceId, getCapabilities: () => capabilities ?? null });

    logger().info('mounted', { deviceId });

    return () => {
      stopPresence();
      for (const u of unsubs) {
        try { u?.(); } catch (err) {
          logger().warn('unsubscribe-failed', { error: String(err?.message ?? err) });
        }
      }
      sender.clear();
      logger().info('unmounted', { deviceId });
    };
  }, [deviceId, handoffExecutor, capabilities]);
}

export default useCommandAckPublisher;
