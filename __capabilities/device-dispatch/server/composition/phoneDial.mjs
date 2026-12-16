/**
 * Connects each phone reader that declares `listen` to the trigger dispatcher.
 * @module composition/phoneDial
 */
import { PhoneDialAdapter } from '#adapters/hardware/phone-dial/PhoneDialAdapter.mjs';

const WAKE_PHASES = { confirmed: 'started', failed: 'failed', timeout: 'timeout', cancelled: 'failed' };

/**
 * The indicator phase a screen's wake-and-load progress event stands for, or
 * null. `playback` reports a start. `queue` is the step a screen's watchdog
 * uses for an Add; a phone dial (automation origin) is never turned into one
 * today, so this is defence: a confirmed queue is a confirmed acceptance.
 * Every other step is not a playback result.
 */
export function phoneProgressPhase(event) {
  if (event?.step !== 'playback' && event?.step !== 'queue') return null;
  return Object.hasOwn(WAKE_PHASES, event.status) ? WAKE_PHASES[event.status] : null;
}

/**
 * The indicator reports in a `playback-hub:status` payload: one
 * `{ target, dispatchId, phase }` per speaker slot that carries a dispatch
 * phase. `targetPrefix` turns a lane colour into its device ID.
 */
export function phoneHubProgress(data, targetPrefix) {
  const out = [];
  for (const slot of Array.isArray(data?.devices) ? data.devices : []) {
    if (slot?.color && slot.dispatchId && slot.dispatchPhase) {
      out.push({ target: targetPrefix + slot.color, dispatchId: slot.dispatchId, phase: slot.dispatchPhase });
    }
  }
  return out;
}

export function startPhoneDialInputs({ triggerConfig, triggerDispatchService, onActivity, phoneFeedback, logger = console,
  createAdapter = (options) => new PhoneDialAdapter(options) }) {
  const notifyFeedback = (method, ...args) => {
    try {
      phoneFeedback?.[method](...args);
    } catch (error) {
      logger.warn?.('phone.feedback.observer_failed', { method, error: error?.message ?? String(error) });
    }
  };
  return Object.entries(triggerConfig?.phone?.locations || {})
    .filter(([, reader]) => reader.listen)
    .map(([location, reader]) => {
      const adapter = createAdapter({
        ...reader.listen,
        logger,
        onActivity: (activity) => {
          notifyFeedback('handleActivity', location, activity);
          return onActivity?.(location, activity);
        },
        onCode: async (code, submission) => {
          if (!submission) return triggerDispatchService.handleTrigger(location, 'phone', code);
          const sessionId = submission.sessionId;
          const options = { phoneDialId: sessionId };
          if (phoneFeedback) {
            options.onPhoneResolved = (resolved) => notifyFeedback('handleResolved', location, sessionId, resolved);
            options.onPhoneContentFound = (found) => notifyFeedback('handleContentFound', location, sessionId, found);
          }
          try {
            const result = await triggerDispatchService.handleTrigger(location, 'phone', code, options);
            notifyFeedback('handleOutcome', location, sessionId, result);
            return result;
          } catch (error) {
            notifyFeedback('handleOutcome', location, sessionId, { ok: false, code: 'DISPATCH_FAILED' });
            throw error;
          }
        },
      });
      adapter.start();
      return adapter;
    });
}
