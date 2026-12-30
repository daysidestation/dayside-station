/**
 * The hardware every device can see (hardware-manifest.v1), kept and named for the household.
 *
 * A device only says what it sees now. What it listed before stays here for 30 days, as not connected, and so does a
 * device that no longer reports. Times are this server's, because a device's clock can be wrong or missing.
 */
import { parseManifest } from '#shared-contracts/devices/hardwareManifest.mjs';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const KEPT_MS = 30 * DAY_MS;
const MAX_GONE = 256;
/** How far a device's clock may be from this one. */
const NEAR_MS = 10 * MINUTE_MS;
/** A device that sent no manifest for this long is not known to see now what it listed. */
const CURRENT_MS = 10 * MINUTE_MS;

const near = (time, now) => Math.abs(Date.parse(time) - now) <= NEAR_MS;
const byKey = (a, b) => (a.key < b.key ? -1 : Number(a.key > b.key));
const count = sections => Object.values(sections ?? {}).reduce((sum, section) => sum + (Array.isArray(section?.items) ? section.items.length : 0), 0);
const kept = now => item => now - Date.parse(item.lastSeenAt) <= KEPT_MS;
const heard = (device, now) => now - Date.parse(device.receivedAt) <= KEPT_MS;
const recent = (device, now) => Boolean(device) && Math.abs(now - Date.parse(device.receivedAt)) <= CURRENT_MS;
const newest = gone => [...gone].sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt) || byKey(a, b)).slice(0, MAX_GONE).sort(byKey);
/** What makes one list different from another. A later time alone does not. */
const content = interfaces => JSON.stringify(interfaces, (name, value) => (name === 'lastSeenAt' ? undefined : value));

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
  return { state, ...(reason && { reason }), items: items.map(item => listed(item, now)).sort(byKey), gone: newest(gone) };
}

/** The equipment a device has now that is one of a kind: a serial or an address. */
const ownKeys = device => Object.values(device?.interfaces ?? {}).flatMap(section => section.items)
  .filter(item => item.basis === 'id' && item.connected).map(item => item.key);

/** What was received while the saved lists could not be read, with those lists as its past. `looked` has the interfaces read since. */
function join(device, saved, looked, now) {
  if (!saved) return device;
  const interfaces = Object.fromEntries(Object.entries(device.interfaces).map(([kind, section]) => {
    const known = new Set(section.gone.map(item => item.key));
    const { gone } = merge({ ...section, ...(looked.has(kind) && { state: 'read' }) }, saved.interfaces[kind], saved.receivedAt, now);
    return [kind, { ...section, gone: newest([...section.gone, ...gone.filter(item => !known.has(item.key))]) }];
  }));
  return { ...device, interfaces };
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
    const device = { receivedAt: new Date(now).toISOString(), ...(near(manifest.readAt, now) && { readAt: manifest.readAt }), interfaces };
    home.devices.set(deviceId, device);
    home.current.add(deviceId);
    if (!home.loaded) {
      const looked = home.looked.get(deviceId) ?? new Set();
      for (const [kind, { state }] of Object.entries(interfaces)) if (state === 'read') looked.add(kind);
      home.looked.set(deviceId, looked);
    }
    const moved = this.#hold(home, deviceId, ownKeys(device), now);
    const changed = moved || content(interfaces) !== content(last?.interfaces);
    // Once a day for the times: after a restart they say when something was last listed.
    if (changed || home.unsaved || Math.abs(now - home.savedAt) >= DAY_MS) this.#save(householdId, home, now);
    return true;
  }

  /**
   * One serial or address is one piece of equipment, and it is where it was listed last. Returns whether a move must be
   * written: while the device in the file still keeps listing it too, both have it, and that is no news.
   */
  #hold({ devices, holders, savedHolders }, deviceId, keys, now) {
    let moved = false;
    for (const key of keys) {
      holders.set(key, deviceId);
      const saved = savedHolders.get(key);
      const both = recent(devices.get(saved), now) && ownKeys(devices.get(saved)).includes(key);
      if (saved !== deviceId && !both) moved = true;
    }
    return moved;
  }

  /** Every device's last list, with the household's names. */
  list(householdId) {
    const { devices, current, holders } = this.#home(householdId);
    const now = this.#clock.now();
    const nameOf = this.#names.lookup(householdId);
    const show = (id, { receivedAt, interfaces }) => Object.fromEntries(Object.entries(interfaces).map(([kind, { items, gone, ...state }]) => {
      const elsewhere = item => item.basis === 'id' && item.connected && holders.has(item.key) && holders.get(item.key) !== id;
      const past = [...items.filter(elsewhere).map(item => ({ ...item, lastSeenAt: receivedAt })), ...gone]
        .filter(kept(now)).map(item => (elsewhere(item) ? { ...item, connected: false } : item));
      const rows = [...items.filter(item => !elsewhere(item)), ...past].sort(byKey);
      return [kind, { ...state, items: rows.map(({ name = null, ...item }) => ({ ...item, name: nameOf(id, item.key), reportedName: name })) }];
    }));
    return { devices: [...devices].filter(([, device]) => heard(device, now)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, device]) => (
      { id, readAt: device.readAt ?? null, receivedAt: device.receivedAt,
        current: current.has(id) && recent(device, now), interfaces: show(id, device) })) };
  }

  /**
   * A household's devices, read from the store once. `current` has those that reported since then, `holders` the device
   * each piece of equipment was listed by last. Until the store can be read, reports are only kept in memory.
   */
  #home(householdId) {
    let home = this.#homes.get(householdId);
    if (!home) {
      home = { devices: new Map(), current: new Set(), holders: new Map(), savedHolders: new Map(), savedAt: 0,
        loaded: false, unread: false, unsaved: false, looked: new Map() };
      this.#homes.set(householdId, home);
    }
    if (!home.loaded) this.#load(householdId, home);
    return home;
  }

  #load(householdId, home) {
    let saved;
    try { saved = this.#store.load(householdId) ?? { devices: {}, holders: {} }; } catch (error) {
      if (!home.unread) this.#logger?.warn?.('hardware.manifests.unreadable', { error: error.code ?? error.name });
      home.unread = true;
      return;
    }
    const now = this.#clock.now();
    const devices = new Map(Object.entries(saved.devices));
    // Reports that came in before this are written with the next one.
    const savedAt = home.devices.size ? 0 : Math.max(0, ...[...devices.values()].map(device => Date.parse(device.receivedAt)));
    for (const [id, device] of home.devices) devices.set(id, join(device, devices.get(id), home.looked.get(id), now));
    const savedHolders = new Map(Object.entries(saved.holders));
    Object.assign(home, { devices, savedHolders, holders: new Map([...savedHolders, ...home.holders]), savedAt, loaded: true });
  }

  #save(householdId, home, now) {
    if (!home.loaded) return;
    for (const [id, device] of home.devices) if (!heard(device, now)) { home.devices.delete(id); home.current.delete(id); }
    const known = new Set([...home.devices.values()].flatMap(device => Object.values(device.interfaces))
      .flatMap(({ items, gone }) => [...items, ...gone]).map(item => item.key));
    for (const key of home.holders.keys()) if (!known.has(key)) home.holders.delete(key);
    try {
      this.#store.save(householdId, { devices: Object.fromEntries(home.devices), holders: Object.fromEntries(home.holders) });
      Object.assign(home, { savedAt: now, savedHolders: new Map(home.holders), unsaved: false });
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
