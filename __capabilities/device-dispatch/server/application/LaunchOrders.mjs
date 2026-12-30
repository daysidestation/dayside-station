const KEPT_MS = 60_000;
const MOST = 100;

/**
 * Who sent a launch to a screen that starts it itself. The server notes the sender when it relays the launch,
 * the screen hands the order's id back when it asks for the intent, and each order answers once, for its own
 * device and title, within a minute. At most a hundred are kept, the oldest going first. A page never names a sender. Orders live in memory only: after a restart
 * the sender is unknown.
 */
export class LaunchOrders {
  #orders = new Map();
  #newId;
  #clock;

  /** @param {{ newId: () => string, clock?: () => number }} deps newId: an id nobody can guess */
  constructor({ newId, clock = Date.now }) {
    if (typeof newId !== 'function') throw new TypeError('LaunchOrders requires newId');
    this.#newId = newId;
    this.#clock = clock;
  }

  /** @returns {string} the order's id */
  mint({ deviceId, contentId, senderId }) {
    const now = this.#clock();
    for (const [id, order] of this.#orders) if (order.endsAt <= now) this.#orders.delete(id);
    // A Map keeps the order of entry, so the first is the oldest.
    if (this.#orders.size >= MOST) this.#orders.delete(this.#orders.keys().next().value);
    const id = this.#newId();
    this.#orders.set(id, { deviceId, contentId, senderId, endsAt: now + KEPT_MS });
    return id;
  }

  /**
   * An order that names another device or title is left for its own screen.
   * @returns {string|null} the sender, or null for an unknown, used, ended or foreign order
   */
  redeem({ id, deviceId, contentId }) {
    const order = this.#orders.get(id);
    if (!order || order.deviceId !== deviceId || order.contentId !== contentId) return null;
    this.#orders.delete(id);
    return order.endsAt > this.#clock() ? order.senderId : null;
  }
}

export default LaunchOrders;
