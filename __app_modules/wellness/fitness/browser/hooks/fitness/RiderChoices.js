const KEY = 'fitness.rider-choices.v1';

/**
 * Who a person put on, or took off, each piece of equipment.
 * `userId: null` means somebody chose "nobody"; no entry means nobody chose,
 * and the household's default rider applies. Never written to config.
 *
 * Choices made by touch last the day, so they are noted in this screen's own
 * storage: the session object is rebuilt on a reload. Button and game picks
 * last the workout, and live in its record.
 */
export class RiderChoices {
  constructor({ storage = null, now = Date.now() } = {}) {
    this._storage = storage;
    this._byEquipment = new Map(this._read());
    this.dropOtherDays(now);
  }

  has(equipmentId) { return this._byEquipment.has(String(equipmentId)); }

  set(equipmentId, userId, previousUserId = null, { source = 'selector', at = Date.now(), released = [] } = {}) {
    const id = String(equipmentId);
    const off = new Set([...(this._byEquipment.get(id)?.released || []), ...released]);
    if (previousUserId) off.add(String(previousUserId));
    if (userId) off.delete(String(userId));
    this._byEquipment.set(id, { userId: userId || null, released: [...off], source, at });
    this._write();
  }

  forget(equipmentId) {
    if (this._byEquipment.delete(String(equipmentId))) this._write();
  }

  isReleased(equipmentId, userId) {
    const choice = this._byEquipment.get(String(equipmentId));
    return Boolean(choice && !choice.userId && choice.released.includes(String(userId)));
  }

  /** Remove choices made on a different local day; returns their equipment ids. */
  dropOtherDays(now = Date.now()) {
    const today = new Date(now).toDateString();
    const stale = this.entries().filter(([, c]) => new Date(c.at).toDateString() !== today).map(([id]) => id);
    stale.forEach((id) => this.forget(id));
    return stale;
  }

  /** A workout ended: button and game picks go with it, touch choices last the day. */
  keepTouchOnly() {
    this.entries().forEach(([id, c]) => { if (c.source !== 'touch') this.forget(id); });
  }

  entries() { return [...this._byEquipment]; }

  _read() {
    try {
      const kept = JSON.parse(this._storage?.getItem(KEY) || '[]');
      return Array.isArray(kept) ? kept.filter(([id, c]) => id && c && Array.isArray(c.released)) : [];
    } catch { return []; }
  }

  _write() {
    try { this._storage?.setItem(KEY, JSON.stringify(this.entries().filter(([, c]) => c.source === 'touch'))); }
    catch { /* best effort: without storage a choice lasts until the page reloads */ }
  }
}
