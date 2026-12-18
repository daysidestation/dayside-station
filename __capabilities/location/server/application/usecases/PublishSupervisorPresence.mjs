/**
 * PublishSupervisorPresence: keeps the household's "a supervisor is home" fact
 * current. One `run()` reads every configured supervisor's presence and
 * publishes the result when it differs from the last published value.
 *
 * - No supervisors configured: the condition is off. Nothing is read; the
 *   fact is published as home (no supervisor required), so a gate that reads
 *   it behaves exactly as without it. Logged once (again only after it was on).
 * - Unknown presence counts as not home. An unknown read is confirmed with a
 *   second read first, so one dropped request does not close anything. A
 *   supervisor going unknown is warned once, not on every run.
 * - Published only on change (and on the first run): a republish of the same
 *   value would move nothing, and must not.
 *
 * The supervisor list is read on every run, so an Admin edit counts without a
 * restart.
 *
 * @module location/application/usecases/PublishSupervisorPresence
 */
import { anySupervisorHome, parseSupervisors } from '../../domain/Presence.mjs';

export class PublishSupervisorPresence {
  #supervisors; #reader; #sink; #clock; #logger;
  #off = false;
  #published = null;
  #unknown = new Set();
  #reportedInvalid = '';
  #lastFailure = null;
  #unreadable = null;

  /**
   * @param {Object} deps
   * @param {() => unknown} deps.supervisors - the supervisor config, read per run
   * @param {import('../ports/IPresenceReader.mjs').IPresenceReader} deps.reader
   * @param {import('../ports/ISupervisorPresenceSink.mjs').ISupervisorPresenceSink} deps.sink
   * @param {{now: () => number}} deps.clock
   * @param {Object} [deps.logger]
   */
  constructor({ supervisors, reader, sink, clock, logger = console }) {
    if (typeof supervisors !== 'function' || !reader?.read || !sink?.publish || !clock?.now) {
      throw new TypeError('PublishSupervisorPresence requires supervisors, reader, sink and clock');
    }
    this.#supervisors = supervisors; this.#reader = reader; this.#sink = sink;
    this.#clock = clock; this.#logger = logger;
  }

  async run() {
    let config = null;
    try {
      config = this.#supervisors();
      this.#unreadable = null;
    } catch (error) {
      // A broken file is not "no supervisors": keep the last published value
      // (never open on a typo) and say so once per error.
      if (this.#unreadable !== error?.message) {
        this.#unreadable = error?.message ?? String(error);
        this.#logger.warn?.('location.supervisor-presence.config-unreadable', { error: this.#unreadable });
      }
      return { off: this.#off, home: this.#published, published: false };
    }
    const { supervisors, invalid } = parseSupervisors(config);
    this.#reportInvalid(invalid);
    let home;
    let states = [];
    if (!supervisors.length) {
      // Off: no supervisor is required, so the fact reads "satisfied" (home)
      // and a household gate that reads it behaves exactly as without it.
      if (!this.#off) this.#logger.info?.('location.supervisor-presence.off', { reason: 'no supervisors configured' });
      this.#off = true;
      home = true;
    } else {
      if (this.#off) this.#logger.info?.('location.supervisor-presence.on', { supervisors: supervisors.length });
      this.#off = false;
      for (const supervisor of supervisors) states.push(await this.#readConfirmed(supervisor));
      home = anySupervisorHome(states);
    }
    const off = this.#off;
    if (home === this.#published) return { off, home, published: false };
    const observedAt = this.#clock.now();
    try {
      await this.#sink.publish({ home, observedAt });
    } catch (error) {
      if (this.#lastFailure !== error?.message) {
        this.#lastFailure = error?.message ?? String(error);
        this.#logger.warn?.('location.supervisor-presence.publish-failed', { home, error: this.#lastFailure });
      }
      return { off, home, published: false };
    }
    this.#lastFailure = null;
    this.#logger.info?.('location.supervisor-presence.changed', {
      home, off, from: this.#published,
      homeCount: states.filter(state => state === 'home').length,
      unknownCount: states.filter(state => state === 'unknown').length,
    });
    this.#published = home;
    return { off, home, published: true };
  }

  async #read(tracker) {
    try {
      const result = await this.#reader.read({ tracker });
      return ['home', 'away', 'unknown'].includes(result?.state) ? result : { state: 'unknown', detail: 'invalid_reading' };
    } catch (error) {
      return { state: 'unknown', detail: error?.message ?? 'read_failed' };
    }
  }

  async #readConfirmed({ id, tracker }) {
    let result = await this.#read(tracker);
    if (result.state === 'unknown') result = await this.#read(tracker);
    if (result.state === 'unknown') {
      if (!this.#unknown.has(id)) {
        this.#unknown.add(id);
        this.#logger.warn?.('location.supervisor-presence.unknown', { supervisor: id, tracker, detail: result.detail ?? null });
      }
    } else if (this.#unknown.delete(id)) {
      this.#logger.info?.('location.supervisor-presence.recovered', { supervisor: id, tracker, state: result.state });
    }
    return result.state;
  }

  #reportInvalid(invalid) {
    const key = invalid.join(',');
    if (key && key !== this.#reportedInvalid) {
      this.#logger.warn?.('location.supervisor-presence.config-invalid', {
        entries: invalid, expected: '{id, tracker}',
      });
    }
    this.#reportedInvalid = key;
  }
}

export default PublishSupervisorPresence;
