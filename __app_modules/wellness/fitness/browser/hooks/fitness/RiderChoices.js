const KEY = 'fitness.rider-choices.v1';

/**
 * Who a person put on, or took off, each piece of equipment.
 * `userId: null` means somebody chose "nobody"; no entry means nobody chose,
 * and the household's default rider applies. Never written to config.
 *
 * Two layers. Choices made by touch last the day, so they are noted in this
 * screen's own storage: the session object is rebuilt on a reload. Mat, button
 * and game picks last the workout and live in its record; they lie over the
 * day's choices, which show again once the workout is over.
 */
export class RiderChoices {
  constructor({ storage = null, now = Date.now() } = {}) {
    this._storage = storage;
    this._day = new Map(this._read());
    this._workout = new Map();
    this.dropOtherDays(now);
  }

  get(equipmentId) {
    const id = String(equipmentId);
    return this._workout.get(id) || this._day.get(id) || null;
  }

  has(equipmentId) { return Boolean(this.get(equipmentId)); }

  set(equipmentId, userId, previousUserId = null, { source = 'selector', at = Date.now(), released = [] } = {}) {
    const id = String(equipmentId);
    const off = new Set([...(this.get(id)?.released || []), ...released]);
    if (previousUserId) off.add(String(previousUserId));
    if (userId) off.delete(String(userId));
    const choice = { userId: userId || null, released: [...off], source, at };
    if (source !== 'touch') { this._workout.set(id, choice); return; }
    this._workout.delete(id);
    // One machine a day for each person: the other one must not get them back later.
    if (userId) {
      this._day.forEach((c, other) => {
        if (other !== id && c.userId === userId) {
          this._day.set(other, { ...c, userId: null, released: [...c.released, userId], at });
        }
      });
    }
    this._day.set(id, choice);
    this._write();
  }

  /** Drop the workout's pick for this machine; returns the day's person, if any. */
  forgetWorkoutPick(equipmentId) {
    const id = String(equipmentId);
    this._workout.delete(id);
    return this._day.get(id)?.userId || null;
  }

  isReleased(equipmentId, userId) {
    const choice = this.get(equipmentId);
    return Boolean(choice && !choice.userId && choice.released.includes(String(userId)));
  }

  /** Remove choices made on a different local day; returns the machines left with none. */
  dropOtherDays(now = Date.now()) {
    const today = new Date(now).toDateString();
    const before = this.entries().map(([id]) => id);
    [this._day, this._workout].forEach((layer) => layer.forEach((c, id) => {
      if (new Date(c.at).toDateString() !== today) layer.delete(id);
    }));
    const stale = before.filter((id) => !this.has(id));
    if (stale.length) this._write();
    return stale;
  }

  /** A workout ended: its picks go with it, touch choices last the day. */
  keepTouchOnly() { this._workout.clear(); }

  entries() { return [...new Map([...this._day, ...this._workout])]; }

  _read() {
    try {
      const kept = JSON.parse(this._storage?.getItem(KEY) || '[]');
      return Array.isArray(kept) ? kept.filter(([id, c]) => id && c && Array.isArray(c.released)) : [];
    } catch { return []; }
  }

  _write() {
    try { this._storage?.setItem(KEY, JSON.stringify([...this._day])); }
    catch { /* best effort: without storage a choice lasts until the page reloads */ }
  }
}
