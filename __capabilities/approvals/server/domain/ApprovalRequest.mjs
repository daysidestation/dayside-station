/**
 * ApprovalRequest: one ask, from a requester device, for a subject, answered by
 * approvers. The aggregate of the approvals workflow.
 *
 *   pending ──decide──▶ granted | denied
 *      │
 *      ├──expire──────▶ expired (on_expiry deny) | granted (on_expiry approve)
 *      └──withdraw────▶ withdrawn
 *
 * - An approver may decide only once they were asked (`notified`), only once, and
 *   only while the request is pending and unexpired.
 * - A high-tier type needs an approval signed by the biometric key. A deny is a
 *   dismissal and grants nothing: the device key is enough on any tier.
 * - Plain Approve grants the type's default terms; a preset its own terms; the
 *   terms sheet anything the conditions allow. A deny may carry a message, as the
 *   type's `deny_message` mode says.
 * - With quorum above one, each approval waits for the rest; the grant's terms
 *   are the approvals' shortest.
 * - A granted request's grant ends at `validUntil`; `grantEnded` records that the
 *   end has been published.
 *
 * Immutable: every transition answers a new request. Times are epoch ms.
 *
 * @module approvals/domain/ApprovalRequest
 */
import { ApprovalError } from './ApprovalError.mjs';
import {
  assertCustomTermsAllowed, normalizeTerms, sameTerms, validUntilOf,
} from './ApprovalTerms.mjs';

export const REQUEST_STATUSES = Object.freeze(['pending', 'granted', 'denied', 'expired', 'withdrawn']);
export const DECISION_VIAS = Object.freeze(['default', 'preset', 'custom', 'deny']);
export const MAX_MESSAGE_LENGTH = 200;
export const MAX_NOTE_LENGTH = 200;

const REQUEST_ID = /^apr-[a-z0-9]{8,32}$/;
const LINE = /^[^\n\r]{1,200}$/;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;

/** A request id as the action ids carry it: `apr-` and lower-case letters and digits, no underscore. */
export function isRequestId(value) {
  return typeof value === 'string' && REQUEST_ID.test(value);
}

function item(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value) || typeof value.contentId !== 'string' || !LINE.test(value.contentId)
    || typeof value.label !== 'string' || !LINE.test(value.label)) {
    throw new ApprovalError('ITEM_INVALID', 'item must be {contentId, label}');
  }
  return Object.freeze({ contentId: value.contentId, label: value.label });
}

function text(value, max, code) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || CONTROL.test(value)) throw new ApprovalError(code, 'text has control characters');
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) throw new ApprovalError(code, `text is longer than ${max}`);
  return trimmed;
}

const moment = value => Number.isSafeInteger(value) && value >= 0;

/** Whether the workflow could have produced this record for this request type. */
export function assertRequestState(props, type) {
  const refuse = why => { throw new ApprovalError('STATE_INVALID', why); };
  if (!isRequestId(props?.id) || !REQUEST_STATUSES.includes(props.status)) refuse('the id or the status is unknown');
  if (!type) refuse('the request type is not configured');
  if (!type.subjects.includes(props.subjectId) || !type.requesters.includes(props.deviceId)) refuse('the subject or the device may not use this type');
  if (!moment(props.raisedAt) || !moment(props.expiresAt) || props.expiresAt <= props.raisedAt) refuse('a request expires after it is raised');
  const approvals = (props.decisions ?? []).filter(decision => decision.via !== 'deny');
  if (!(props.decisions ?? []).every(decision => DECISION_VIAS.includes(decision.via))) refuse('a decision has an unknown form');
  const closed = props.closedAt != null;
  if (props.status === 'pending' ? closed : !moment(props.closedAt) || props.closedAt < props.raisedAt) refuse('only a closed request has a closing time');
  if (props.status === 'granted') {
    if (!props.terms || !moment(props.validUntil) || props.validUntil <= props.raisedAt) refuse('a grant needs terms and an end');
    if (!approvals.length && type.onExpiry !== 'approve') refuse('a grant needs an approval');
  } else if (props.validUntil != null || props.grantEnded === true) refuse('only a grant has an end');
  if (props.status === 'denied' && approvals.length === (props.decisions ?? []).length) refuse('a denial needs a decision');
}

