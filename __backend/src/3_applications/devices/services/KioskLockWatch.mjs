/**
 * Watches that every kiosk stays as locked as the household expects (`expected_lock: owner | app` on the
 * device in devices.yml), tells a phone once when one is not, and answers Admin with what it last found.
 *
 * It only reads: nothing on a kiosk is changed. The rules, the counting and the words are in
 * `#domains/devices/kioskLock.mjs`; this keeps the time, asks the kiosks, sends the push and saves.
 * devices.yml is read again on each round, so a new or changed `expected_lock` needs no restart.
 */
import { advanceLock, judgeLock, lockPush, lockPushSent } from '#domains/devices/kioskLock.mjs';

const CHECK_EVERY_MS = 5 * 60_000;
const READ_TIMEOUT_MS = 30_000;
const PUSH_TIMEOUT_MS = 60_000;
const RECHECK_WAIT_MS = 5_000;

export class KioskLockWatch {
  #readDevices; #isKiosk; #gateway; #sendPush; #store; #scheduler; #clock; #logger;
  #records = null;
  #dirty = false;
  #busy = new Set();
  #cancel = null;

  /**
   * @param {object} deps
   * @param {() => object} deps.readDevices the household's devices by id
   * @param {(device: object) => boolean} deps.isKiosk whether the device can be asked about its lock
   * @param {{readLockdown(deviceId: string): Promise<object>}} deps.gateway
   * @param {(push: object) => Promise<{ok: boolean}>} deps.sendPush
   * @param {{load(): object, save(records: object): void}} deps.store
   * @param {{every: Function, withDeadline: Function}} deps.scheduler
   */
  constructor({ readDevices, isKiosk, gateway, sendPush, store, scheduler, clock = Date.now, logger = console }) {
    if (!scheduler?.every || !scheduler?.withDeadline) throw new TypeError('KioskLockWatch requires a scheduler');
    this.#readDevices = readDevices;
    this.#isKiosk = isKiosk;
    this.#gateway = gateway;
    this.#sendPush = sendPush;
    this.#store = store;
    this.#scheduler = scheduler;
    this.#clock = clock;
    this.#logger = logger;
  }

  start() {
    if (this.#cancel) return;
    this.#cancel = this.#scheduler.every(CHECK_EVERY_MS, () => this.checkAll());
    this.#logger.info?.('kiosk.lock.watch_started', { devices: this.#watched().map(([id]) => id) });
    this.checkAll();
  }

  stop() {
    this.#cancel?.();
    this.#cancel = null;
  }

  /** One round. Each kiosk is on its own, so a slow one holds up nobody. */
  async checkAll() {
    await Promise.all(this.#watched().map(([id, device]) => this.#check(id, device)));
  }

  /**
   * Asks one kiosk again now, after somebody changed its lock, so Admin does not show the old answer until
   * the next round. Waits a few seconds at most and never throws; a slower check finishes by itself.
   */
  async recheck(deviceId) {
    const device = this.#cancel && this.#watched().find(([id]) => id === deviceId)?.[1];
    if (!device) return;
    await this.#scheduler.withDeadline(this.#check(deviceId, device), { milliseconds: RECHECK_WAIT_MS }).catch(() => {});
  }

  /** What Admin shows for a device, or null when it is no kiosk. */
  describe(deviceId) {
    const device = this.#devices()[deviceId];
    if (!device || !this.#isKiosk(device)) return null;
    const iso = at => (at ? new Date(at).toISOString() : null);
    const nothing = { text: null, fix: null, since: null, checkedAt: null };
    if (!device.expected_lock || !this.#cancel) return { state: 'not-watched', ...nothing };
    const record = this.#all()?.[deviceId];
    if (!record) return { state: 'unknown', ...nothing, text: 'Not checked yet.' };
    const { state, text, fix, since, checkedAt } = record;
    return { state, text: text ?? null, fix: fix ?? null, since: iso(since), checkedAt: iso(checkedAt) };
  }

  async #check(deviceId, device) {
    // The last round is still waiting for this one.
    if (this.#busy.has(deviceId)) return;
    this.#busy.add(deviceId);
    try {
      if (!this.#all()) return;
      const read = await this.#read(deviceId);
      const now = this.#clock();
      const before = this.#all()[deviceId];
      const { record, due } = advanceLock(before, judgeLock({ ...read, expected: device.expected_lock, now }), now);
      // Kept before the push, so Admin is right even while the push is on its way.
      // A due push needs a fresh comparison with the persisted receipts,
      // even when this observation only updates the check time.
      const saved = this.#keep(deviceId, before, record, Boolean(due));
      if (before?.state !== record.state || before?.reason !== record.reason) {
        this.#logger.info?.('kiosk.lock.changed', { deviceId, from: before?.state ?? null, state: record.state, reason: record.reason });
      }
      if (due && saved) await this.#tell(deviceId, device.name || deviceId, due, record);
    } catch (error) {
      this.#logger.error?.('kiosk.lock.check_failed', { deviceId, error: error?.message });
    } finally {
      this.#busy.delete(deviceId);
    }
  }

  async #read(deviceId) {
    try {
      return await this.#scheduler.withDeadline(this.#gateway.readLockdown(deviceId), { milliseconds: READ_TIMEOUT_MS });
    } catch (error) {
      this.#logger.warn?.('kiosk.lock.read_failed', { deviceId, error: error?.message });
      return { failure: 'silent' };
    }
  }

  async #tell(deviceId, name, due, record) {
    let sent = false;
    try {
      const push = this.#sendPush(lockPush({ deviceId, name }, due, record));
      sent = (await this.#scheduler.withDeadline(push, { milliseconds: PUSH_TIMEOUT_MS }))?.ok === true;
    } catch (error) {
      this.#logger.warn?.('kiosk.lock.push_error', { deviceId, due, error: error?.message });
    }
    // Not received: the record stays as it was, so the next round sends it again.
    this.#logger[sent ? 'info' : 'warn']?.(sent ? 'kiosk.lock.push_sent' : 'kiosk.lock.push_failed', { deviceId, due, state: record.state, reason: record.reason });
    if (sent) this.#keep(deviceId, record, lockPushSent(record, due, this.#clock()));
  }

  #keep(deviceId, before, record, due = false) {
    this.#all()[deviceId] = record;
    // Only the time of the check moved: not worth a write every five minutes.
    const { checkedAt: _a, ...was } = before ?? {};
    const { checkedAt: _b, ...is } = record;
    if (!due && !this.#dirty && before && JSON.stringify(was) === JSON.stringify(is)) return true;
    try {
      this.#store.save(this.#all());
      this.#dirty = false;
      return true;
    } catch (error) {
      this.#dirty = true;
      this.#logger.warn?.('kiosk.lock.save_failed', { deviceId, error: error?.message });
      return false;
    }
  }

  #all() {
    if (this.#records) return this.#records;
    let saved = null;
    try { saved = this.#store.load(); } catch (error) {
      this.#logger.warn?.('kiosk.lock.load_failed', { error: error?.message });
      return null;
    }
    this.#records = { ...saved };
    return this.#records;
  }

  #devices() {
    try { return this.#readDevices() ?? {}; } catch (error) {
      this.#logger.warn?.('kiosk.lock.devices_unreadable', { error: error?.message });
      return {};
    }
  }

  #watched() {
    return Object.entries(this.#devices()).filter(([, device]) => device?.expected_lock && this.#isKiosk(device));
  }
}
