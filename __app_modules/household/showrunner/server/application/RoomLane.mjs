import { cancelled } from './outcomes.mjs';

const JOIN_MS = 1500;

/**
 * One room takes one command at a time. A second tap on the same thing joins the
 * first; a different one waits, and a newer one takes its place in the wait. An
 * urgent one (Stop, a scene start) calls off what is running instead of waiting, and
 * anything calls off a command that `yields` (a resting look nobody asked for).
 */
export class RoomLane {
  #clock; #running = null; #waiting = null; #last = null;

  constructor({ clock }) { this.#clock = clock; }

  get busy() { return Boolean(this.#running); }
  get entries() { return [this.#running, this.#waiting].filter(Boolean); }

  /** @returns {Promise<object>} the outcome of `task(signal)`, or of the command it joined */
  submit({ key, urgent = false, yields = false, info = {}, task }) {
    for (const entry of this.entries) if (entry.key === key && !entry.signal.cancelled) return entry.promise;
    if (this.#last?.key === key && this.#clock.now() - this.#last.at < JOIN_MS) return Promise.resolve(this.#last.outcome);
    const entry = { key, yields, task, info, signal: { cancelled: false } };
    entry.promise = new Promise((resolve) => { entry.resolve = resolve; });
    if (this.#running && (urgent || this.#running.yields)) {
      this.#cancel(this.#waiting);
      this.#waiting = null;
      this.#cancel(this.#running);
      this.#running = null;
    }
    if (this.#running) {
      this.#cancel(this.#waiting);
      this.#waiting = entry;
    } else this.#start(entry);
    return entry.promise;
  }

  cancelAll() {
    for (const entry of this.entries) this.#cancel(entry);
    this.#running = null;
    this.#waiting = null;
    this.#last = null;
  }

  /** Calls off the commands whose key matches; what was waiting behind one starts. */
  cancelIf(matches) {
    if (this.#waiting && matches(this.#waiting.key)) { this.#cancel(this.#waiting); this.#waiting = null; }
    if (this.#running && matches(this.#running.key)) {
      this.#cancel(this.#running);
      this.#running = null;
      this.#next();
    }
  }

  #next() {
    const next = this.#waiting;
    this.#waiting = null;
    if (next) this.#start(next);
  }

  #cancel(entry) {
    if (!entry) return;
    entry.signal.cancelled = true;
    entry.resolve(cancelled());
  }

  #start(entry) {
    this.#running = entry;
    this.#last = null;
    entry.task(entry.signal).then((outcome) => {
      if (this.#running !== entry) return;
      this.#running = null;
      if (outcome.ok) this.#last = { key: entry.key, at: this.#clock.now(), outcome };
      entry.resolve(outcome);
      this.#next();
    });
  }
}
