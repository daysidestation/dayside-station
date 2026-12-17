import { cooldownUntil, localDayKey, isHold } from '#domains/shutdown/kioskCooldown.mjs';

/** Friction lockouts: 10 min, then 30 min, then held to local midnight. */
export class KioskCooldownService {
  #repo; #notify; #timezone; #clock; #logger; #onChanged; #chain = Promise.resolve();
  constructor({ repo, notify = async () => {}, timezone, clock = { now: () => Date.now() }, logger = console, onChanged = () => {} } = {}) {
    if (!repo) throw new Error('KioskCooldownService: repo required');
    if (typeof timezone !== 'string' || !timezone) throw new Error('KioskCooldownService: timezone required');
    try { new Intl.DateTimeFormat('en-CA', { timeZone: timezone }); }
    catch { throw new Error(`KioskCooldownService: unknown timezone ${timezone}`); }
    this.#repo = repo; this.#notify = notify; this.#timezone = timezone; this.#clock = clock;
    this.#logger = logger; this.#onChanged = onChanged ?? (() => {});
  }
  #serial(fn) {
    const run = this.#chain.then(fn);
    this.#chain = run.catch(() => {});
    return run;
  }
  async #changed() {
    try { await this.#onChanged(); }
    catch (error) { this.#logger.warn?.('kiosk.cooldown.on_changed_failed', { error: error.message }); }
  }
  trip({ deviceId, kind, score }) {
    return this.#serial(async () => {
      const now = this.#clock.now();
      const doc = await this.#repo.read();
      const prior = doc.devices?.[deviceId];
      if (prior && Date.parse(prior.locked_until) > now) return null;
      const day = localDayKey(now, this.#timezone);
      const lockoutsToday = prior && prior.day === day ? Number(prior.count_today) || 0 : 0;
      const { lockedUntil, hold } = cooldownUntil({ now, lockoutsToday, timezone: this.#timezone });
      const record = {
        locked_at: new Date(now).toISOString(), locked_until: new Date(lockedUntil).toISOString(),
        kind, score, day, count_today: lockoutsToday + 1, released_by: null,
      };
      await this.#repo.save({ ...doc, devices: { ...doc.devices, [deviceId]: record } });
      this.#logger.info?.('kiosk.cooldown.started', { deviceId, kind, score, lockedUntil: record.locked_until, hold, countToday: record.count_today });
      try { await this.#notify({ deviceId, kind, lockedAt: record.locked_at, lockedUntil: record.locked_until, hold }); }
      catch (error) { this.#logger.warn?.('kiosk.cooldown.notify_failed', { deviceId, error: error.message }); }
      await this.#changed();
      return record;
    });
  }
  #view(record, hold) {
    return { lockedAt: record.locked_at, lockedUntil: record.locked_until, kind: record.kind, hold, source: 'friction' };
  }
  #isHold(record) {
    return isHold(record.count_today);
  }
  async active(deviceId, now = this.#clock.now()) {
    const doc = await this.#repo.read();
    const r = doc.devices?.[deviceId];
    if (!r || typeof r !== 'object' || !(Date.parse(r.locked_until) > now)) return null;
    return this.#view(r, this.#isHold(r));
  }
  release({ deviceId, actorId }) {
    return this.#serial(async () => {
      const now = this.#clock.now();
      const doc = await this.#repo.read();
      const r = doc.devices?.[deviceId];
      if (!r || !(Date.parse(r.locked_until) > now)) return false;
      await this.#repo.save({ ...doc, devices: { ...doc.devices, [deviceId]: { ...r, locked_until: new Date(now).toISOString(), released_by: actorId ?? null } } });
      this.#logger.info?.('kiosk.cooldown.released', { deviceId, actorId });
      await this.#changed();
      return true;
    });
  }
  async list(now = this.#clock.now()) {
    const doc = await this.#repo.read();
    const out = [];
    for (const [deviceId, r] of Object.entries(doc.devices ?? {})) {
      if (r && typeof r === 'object' && Date.parse(r.locked_until) > now) out.push({ deviceId, ...this.#view(r, this.#isHold(r)) });
    }
    return out;
  }
}
