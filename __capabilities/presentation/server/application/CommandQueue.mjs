import { admission } from '../domain/CommandLane.mjs';

export const superseded = () => ({ ok: false, status: 'failed', code: 'SUPERSEDED', reason: 'A newer command took its place.' });

/** Run the lane's decisions. Cancellation also invalidates callbacks that
 * outlive the answer, including wake requests and late confirmations. */
export class CommandQueue {
  #entries = [];
  #last = null;
  #clock;

  constructor(clock) { this.#clock = clock; }

  get entries() { return this.#entries; }
  get busy() { return this.#entries.length > 0; }

  submit(command) {
    const { join, previous, cancel } = admission(command, this.#entries, this.#last, this.#clock.now());
    if (join) return join.promise;
    if (previous) return Promise.resolve(previous);
    this.cancelIf(entry => cancel.includes(entry));
    const entry = { info: {}, ...command, ...Promise.withResolvers(), signal: { cancelled: false } };
    this.#entries.push(entry);
    if (this.#entries.length === 1) void this.#run(entry);
    return entry.promise;
  }

  cancelAll() {
    this.cancelIf(() => true);
    this.#last = null;
  }

  cancelIf(matches) {
    const first = this.#entries[0];
    this.#entries = this.#entries.filter(entry => {
      if (!matches(entry)) return true;
      entry.signal.cancelled = true;
      entry.resolve(superseded());
      return false;
    });
    if (this.busy && first !== this.#entries[0]) void this.#run(this.#entries[0]);
  }

  async #run(entry) {
    this.#last = null;
    try {
      const outcome = await entry.task(entry.signal);
      if (this.#entries[0] !== entry) return;
      if (entry.join && outcome.ok) this.#last = { key: entry.key, at: this.#clock.now(), outcome };
      entry.resolve(outcome);
    } catch (error) {
      entry.reject(error);
    } finally {
      if (this.#entries[0] === entry) {
        this.#entries.shift();
        if (this.busy) void this.#run(this.#entries[0]);
      }
    }
  }
}
