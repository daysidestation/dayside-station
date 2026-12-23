/**
 * Decides, inside the household, what each message from the relay may do. The relay is only
 * a carrier: every request proves its own session, and access is checked here at dispatch.
 *
 * sessions: redeem({ invitation, key, prove }) and find(id), both returning
 *   { id, key, expiresAt } or null. An ended session must stop being found.
 * access.decide({ session, operation, resource, input }): null refuses. Otherwise { project? },
 *   which cuts an output down to the permitted fields.
 * operations: a map of names to { run } or { subscribe }. There is no way to name a URL.
 */
import { LIMITS, bodyFits, checkSecret, signed, verify } from '../../portable/relay-v1/protocol.mjs';

const OPEN = 'session.open';
const refuse = code => Object.assign(new Error(code), { code });
const codeOf = error => ['bad_message', 'too_large', 'replayed', 'expired', 'unknown_operation', 'forbidden', 'session_invalid',
  'rate_limited', 'canceled'].includes(error?.code) ? error.code : 'internal';

export class GuestGateway {
  #outcomes = new Map(); #streams = new Map(); #busy = new Map(); #ended = new Set();

  constructor({ installation, signer, sessions, access, operations, send, onSessionEnd = () => {}, logger = null, now = Date.now, limits = {} }) {
    Object.assign(this, { installation, signer, sessions, access, operations, send, onSessionEnd, logger, now, limits: { ...LIMITS, ...limits } });
  }

