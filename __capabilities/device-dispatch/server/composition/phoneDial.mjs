/**
 * Connects each phone reader that declares `listen` to the trigger dispatcher.
 * @module composition/phoneDial
 */
import { PhoneDialAdapter } from '#adapters/hardware/phone-dial/PhoneDialAdapter.mjs';

const WAKE_PHASES = { confirmed: 'started', failed: 'failed', timeout: 'timeout', cancelled: 'failed' };

/**
 * The indicator phase a screen's wake-and-load progress event stands for, or
 * null. `playback` reports a start; `queue` is what a screen reports when it
 * lined the item up (an Add) instead of starting it, and queued counts as
 * accepted. Every other step is not a playback result.
 */
export function phoneProgressPhase(event) {
  if (event?.step !== 'playback' && event?.step !== 'queue') return null;
  return Object.hasOwn(WAKE_PHASES, event.status) ? WAKE_PHASES[event.status] : null;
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