export class ApprovalRequest {
  /** Use raise() or restore(). */
  constructor(props) {
    if (!isRequestId(props.id)) throw new ApprovalError('REQUEST_INVALID', 'request id is invalid');
    if (!REQUEST_STATUSES.includes(props.status)) throw new ApprovalError('REQUEST_INVALID', 'request status is invalid');
    this.id = props.id;
    this.typeId = props.typeId;
    this.subjectId = props.subjectId;
    this.deviceId = props.deviceId;
    this.item = props.item ?? null;
    this.note = props.note ?? null;
    this.status = props.status;
    this.raisedAt = props.raisedAt;
    this.expiresAt = props.expiresAt;
    this.notified = Object.freeze((props.notified ?? []).map((n) => Object.freeze({ ...n })));
    this.decisions = Object.freeze((props.decisions ?? []).map((d) => Object.freeze({ ...d, terms: d.terms ? Object.freeze({ ...d.terms }) : null })));
    this.terms = props.terms ? Object.freeze({ ...props.terms }) : null;
    this.validUntil = props.validUntil ?? null;
    this.message = props.message ?? null;
    this.closedAt = props.closedAt ?? null;
    this.grantEnded = props.grantEnded === true;
    Object.freeze(this);
  }

  /** A request as a store recorded it. */
  static restore(props) {
    return new ApprovalRequest(props);
  }

  /**
   * @param {{id: string, type: import('./RequestType.mjs').RequestType, subjectId: string, deviceId: string,
   *   item?: {contentId: string, label: string}|null, note?: string|null, nowMs: number}} input
   */
  static raise({ id, type, subjectId, deviceId, item: rawItem = null, note = null, nowMs }) {
    if (!type.subjects.includes(subjectId)) throw new ApprovalError('SUBJECT_NOT_ALLOWED', `${subjectId} is not a subject of ${type.id}`);
    if (!type.requesters.includes(deviceId)) throw new ApprovalError('REQUESTER_NOT_ALLOWED', `${deviceId} may not raise ${type.id}`);
    return new ApprovalRequest({
      id, typeId: type.id, subjectId, deviceId, item: item(rawItem), note: text(note, MAX_NOTE_LENGTH, 'NOTE_INVALID'),
      status: 'pending', raisedAt: nowMs, expiresAt: nowMs + type.expiresAfterMs,
    });
  }

