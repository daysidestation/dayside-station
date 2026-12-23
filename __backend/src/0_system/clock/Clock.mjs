const DURATION_MS = {
  day: 86400000,
  days: 86400000,
  hour: 3600000,
  hours: 3600000,
  week: 604800000,
  weeks: 604800000,
  month: 2592000000,   // 30 days
  months: 2592000000,
  minute: 60000,
  minutes: 60000,
};

/** Milliseconds, from a number of milliseconds or a phrase such as "2 days". */
export function parseDuration(value) {
  if (Number.isSafeInteger(value) && value >= 0) return value;
  const match = String(value).match(/^(\d+)\s*(\w+)$/);
  if (!match) throw new Error(`Invalid duration: ${value}`);
  const [, amount, unit] = match;
  const ms = DURATION_MS[unit.toLowerCase()];
  if (!ms) throw new Error(`Unknown duration unit: ${unit}`);
  return parseInt(amount) * ms;
}

export class Clock {
  #offset = 0;
  #frozen = null;

  now() {
    if (this.#frozen !== null) return new Date(this.#frozen);
    return new Date(Date.now() + this.#offset);
  }

  epoch() {
    return this.now().getTime();
  }

  today() {
    return this.now().toISOString().slice(0, 10);
  }

  freeze(dateOrString = this.now()) {
    this.#frozen = new Date(dateOrString).getTime();
  }

  /** Time runs on from where it was frozen. */
  resume() {
    if (this.#frozen === null) return;
    this.#offset = this.#frozen - Date.now();
    this.#frozen = null;
  }

  /** Changes what time it is. A frozen clock stays frozen, a running one runs on. */
  set(dateOrString) {
    const at = new Date(dateOrString).getTime();
    if (!Number.isFinite(at)) throw new Error('Invalid time');
    if (this.#frozen !== null) this.#frozen = at;
    else this.#offset = at - Date.now();
  }

  advance(duration) {
    const ms = parseDuration(duration);
    if (this.#frozen !== null) {
      this.#frozen += ms;
    } else {
      this.#offset += ms;
    }
  }

  reset() {
    this.#offset = 0;
    this.#frozen = null;
  }

  isFrozen() {
    return this.#frozen !== null;
  }
}
