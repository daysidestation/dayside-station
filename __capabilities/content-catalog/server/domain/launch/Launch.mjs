/**
 * The Launch aggregate (C2): one attempt to launch one item of one occurrence with one action.
 * Pure: time is passed in, and the id is minted by the caller from `(scope, attempt)`.
 *
 *   reserved ──start──▶ started ──complete──▶ completed
 *      │ fail ─▶ failed
 *      └ expire ─▶ expired
 *
 * Any other transition is a DomainInvariantError. Only a `started` launch with an equal payload
 * digest is reused; a `reserved` launch older than the reservation TTL is stale, expires, and is
 * never reused. `requestIds` are the client requests mapped to this launch (the idempotency key
 * is the client's request id; only its digest is kept).
 */
import { DomainInvariantError } from '#domains/core/errors/index.mjs';

export const LAUNCH_STATES = Object.freeze(['reserved', 'started', 'completed', 'failed', 'expired']);
const NEXT = Object.freeze({
  reserved: Object.freeze(['started', 'failed', 'expired']),
  started: Object.freeze(['completed']),
  completed: Object.freeze([]),
  failed: Object.freeze([]),
  expired: Object.freeze([]),
});
const SCHEMA = 'launch/v1';

const text = (value) => typeof value === 'string' && value.length > 0;
const iso = (value, field) => {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new DomainInvariantError(`Launch ${field} must be an instant`, { code: 'invalid_launch', details: { field } });
  }
  return value.toISOString();
};
const invalid = (field) => new DomainInvariantError(`Invalid launch ${field}`, { code: 'invalid_launch', details: { field } });
const clone = (value) => (value === undefined ? undefined : structuredClone(value));

export class Launch {
  #r;

  constructor(record) {
    if (!record || record.schema !== SCHEMA) throw invalid('schema');
    for (const field of ['id', 'scopeKey', 'payloadDigest', 'executionKey', 'reservedAt']) if (!text(record[field])) throw invalid(field);
    if (!Number.isSafeInteger(record.attempt) || record.attempt < 1) throw invalid('attempt');
    if (!LAUNCH_STATES.includes(record.state)) throw invalid('state');
    if (!Array.isArray(record.requests) || record.requests.some((r) => !text(r?.token) || !text(r?.digest))) throw invalid('requests');
    if (!record.snapshot || record.snapshot.launch_id !== record.id) throw invalid('snapshot');
    if (record.state === 'started' || record.state === 'completed') {
      if (!record.result || record.result.launch_id !== record.id || !text(record.startedAt)) throw invalid('result');
    }
    this.#r = clone(record);
  }

  /** A new attempt, reserved for `request`: `{token, digest}`. */
  static reserve({ id, scopeKey, occurrenceKey = null, resumeKey = null, sourceRef = null, attempt, request, payloadDigest, snapshot, provenance = null, executionKey, now }) {
    return new Launch({
      schema: SCHEMA, id, scopeKey, occurrenceKey, resumeKey, sourceRef: clone(sourceRef), attempt, state: 'reserved',
      requests: request ? [{ token: request.token, digest: request.digest }] : [],
      payloadDigest, runtimeRef: null, snapshot: clone(snapshot), provenance: clone(provenance), executionKey,
      result: null, completion: null, failure: null, reservedAt: iso(now, 'reservedAt'), startedAt: null, endedAt: null,
    });
  }

  static fromRecord(record) { return new Launch(record); }

