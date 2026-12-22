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
 * What this publisher still answers on ARRIVAL. Remote-control protocol step 7 removed the rest: a command is
 * answered by what its handler did, so only these remain, each with the reason nothing better exists:
 *   - `media:queue-op` play-now / play-next: the item resolves for seconds (a YouTube id takes ~5 s) and wake-and-load
 *     waits 4 s for this answer before it falls back to loading the page, so the answer is "the Player took it".
 *     A refusal that comes later (CONTENT_RESOLVE_FAILED) is logged and shown on the screen, but the sender has
 *     already been answered. Still to do: report the resolve outcome once wake-and-load can wait that long.
 *   - `media:config-set` has none left: every setting answers by outcome or is refused (UNSUPPORTED).
 *   - `display:applied`: the widget's own mount.
 * Answered by OUTCOME instead (ScreenActionHandler / the Player emit the result): transport, seek, go-live and skip
 * (`media:playback-applied`, from the owner's own result), every other queue op, config, session controls, moves,
 * and a remote input press (`remote:input-delivered`, refused when it reached nothing).
 * The `escape`, `display:sleep` and `display:wake` entries are gone: nothing ever emitted them with a commandId.
 */
const ACKED_COMMAND_EVENTS = Object.freeze([
  'media:queue-op',
  'display:applied',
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
 * Contract (step 7): the handler's RESULT is the ack. A command is answered when the handler that ran it says what it
 * did (`media:playback-applied`, `media:queue-op-applied`, `media:session-control-applied`, `display:applied`) or
 * refuses it (`command-handler-error` with `{ commandId, error, code? }` produces an `ok: false` ack). The few receipt
 * acks left are listed at ACKED_COMMAND_EVENTS, each with its reason.
 *
 * Each commandId is acked at most once within a 60s rolling window to keep
 * the channel quiet if the same event is re-emitted on the bus.
 *
 * @param {object} opts
 * @param {string} opts.deviceId   - Required; hook is a no-op when falsy.
 * @param {object} opts.actionBus  - ActionBus with `.subscribe(action, handler)`.
 */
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
      // Add requires a durable queue-owner mutation. Its receipt event is not
      // success; ScreenActionHandler emits media:queue-op-applied only after the
      // owning Player exposes the appended item in its post-mutation snapshot.
      // Only play-now / play-next are still acked on receipt; every other queue op
      // (add, item actions, reorder, clear, remove, and any op the screen cannot
      // apply) is acked by its outcome, so a dropped op is never reported applied.
      if (payload?.op !== undefined && !RECEIPT_ACKED_QUEUE_OPS.has(payload.op)) return;
      publishAck({ commandId, ok: true });
    };

    // A remote input press, answered by where it went: delivered to a subscriber or as a key is delivered; a press
    // that reached no handler at all (nothing subscribed, no key to press) is refused, never acked.
    const inputDeliveredHandler = (payload) => {
      const commandId = payload?.commandId;
      if (!commandId) return;
      if (payload?.went === 'none') {
        publishAck({ commandId, ok: false, code: 'INPUT_NOT_HANDLED', error: 'Nothing on the screen took the press' });
        return;
      }
      publishAck({ commandId, ok: true });
    };

    // Transport, seek, go-live, skip and retry: the playback owner's result (or the screen's refusal), from
    // ScreenActionHandler.
    const playbackAppliedHandler = (payload) => {
      const commandId = payload?.commandId;
      if (!commandId) return;
      publishAck({
        commandId, ok: payload.ok === true,
        ...(payload.error != null ? { error: String(payload.error) } : {}),
        ...(payload.code != null ? { code: payload.code } : {}),
      });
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
    unsubs.push(bus.subscribe('media:playback-applied', playbackAppliedHandler));
    unsubs.push(bus.subscribe('remote:input-delivered', inputDeliveredHandler));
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
