/**
 * The hardware every device can see (hardware-manifest.v1), kept and named for the household.
 *
 * A device only says what it sees now. What it listed before stays here for 30 days, as not connected. Times are this
 * server's, because a device's clock can be wrong or missing.
 */
import { parseManifest } from '#shared-contracts/devices/hardwareManifest.mjs';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const KEPT_MS = 30 * DAY_MS;
/** How far a device's clock may be from this one. */
const NEAR_MS = 10 * MINUTE_MS;

const near = (time, now) => Math.abs(Date.parse(time) - now) <= NEAR_MS;
const byKey = (a, b) => (a.key < b.key ? -1 : Number(a.key > b.key));
const count = sections => Object.values(sections ?? {}).reduce((sum, section) => sum + (Array.isArray(section?.items) ? section.items.length : 0), 0);
const kept = now => item => now - Date.parse(item.lastSeenAt) <= KEPT_MS;

/** What is connected is seen now, so its time says nothing and would be a change in every report. */
function listed({ lastSeenAt, ...item }, now) {
  return item.connected || !(Date.parse(lastSeenAt) <= now + NEAR_MS) ? item : { ...item, lastSeenAt };
}

/** One interface as it was just reported, with what was listed before. `before` was received at `beforeAt`. */
function merge({ state, reason, items = [] }, before, beforeAt, now) {
  const here = new Set(items.map(item => item.key));
  const gone = [...(before?.items ?? []).map(item => ({ ...item, lastSeenAt: beforeAt })), ...(before?.gone ?? [])]
    .filter(item => !here.has(item.key)).filter(kept(now))
    // Nobody looked when it could not be read, so the last answer stands.
    .map(item => (state === 'read' ? { ...item, connected: false } : item));
  return { state, ...(reason && { reason }), items: items.map(item => listed(item, now)).sort(byKey), gone: gone.sort(byKey) };
}

export class HardwareManifests {
  #store;
  #names;
  #clock;
  #logger;
  #homes = new Map();
  #warned = new Map();

  /**
   * @param {object} deps
   * @param {import('../ports/IHardwareManifestStore.mjs').IHardwareManifestStore} deps.store
   * @param {import('./HardwareNames.mjs').HardwareNames} deps.names
   */
  constructor({ store, names, clock = Date, logger = null }) {
    this.#store = store;
    this.#names = names;
    this.#clock = clock;
    this.#logger = logger;
  }

  /** Keeps what a device says it can see. Returns false for something that is no manifest. */
  receive(householdId, deviceId, raw) {
    const manifest = parseManifest(raw);
    if (!manifest) {
      this.#warn(deviceId, 'hardware.manifest.refused', { schema: typeof raw?.schema === 'string' ? raw.schema.slice(0, 40) : null });
      return false;
    }
    const [before, after] = [count(raw.interfaces), count(manifest.interfaces)];
    if (after < before) this.#warn(deviceId, 'hardware.manifest.dropped', { before, after });
    else this.#warned.delete(deviceId);

    const home = this.#home(householdId);
    const now = this.#clock.now();
    const last = home.devices.get(deviceId);
    const interfaces = Object.fromEntries(Object.entries(manifest.interfaces)
      .map(([kind, section]) => [kind, merge(section, last?.interfaces[kind], last?.receivedAt, now)]));
    // Taken out first, so the map is in order of arrival.
    home.devices.delete(deviceId);
    home.devices.set(deviceId, { receivedAt: new Date(now).toISOString(),
      ...(near(manifest.readAt, now) && { readAt: manifest.readAt }), interfaces });
    home.current.add(deviceId);
    const changed = JSON.stringify(interfaces) !== JSON.stringify(last?.interfaces);
    // Once a day for the times: after a restart they say when something was last listed.
    if (changed || home.unsaved || now - home.savedAt >= DAY_MS) this.#save(householdId, home, now);
    return true;
  }

  /** Every device's last list, with the household's names. */
  list(householdId) {
    const { devices, current } = this.#home(householdId);
    const now = this.#clock.now();
    const nameOf = this.#names.lookup(householdId);
    // One serial or address is one piece of equipment, and it is where it was reported last.
    const holder = new Map();
    for (const [id, { interfaces }] of devices) {
      for (const { items } of Object.values(interfaces)) {
        for (const item of items) if (item.basis === 'id' && item.connected) holder.set(item.key, id);
      }
    }
    const show = (id, { receivedAt, interfaces }) => Object.fromEntries(Object.entries(interfaces).map(([kind, { items, gone, ...state }]) => {
      const elsewhere = item => item.connected && holder.has(item.key) && holder.get(item.key) !== id;
      const past = [...items.filter(elsewhere).map(item => ({ ...item, lastSeenAt: receivedAt })), ...gone]
        .filter(kept(now)).map(item => (elsewhere(item) ? { ...item, connected: false } : item));
      const rows = [...items.filter(item => !elsewhere(item)), ...past].sort(byKey);
      return [kind, { ...state, items: rows.map(({ name = null, ...item }) => ({ ...item, name: nameOf(id, item.key), reportedName: name })) }];
    }));
    return { devices: [...devices].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, device]) => (
      { id, readAt: device.readAt ?? null, current: current.has(id), interfaces: show(id, device) })) };
  }

  /** A household's devices, read from the store once. `current` has those that reported since then. */
  #home(householdId) {
    let home = this.#homes.get(householdId);
    if (!home) {
      let saved = {};
      try { saved = this.#store.load(householdId) ?? {}; } catch (error) {
        this.#logger?.warn?.('hardware.manifests.unreadable', { error: error.code ?? error.name });
      }
      const devices = Object.entries(saved).sort(([, a], [, b]) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
      home = { devices: new Map(devices), current: new Set(), savedAt: Date.parse(devices.at(-1)?.[1].receivedAt) || 0, unsaved: false };
      this.#homes.set(householdId, home);
    }
    return home;
  }

  #save(householdId, home, now) {
    try {
      this.#store.save(householdId, Object.fromEntries(home.devices));
      Object.assign(home, { savedAt: now, unsaved: false });
    } catch (error) {
      if (!home.unsaved) this.#logger?.warn?.('hardware.manifests.save-failed', { error: error.message });
      home.unsaved = true;
    }
  }

  /** The same trouble comes with every report, so it is said once. */
  #warn(deviceId, event, data) {
    const said = JSON.stringify([event, data]);
    if (this.#warned.get(deviceId) === said) return;
    this.#warned.set(deviceId, said);
    this.#logger?.warn?.(event, { deviceId, ...data });
  }
}