  toRecord() { return clone(this.#r); }

  get id() { return this.#r.id; }
  get scopeKey() { return this.#r.scopeKey; }
  get occurrenceKey() { return this.#r.occurrenceKey; }
  get resumeKey() { return this.#r.resumeKey; }
  get sourceRef() { return clone(this.#r.sourceRef); }
  get attempt() { return this.#r.attempt; }
  get state() { return this.#r.state; }
  get payloadDigest() { return this.#r.payloadDigest; }
  get runtimeRef() { return clone(this.#r.runtimeRef); }
  get snapshot() { return clone(this.#r.snapshot); }
  get provenance() { return clone(this.#r.provenance); }
  get executionKey() { return this.#r.executionKey; }
  get result() { return clone(this.#r.result); }
  get completion() { return clone(this.#r.completion); }
  get failure() { return clone(this.#r.failure); }
  get reservedAt() { return new Date(this.#r.reservedAt); }
  get startedAt() { return this.#r.startedAt ? new Date(this.#r.startedAt) : null; }
  get endedAt() { return this.#r.endedAt ? new Date(this.#r.endedAt) : null; }
  /** The last time anything happened to it, for retention. */
  get lastActivityAt() { return new Date(this.#r.endedAt ?? this.#r.startedAt ?? this.#r.reservedAt); }
  /** Reserved or started: it has not ended. */
  get isLive() { return this.#r.state === 'reserved' || this.#r.state === 'started'; }
  /** Started or completed: its item type came back ready, so a receipt names its runtime. */
  get hasResult() { return this.#r.state === 'started' || this.#r.state === 'completed'; }

  /** The digest a request was admitted with, or undefined when this launch never saw it. */
  requestDigest(token) { return this.#r.requests.find((r) => r.token === token)?.digest; }

  /** Map one more client request to this launch (a retry, or a second device reusing it). */
  addRequest({ token, digest }) {
    if (!this.isLive) throw illegal(this.#r.state, 'addRequest');
    if (!text(token) || !text(digest)) throw invalid('request');
    const known = this.requestDigest(token);
    if (known !== undefined) {
      if (known !== digest) throw new DomainInvariantError('Request reused with other inputs', { code: 'idempotency_conflict' });
      return;
    }
    this.#r.requests.push({ token, digest });
  }

  /** The item type came back ready: `result` is its ready result. */
  start({ result, now }) {
    this.#to('started');
    if (!result || result.launch_id !== this.#r.id) throw invalid('result');
    this.#r.result = clone(result);
    this.#r.runtimeRef = clone(result.runtime_ref ?? null);
    this.#r.startedAt = iso(now, 'startedAt');
  }

  /** Any error after reserve (F1b): written in the same use case, and the next tap begins a new attempt. */
  fail({ code, now }) {
    this.#to('failed');
    this.#r.failure = { code: text(code) ? code : 'launch_failed' };
    this.#r.endedAt = iso(now, 'endedAt');
  }

  /** A stale reservation, never reused. */
  expire({ now }) {
    this.#to('expired');
    this.#r.endedAt = iso(now, 'endedAt');
  }

  /** The host reported the item's end (CompleteLaunch). `outcome` is the item type's, kept opaque. */
  complete({ outcome = null, now }) {
    this.#to('completed');
    this.#r.completion = clone(outcome);
    this.#r.endedAt = iso(now, 'endedAt');
  }

  /** A reservation older than `ttlMs` at `now`. */
  isStale(now, ttlMs) {
    return this.#r.state === 'reserved' && now.getTime() - new Date(this.#r.reservedAt).getTime() > ttlMs;
  }

  /** Only a started launch with an equal payload digest is reused, and only by a tap within `windowMs` of its start. */
  /**
   * Whether a tap that arrived at `arrivedAt` shares this launch: it is started, with an equal
   * payload digest, and the tap arrived while it was being begun (a second device at the same
   * moment). A tap after the start is a re-tap: it goes through the item type's resume check.
   */
  isReusableFor({ payloadDigest, arrivedAt }) {
    return this.#r.state === 'started' && this.#r.payloadDigest === payloadDigest
      && arrivedAt.getTime() <= new Date(this.#r.startedAt).getTime();
  }

  #to(next) {
    if (!NEXT[this.#r.state].includes(next)) throw illegal(this.#r.state, next);
    this.#r.state = next;
  }
}

function illegal(from, to) {
  return new DomainInvariantError(`A ${from} launch cannot ${to === 'addRequest' ? 'take a request' : `become ${to}`}`, {
    code: 'illegal_launch_transition', details: { from, to },
  });
}
