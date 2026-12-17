import { isNotificationActionHandler } from '../ports/INotificationActionHandler.mjs';

/**
 * A press on a notification action (a button, a quick reply), from the Android
 * app or relayed by Home Assistant, handed to the app that owns that action id.
 *
 * The device auth decides first, and a press it refuses never reaches a handler:
 * a press needs a proof by the pressing device's confirmed key (device trust).
 * What the proof must cover is the owning handler's to say (`requiredProof`):
 * an approval press signs an `approval:decide` statement about its request over
 * the decision it carries, with the biometric key on a high tier. A handler that
 * says nothing gets the generic `notification:press` proof over the action id and
 * reply. The handler gets the proven `actor` (deviceId, userId, keyId, biometric)
 * and the signed `decision` on the press.
 */
export class RespondToNotificationAction {
  #handlers;
  #logger;
  #deviceAuth;

  constructor({ handlers = [], deviceAuth = null, logger } = {}) {
    this.#deviceAuth = deviceAuth;
    this.#handlers = [];
    this.#logger = logger;
    handlers.forEach(h => this.register(h));
  }

  /** Apps register at composition, after this use case exists. */
  register(handler) {
    if (!isNotificationActionHandler(handler)) throw new Error('RespondToNotificationAction: not an action handler (needs matches and handle)');
    this.#handlers.push(handler);
  }

  get requiresDeviceProof() { return typeof this.#deviceAuth?.allowPress === 'function'; }

  async execute({ notificationId, actionId, reply = null, username = null, deviceId = null, proof = null, decision = null }) {
    const press = { notificationId, actionId, reply, username, decision };
    const handler = this.#handlers.find(h => h.matches(actionId));
    if (!handler) {
      this.#logger?.warn?.('notification.action.unknown', { notificationId, actionId, username });
      return { ok: false, code: 'ACTION_UNKNOWN' };
    }
    if (this.#deviceAuth) {
      const requirement = typeof handler.requiredProof === 'function' ? await handler.requiredProof(press) : null;
      const verdict = await this.#deviceAuth.allowPress({ ...press, deviceId, proof }, requirement);
      if (!verdict?.ok) {
        this.#logger?.warn?.('notification.action.unauthorized', { notificationId, actionId, username, deviceId, reason: verdict?.code ?? null });
        // A device key where the type needs the fingerprint: the press is well formed
        // and the device known; it is the decision that cannot stand.
        if (verdict?.code === 'KEY_PURPOSE' && requirement?.needs === 'biometric') return { ok: false, code: 'BIOMETRIC_REQUIRED' };
        return { ok: false, code: 'DEVICE_UNAUTHORIZED', reason: verdict?.code ?? null };
      }
      press.actor = verdict.actor;
    }
    this.#logger?.info?.('notification.action.received', { notificationId, actionId, username, hasReply: !!reply });
    const result = await handler.handle(press);
    this.#logger?.info?.('notification.action.handled', { notificationId, actionId, ok: !!result?.ok, code: result?.code ?? null });
    return result?.ok ? { ok: true } : { ok: false, code: result?.code || 'ACTION_REFUSED' };
  }
}
