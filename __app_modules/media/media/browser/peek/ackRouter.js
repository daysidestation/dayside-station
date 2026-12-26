// frontend/src/modules/Media/peek/ackRouter.js
// Correlates remote commands with device acks: one registry keyed by
// commandId, fed by an exact device-ack subscription for each pending
// command (PeekProvider owns the topic subscription). Commands resolve on
// ack, reject on timeout. Acks may arrive before or after the HTTP response;
// both orderings work because registration happens before the HTTP call.
import { TIMING } from "../constants.js";
import mediaLog from "../logging/mediaLog.js";
import { validateHandoffCommandAck } from '@shared-contracts/media/handoff.mjs';

export function createAckRouter({
  timing = TIMING,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  nowFn = () => Date.now(),
  subscribeForDevice = null,
} = {}) {
  const pending = new Map(); // commandId -> { resolve, reject, timer, action, deviceId, startedAt, unsubscribe }

  const cleanup = (commandId, entry) => {
    clearTimeoutFn(entry.timer);
    pending.delete(commandId);
    const unsubscribe = entry.unsubscribe;
    entry.unsubscribe = null;
    unsubscribe?.();
  };

  const router = {
    register(commandId, { action = null, deviceId = null, handoffCommand = null } = {}) {
      if (pending.has(commandId)) return Promise.reject(new Error(`ack-duplicate:${commandId}`));
      return new Promise((resolve, reject) => {
        const timer = setTimeoutFn(() => {
          cleanup(commandId, entry);
          reject(new Error(`ack-timeout:${commandId}`));
        }, timing.ACK_TIMEOUT_MS);
        const entry = { resolve, reject, timer, action, deviceId, handoffCommand, startedAt: nowFn(), unsubscribe: null };
        pending.set(commandId, entry);
        if (typeof deviceId === 'string' && deviceId && subscribeForDevice) {
          try {
            const unsubscribe = subscribeForDevice(deviceId, ack => {
              if (ack?.commandId === commandId && pending.get(commandId) === entry) router.resolve(ack);
            });
            if (pending.get(commandId) === entry) entry.unsubscribe = unsubscribe;
            else unsubscribe?.();
          } catch (error) {
            cleanup(commandId, entry);
            reject(error);
          }
        }
      });
    },

    /** Feed a CommandAck (§9.8). Unknown commandIds are ignored. */
    resolve(ack) {
      const { commandId, ok, error } = ack ?? {};
      const entry = pending.get(commandId);
      if (!entry) return false;
      if (entry.handoffCommand && ack?.deviceId !== entry.deviceId) return false;
      if (entry.deviceId && ack?.deviceId != null && ack.deviceId !== entry.deviceId) return false;
      if (entry.handoffCommand && !validateHandoffCommandAck(entry.handoffCommand, ack, { target: { kind: 'device', id: entry.deviceId } }).valid) return false;
      cleanup(commandId, entry);
      mediaLog.peekCommandAck({
        deviceId: entry.deviceId,
        action: entry.action,
        ok: !!ok,
        elapsedMs: nowFn() - entry.startedAt,
      });
      if (entry.handoffCommand) entry.resolve({ ...ack });
      // `appliedAt` (the screen's clock) stamps an intent: a report the screen
      // published before it can neither close nor contradict it (peek/intent.js).
      else if (ok) entry.resolve(ack?.appliedAt ? { ok: true, appliedAt: ack.appliedAt } : { ok: true });
      // The screen's reason code (e.g. UNKNOWN_TRACK) rides on the error, so
      // a control's words can say why it was refused.
      else entry.reject(Object.assign(new Error(error ?? 'ack-error'), typeof ack?.code === 'string' && ack.code ? { code: ack.code } : {}));
      return true;
    },

    pendingCount: () => pending.size,

    dispose() {
      for (const [commandId, entry] of pending) {
        cleanup(commandId, entry);
        entry.reject(new Error('ack-router-disposed'));
      }
    },
  };
  return router;
}

export default createAckRouter;
