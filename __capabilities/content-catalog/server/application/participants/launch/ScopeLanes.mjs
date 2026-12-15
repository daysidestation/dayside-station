/** One promise chain per key: work on one launch scope runs one at a time, in arrival order. */
export class ScopeLanes {
  #tails = new Map();

  run(key, fn) {
    const previous = this.#tails.get(key) ?? Promise.resolve();
    const result = previous.then(() => fn());
    const tail = result.then(() => {}, () => {});
    this.#tails.set(key, tail);
    tail.then(() => { if (this.#tails.get(key) === tail) this.#tails.delete(key); });
    return result;
  }
}
