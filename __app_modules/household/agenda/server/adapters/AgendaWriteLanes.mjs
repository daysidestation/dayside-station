/** Single-process lock per key. Series writes and launches use separate lane sets and never nest. */
export class AgendaWriteLanes {
  #tails = new Map();
  async withSeriesLane(key, fn) {
    const previous = this.#tails.get(key) ?? Promise.resolve();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const tail = previous.then(() => gate);
    this.#tails.set(key, tail);
    await previous;
    try { return await fn(); } finally { release(); if (this.#tails.get(key) === tail) this.#tails.delete(key); }
  }
}

/** The one lane set every agenda writer in this process shares. */
export const sharedAgendaWriteLanes = new AgendaWriteLanes();
