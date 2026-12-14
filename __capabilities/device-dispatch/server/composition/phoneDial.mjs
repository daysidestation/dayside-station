/**
 * Connects each phone reader that declares `listen` to the trigger dispatcher.
 * @module composition/phoneDial
 */
import { PhoneDialAdapter } from '#adapters/hardware/phone-dial/PhoneDialAdapter.mjs';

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