  #with(changes) {
    return new ApprovalRequest({ ...this, ...changes });
  }

  get open() { return this.status === 'pending'; }

  /** Granted and the grant has not ended by nowMs. */
  grantLive(nowMs) {
    return this.status === 'granted' && this.validUntil != null && this.validUntil > nowMs && !this.grantEnded;
  }

  /** The approvers to ask now who have not been asked yet. */
  dueApprovers(type, nowMs) {
    if (!this.open) return [];
    const asked = new Set(this.notified.map((n) => n.userId));
    return type.ruleFor(this.subjectId).dueAt(this.raisedAt, nowMs).filter((userId) => !asked.has(userId));
  }

  /** Records that these approvers were asked (`delivered`: a device took the card). */
  markNotified(entries, nowMs) {
    const byUser = new Map(this.notified.map((n) => [n.userId, n]));
    for (const { userId, delivered } of entries) {
      const previous = byUser.get(userId);
      byUser.set(userId, { userId, at: previous?.at ?? nowMs, delivered: !!delivered || !!previous?.delivered, attempts: (previous?.attempts ?? 0) + 1 });
    }
    return this.#with({ notified: [...byUser.values()] });
  }

  /**
   * An approver's decision. `via` says which button: `default` (plain Approve),
   * `preset` (with `presetId`), `custom` (the terms sheet) or `deny`.
   *
   * @param {Object} input
   * @param {import('./RequestType.mjs').RequestType} input.type
   * @param {{userId: string|null, deviceId: string, keyId: string, biometric: boolean}} input.actor
   * @param {'default'|'preset'|'custom'|'deny'} input.via
   * @param {string} [input.presetId]
   * @param {{decision: string, terms?: unknown, message?: string|null}} input.decision - what the device signed
   * @param {number} input.nowMs
   * @param {string} input.timezone
   */
  decide({ type, actor, via, presetId = null, decision, nowMs, timezone }) {
    if (!this.open) throw new ApprovalError('ALREADY_DECIDED', `request is ${this.status}`);
    if (nowMs >= this.expiresAt) throw new ApprovalError('REQUEST_EXPIRED', 'request has expired');
    if (!actor?.userId || !this.notified.some((n) => n.userId === actor.userId)) {
      throw new ApprovalError('NOT_AN_APPROVER', 'only an asked approver may decide');
    }
    if (this.decisions.some((d) => d.userId === actor.userId)) throw new ApprovalError('ALREADY_DECIDED', 'this approver already decided');
    if (!DECISION_VIAS.includes(via)) throw new ApprovalError('ACTION_INVALID', 'unknown action');
    if (via !== 'deny' && type.tier === 'high' && actor.biometric !== true) {
      throw new ApprovalError('BIOMETRIC_REQUIRED', 'a high-tier approval needs a fingerprint');
    }
    const wanted = via === 'deny' ? 'deny' : 'approve';
    if (decision?.decision !== wanted) throw new ApprovalError('DECISION_MISMATCH', `the action is ${wanted}`);

    const base = { userId: actor.userId, deviceId: actor.deviceId, keyId: actor.keyId, biometric: actor.biometric === true, at: nowMs };
    if (via === 'deny') {
      if (decision.terms != null) throw new ApprovalError('TERMS_NOT_ALLOWED', 'a deny carries no terms');
      const message = text(decision.message, MAX_MESSAGE_LENGTH, 'MESSAGE_INVALID');
      if (type.denyMessage === 'off' && message) throw new ApprovalError('MESSAGE_NOT_ALLOWED', 'this type takes no message');
      if (type.denyMessage === 'required' && !message) throw new ApprovalError('MESSAGE_REQUIRED', 'this type needs a message');
      return this.#with({
        decisions: [...this.decisions, { ...base, decision: 'deny', terms: null, messageLength: message?.length ?? 0 }],
        status: 'denied', message, closedAt: nowMs,
      });
    }

    if (decision.message != null && decision.message !== '') throw new ApprovalError('MESSAGE_NOT_ALLOWED', 'an approval carries no message');
    const terms = normalizeTerms(decision.terms);
    const conditions = type.conditions;
    if (via === 'default' && !sameTerms(terms, conditions.defaultTerms)) throw new ApprovalError('TERMS_NOT_ALLOWED', 'Approve grants the default terms');
    if (via === 'preset') {
      const preset = conditions.presets.find((p) => p.id === presetId);
      if (!preset) throw new ApprovalError('TERMS_NOT_ALLOWED', `no preset ${presetId}`);
      if (!sameTerms(terms, preset.terms)) throw new ApprovalError('TERMS_NOT_ALLOWED', 'a preset grants its own terms');
    }
    if (via === 'custom') assertCustomTermsAllowed(terms, conditions, this.item);
    const validUntil = validUntilOf(terms, { nowMs, timezone });

    const decisions = [...this.decisions, { ...base, decision: 'approve', terms, validUntil, messageLength: 0 }];
    if (type.ruleFor(this.subjectId).outcome(decisions) !== 'granted') return this.#with({ decisions });
    const approvals = decisions.filter((d) => d.decision === 'approve');
    const shortest = approvals.reduce((min, d) => (d.validUntil < min.validUntil ? d : min));
    return this.#with({ decisions, status: 'granted', terms: shortest.terms, validUntil: shortest.validUntil, closedAt: nowMs });
  }

  /**
   * Closes an unanswered request at its expiry: `expired` (on_expiry deny), or
   * granted with the default terms (on_expiry approve). Null when it is not due.
   */
  expire(type, nowMs, timezone) {
    if (!this.open || nowMs < this.expiresAt) return null;
    if (type.onExpiry === 'approve') {
      const terms = type.conditions.defaultTerms;
      return this.#with({ status: 'granted', terms, validUntil: validUntilOf(terms, { nowMs, timezone }), closedAt: nowMs });
    }
    return this.#with({ status: 'expired', closedAt: nowMs });
  }

  /** The requester takes it back. */
  withdraw(nowMs) {
    if (!this.open) throw new ApprovalError('ALREADY_DECIDED', `request is ${this.status}`);
    return this.#with({ status: 'withdrawn', closedAt: nowMs });
  }

  /** Records that the grant's end has been published. Null when it is not due. */
  endGrant(nowMs) {
    if (this.status !== 'granted' || this.grantEnded || this.validUntil == null || nowMs < this.validUntil) return null;
    return this.#with({ grantEnded: true });
  }

  /** The approver who made the request close (the last decision), or null. */
  get closingDecision() {
    return this.decisions.length && !this.open ? this.decisions[this.decisions.length - 1] : null;
  }
}

export default ApprovalRequest;
