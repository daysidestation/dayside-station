/**
 * NotificationServiceApprovalNotifier: IApprovalNotifier over the backend's
 * notification service, its Android push dismissal and the event bus, all
 * injected by the composition root.
 *
 * One card per approver device (`recipient.deviceId`), because each carries that
 * device's own nonce. `deliveryRequired: 'push-android'`: an approval rides the
 * DaysideStation app only, never Home Assistant, whose press could not carry a
 * device proof. The card is `category: approval`, `urgency: critical` (do-not-disturb
 * hours do not hold it), tag `approval-<requestId>` (a resend replaces it), with
 * the type's attention, a view (title, who asks for what, a countdown to the
 * expiry, the actions) and the action ids of the approvals contract.
 *
 * The outcome goes to the requester on bus topic `approvals`.
 *
 * @module approvals/adapters/NotificationServiceApprovalNotifier
 */
import { IApprovalNotifier } from '../application/ports/IApprovalNotifier.mjs';
import { approvalActionId, approvalTag } from '../domain/ApprovalActions.mjs';

export const APPROVALS_TOPIC = 'approvals';
const iso = (ms) => new Date(ms).toISOString();

/** The card's actions: Approve, each preset, the terms sheet when it offers anything, Deny. */
export function approvalActions(request, type) {
  const unlock = type.requiresUnlock;
  const actions = [{ id: approvalActionId(request.id, 'default'), kind: 'button', label: 'Approve', requiresUnlock: unlock }];
  for (const preset of type.conditions.presets) {
    actions.push({ id: approvalActionId(request.id, 'preset', preset.id), kind: 'button', label: preset.label, requiresUnlock: unlock });
  }
  if (type.conditions.custom.length) {
    actions.push({ id: approvalActionId(request.id, 'custom'), kind: 'button', label: 'Other terms', requiresUnlock: unlock });
  }
  actions.push({
    id: approvalActionId(request.id, 'deny'), kind: type.denyMessage === 'off' ? 'button' : 'reply', label: 'Deny',
    requiresUnlock: unlock, destructive: true,
    ...(type.denyMessage === 'off' ? {} : { replyPlaceholder: type.denyMessage === 'required' ? 'Message' : 'Message (optional)' }),
  });
  return actions;
}

/** What the phone needs to sign and to draw the terms sheet. */
export function approvalPrompt(request, type, challenge) {
  const custom = type.conditions.custom.filter((field) => field !== 'scope' || request.item);
  return {
    requestId: request.id,
    tier: type.tier,
    nonceId: challenge.id,
    nonce: challenge.nonce,
    requiresUnlock: type.requiresUnlock,
    defaultTerms: type.conditions.defaultTerms,
    presets: type.conditions.presets.map((p) => ({ id: p.id, label: p.label, terms: p.terms })),
    custom,
    minutes: type.conditions.minutes,
    item: request.item,
    denyMessage: type.denyMessage,
    expiresAt: iso(request.expiresAt),
  };
}

export class NotificationServiceApprovalNotifier extends IApprovalNotifier {
  #send; #dismiss; #broadcast; #logger;

  /**
   * @param {Object} deps
   * @param {(intent: Object) => Promise<Array<{delivered?: boolean, channel?: string}>>} deps.send - NotificationService.send
   * @param {(input: {username: string, tag: string}) => unknown} deps.dismiss - the Android push's `push.dismiss`
   * @param {(topic: string, payload: Object) => unknown} deps.broadcast - the event bus
   * @param {Object} [deps.logger]
   */
  constructor({ send, dismiss, broadcast, logger = null }) {
    super();
    if (typeof send !== 'function' || typeof dismiss !== 'function' || typeof broadcast !== 'function') {
      throw new TypeError('NotificationServiceApprovalNotifier requires send, dismiss and broadcast');
    }
    this.#send = send; this.#dismiss = dismiss; this.#broadcast = broadcast; this.#logger = logger;
  }

  async notifyApprover({ request, type, userId, deviceId, challenge, subjectName }) {
    // A self-approved request with an item (a parent asked on their own phone,
    // "Unlock Games for Sam on the piano") says exactly that: nobody is "asking" them.
    const asking = type.selfApproval && request.item
      ? request.item.label
      : `${subjectName} is asking to ${type.label}${request.item ? `: ${request.item.label}` : ''}`;
    const body = request.note ? `${asking}. "${request.note}"` : asking;
    const results = await this.#send({
      title: 'Approval request',
      body,
      category: 'approval',
      urgency: 'critical',
      recipient: { username: userId, deviceId },
      presentation: { tag: approvalTag(request.id), importance: 'high', channel: 'approvals' },
      attention: { ...type.attention },
      view: {
        blocks: [
          { type: 'title', text: 'Approval request' },
          { type: 'body', text: body },
          { type: 'countdown', until: iso(request.expiresAt), label: 'Answer by' },
          { type: 'actions' },
        ],
      },
      actions: approvalActions(request, type),
      approval: approvalPrompt(request, type, challenge),
      dedupeKey: `approval:${request.id}:${deviceId}:${challenge.id}`,
      metadata: { username: userId, deliveryRequired: 'push-android', source: 'approvals', requestId: request.id },
    });
    const delivered = (results ?? []).some((r) => r?.delivered === true);
    return { delivered, transport: delivered ? (results.find((r) => r?.delivered)?.channel ?? null) : null };
  }

  async dismiss({ userId, requestId }) {
    await this.#dismiss({ username: userId, tag: approvalTag(requestId) });
  }

  announce(outcome) {
    try {
      this.#broadcast(APPROVALS_TOPIC, {
        requestId: outcome.requestId, type: outcome.typeId, subjectId: outcome.subjectId, deviceId: outcome.deviceId,
        status: outcome.status, terms: outcome.terms ?? null,
        validUntil: outcome.validUntil == null ? null : iso(outcome.validUntil), message: outcome.message ?? null,
      });
    } catch (error) {
      this.#logger?.warn?.('approvals.announce-failed', { requestId: outcome.requestId, error: error.message });
    }
  }
}

export default NotificationServiceApprovalNotifier;
