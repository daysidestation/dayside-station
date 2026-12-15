/**
 * Per-series serialisation for the agenda's own commands (C4): closing a
 * series' dates and marking one launched run one at a time per series. It is
 * the agenda's, in the application layer, and never shared with launches: a
 * launch reports itself after its result is kept and never waits here.
 */
export class SeriesSerialization {
  constructor() {
    this.tails = new Map();
  }

  /** Runs `work` after every earlier piece of work for the same series. */
  run({ householdId, seriesId }, work) {
    const key = JSON.stringify([householdId, seriesId]);
    const previous = this.tails.get(key) ?? Promise.resolve();
    const result = previous.then(work, work);
    const tail = result.catch(() => {}).finally(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    this.tails.set(key, tail);
    return result;
  }
}