  async receive(m) {
    if (m.type === 'gone') return this.#endWhere(row => row.via === m.via);
    if (m.type === 'credit') { const row = this.#stream(m); if (row) this.#credit(row, m.add); return; }
    if (m.type === 'unsubscribe') { const row = this.#stream(m); if (row) this.#end(row); return; }
    if (m.type === 'cancel') { const row = [...this.#outcomes.values()].find(one => one.id === m.id && one.via === m.via); row?.abort.abort(); return; }
    await this.#ask(m);
  }

  /** Ends a session everywhere now: its streams close and nothing in flight is delivered. */
  revoke(session, code = 'session_invalid') {
    this.#ended.add(session);
    this.#endWhere(row => row.session === session, code);
    this.onSessionEnd(session);
  }
  /** Run on a timer. Leases end here even while the relay is unreachable. */
  async sweep() {
    const now = this.now();
    for (const [key, row] of this.#outcomes) if (row.done && now > row.keepUntil) this.#outcomes.delete(key);
    for (const id of new Set([...this.#streams.values()].map(row => row.session))) if (!await this.#session(id)) this.revoke(id);
  }
  /** A relay was lost. Its guests subscribe again when it returns. `via` limits this to one of several. */
  disconnected(via = '') { this.#endWhere(row => row.via.startsWith(via), null); }

  async #session(id) {
    const session = this.#ended.has(id) ? null : await this.sessions.find(id);
    return session && this.now() < session.expiresAt && !this.#ended.has(id) ? session : null;
  }
  #stream(m) { const row = this.#streams.get(m.via + ' ' + m.id); return row ?? null; }

  async #ask(m) {
    let text;
    try {
      const now = this.now();
      if (now > m.deadline + this.limits.skewMs) throw refuse('expired');
      if (m.deadline > now + this.limits.deadlineMs + this.limits.skewMs) throw refuse('bad_message');
      let input;
      try { input = JSON.parse(m.body); } catch { throw refuse('bad_message'); }
      const parts = signed.ask(this.installation, m);
      if (m.type === 'request' && m.operation === OPEN) {
        if (!await verify(input?.key, parts, m.sig)) throw refuse('proof_invalid');
      } else {
        const session = await this.#session(m.session);
        if (!session || !await verify(session.key, parts, m.sig)) throw refuse('session_invalid');
      }
      text = JSON.stringify(parts);
      const key = m.session + ' ' + m.id, prior = this.#outcomes.get(key);
      // The same request again gets the same answer. The same ID with other content is refused.
      if (prior) {
        if (prior.text !== text || m.type === 'subscribe' && !this.#stream(m)) throw refuse('replayed');
        const answer = await prior.answer;
        if (m.operation !== OPEN && !await this.#session(m.session)) throw refuse('session_invalid');
        return this.#respond(m, answer);
      }
      const row = { id: m.id, via: m.via, text, done: false, abort: new AbortController(), keepUntil: m.deadline + 2 * this.limits.skewMs };
      const busy = this.#busy.get(m.session) ?? 0;
      if (busy >= this.limits.inFlight) throw refuse('rate_limited');
      this.#busy.set(m.session, busy + 1);
      row.answer = this.#answer(m, input, row.abort.signal).finally(() => {
        row.done = true;
        const left = this.#busy.get(m.session) - 1;
        if (left) this.#busy.set(m.session, left); else this.#busy.delete(m.session);
      });
      this.#outcomes.set(key, row);
      await this.#respond(m, await row.answer);
      if (m.type === 'subscribe') this.#begin(m);
    } catch (error) {
      await this.#respond(m, { ok: false, code: error.code === 'proof_invalid' ? 'session_invalid' : codeOf(error) });
    }
  }

  async #answer(m, input, signal) {
    try {
      const output = m.operation === OPEN && m.type === 'request' ? await this.#open(input)
        : m.type === 'subscribe' ? await this.#subscribe(m, input) : await this.#run(m, input, signal);
      const body = JSON.stringify(output ?? null);
      if (!bodyFits(body)) throw refuse('too_large');
      return { ok: true, body };
    } catch (error) {
      if (codeOf(error) === 'internal') this.logger?.error?.('connectivity.guest.failed', { operation: m.operation });
      return { ok: false, code: codeOf(error) };
    }
  }
  async #open(input) {
    if (typeof input?.invitation !== 'string' || typeof input.proof !== 'string') throw refuse('bad_message');
    const parts = signed.redeem({ installation: this.installation, invitation: input.invitation, key: input.key });
    const session = await this.sessions.redeem({ invitation: input.invitation, key: input.key, prove: stored => checkSecret(stored, parts, input.proof) });
    if (!session) throw refuse('forbidden');
    return { session: session.id, expiresAt: session.expiresAt };
  }
  async #allowed(m, input) {
    const session = await this.#session(m.session);
    if (!session) throw refuse('session_invalid');
    const decision = await this.access.decide({ session, operation: m.operation, resource: m.resource, input });
    if (!decision) throw refuse('forbidden');
    return { session, project: decision.project ?? (value => value) };
  }
  #operation(m, kind) {
    const operation = this.operations.get(m.operation);
    if (typeof operation?.[kind] !== 'function') throw refuse('unknown_operation');
    return operation;
  }
  async #run(m, input, signal) {
    const operation = this.#operation(m, 'run');
    const { session, project } = await this.#allowed(m, input);
    if (signal.aborted) throw refuse('canceled');
    const output = await operation.run({ session, resource: m.resource, input, requestId: m.id, signal });
    // A session that ended meanwhile gets no data. The work itself is not undone.
    if (!await this.#session(m.session)) throw refuse('session_invalid');
    return project(output);
  }

  // ---- Streams ----
  async #subscribe(m, input) {
    const operation = this.#operation(m, 'subscribe');
    const { session } = await this.#allowed(m, input);
    const key = m.via + ' ' + m.id;
    const row = { key, id: m.id, via: m.via, session: session.id, seq: 0, credit: Math.min(m.credit, this.limits.credit), started: false,
      latest: operation.delivery === 'latest', waiting: [], chain: Promise.resolve(), stop: null };
    this.#streams.set(key, row);
    try {
      row.stop = await operation.subscribe({ session, resource: m.resource, input, publish: value => this.#publish(row, m, input, value) });
    } catch (error) { this.#streams.delete(key); throw error; }
    // It ended while the owner was still setting it up, so #end had nothing to stop.
    if (this.#streams.get(key) !== row) { await row.stop?.(); throw refuse('canceled'); }
    return { stream: m.id };
  }
  #begin(m) { const row = this.#stream(m); if (row) { row.started = true; this.#flush(row, m); } }
  #credit(row, add) { row.credit = Math.min(row.credit + add, this.limits.credit); this.#flush(row); }
  #publish(row, m, input, value) {
    if (this.#streams.get(row.key) !== row) return;
    if (row.latest) row.waiting = [{ m, input, value }];
    else if (row.waiting.push({ m, input, value }) > this.limits.credit) return this.#end(row, 'slow_consumer');
    this.#flush(row);
  }
  #flush(row) {
    row.chain = row.chain.then(async () => {
      while (row.started && row.credit > 0 && row.waiting.length && this.#streams.get(row.key) === row) {
        const { m, input, value } = row.waiting.shift();
        row.credit -= 1;
        const { project } = await this.#allowed(m, input);
        const body = JSON.stringify(project(value) ?? null);
        if (!bodyFits(body)) throw refuse('too_large');
        const event = { type: 'event', id: row.id, seq: ++row.seq, body };
        const sig = await this.signer.sign(signed.event(this.installation, event));
        if (this.#streams.get(row.key) === row) this.send({ ...event, sig, via: row.via });
      }
    }).catch(error => this.#end(row, codeOf(error)));
  }
  async #end(row, code = null) {
    if (this.#streams.get(row.key) !== row) return;
    this.#streams.delete(row.key);
    row.waiting = [];
    try { await row.stop?.(); } catch { /* the owner's own problem; the stream is gone either way */ }
    if (!code) return;
    const message = { type: 'close', id: row.id, code };
    this.send({ ...message, sig: await this.signer.sign(signed.close(this.installation, message)), via: row.via });
  }
  #endWhere(match, code = null) { for (const row of [...this.#streams.values()]) if (match(row)) void this.#end(row, code); }

  async #respond(m, { ok, code, body }) {
    const answer = { type: 'response', id: m.id, ok, ...(code && { code }), ...(body !== undefined && { body }) };
    this.send({ ...answer, sig: await this.signer.sign(signed.response(this.installation, answer)), via: m.via });
  }
}
