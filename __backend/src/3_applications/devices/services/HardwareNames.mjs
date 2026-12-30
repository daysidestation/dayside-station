/**
 * What the household calls the equipment attached to its stations.
 *
 * A station reports what a piece of equipment is (its `key`), and the key shows what it stands on. The name is kept here,
 * so a rename needs no new build.
 *
 * - `id`: the device has a serial of its own. Its name is the household's and goes with it to any station.
 * - `model` or `place`: another station can report the same key for another device. Its name is that station's.
 *
 * Names are only decoration on the hardware answer: without a usable names file it falls back to the labels.
 */
import { InvalidInputError, MissingResourceError, StateConflictError } from '#apps/common/errors/SemanticErrors.mjs';
import { hardwareId } from '#shared-contracts/devices/deviceReport.mjs';
import { basisOf, hardwareKey } from '#shared-contracts/devices/hardwareKey.mjs';

const MAX_NAME = 64;
const NEW = 'New device';
const UNUSABLE = ['YAML_MALFORMED', 'YAML_WRONG_SHAPE'];

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (map, key) => (isMap(map) && Object.hasOwn(map, key) && isMap(map[key]) ? map[key] : {});
const line = (value, max) => (typeof value === 'string' && value.trim() && value.trim().length <= max
  && !/[\x00-\x1f\x7f]/.test(value.trim()) ? value.trim() : undefined);

/** The usable parts of one saved entry. People edit the file, so nothing in it is taken as given. */
function entryOf(saved, key) {
  const { name, icon, note } = own(saved, key);
  return { name: line(name, MAX_NAME), icon: line(icon, 40), note: line(note, 160) };
}

/** The entry that counts for a key on one station: the household's for a device with an ID of its own, else the station's. */
const entryIn = ({ names, hosts }, host, key) => entryOf(basisOf(key) === 'id' ? names : own(hosts, host), key);

const fallback = row => row.label || row.model || NEW;
const CONNECTED = { present: true, connected: true, missing: false, disconnected: false };
const connected = state => (Object.hasOwn(CONNECTED, state ?? '') ? CONNECTED[state] : null);

/** The file with one entry changed, without the maps that this leaves empty. */
const filled = map => Object.fromEntries(Object.entries(map).filter(([, value]) => !isMap(value) || Object.keys(value).length));
const withEntry = (map, key, change) => filled({ ...(isMap(map) ? map : {}), [key]: change(own(map, key)) });

/** A row for what has a name and is not in any report. */
const missing = (key, keyBasis, name, connectedNow) => ({ state: false,
  row: { key, keyBasis, name, label: NEW, kind: null, location: null, connected: connectedNow } });

/** What needs a name first, and hubs and controllers after the rest. */
function listed({ host, online }, rows) {
  const last = row => Number(Boolean(row.name)) * 2 + Number(['hub', 'controller'].includes(row.kind));
  return { host, online, equipment: rows.sort((a, b) => last(a) - last(b)
    || (a.name ?? a.label).localeCompare(b.name ?? b.label) || a.key.localeCompare(b.key)) };
}

export class HardwareNames {
  #store;
  #reports;
  #logger;
  #unreadable = false;

  /**
   * @param {object} deps
   * @param {import('../ports/IHardwareNamesStore.mjs').IHardwareNamesStore} deps.store
   * @param {object} deps.reports DeviceReportService
   */
  constructor({ store, reports, logger = null }) {
    this.#store = store;
    this.#reports = reports;
    this.#logger = logger;
  }

  /** The household's names and each station's. A file that is missing or cannot be used is the same as no names. */
  #saved(householdId) {
    let saved = null;
    try {
      saved = this.#store.read(householdId);
      this.#unreadable = false;
    } catch (error) {
      // Read every few seconds, so said once. The message can quote the file, so only its kind is logged.
      if (!this.#unreadable) this.#logger?.warn?.('hardware.names.unreadable', { error: error.code ?? error.name });
      this.#unreadable = true;
    }
    return { names: own(saved, 'names'), hosts: own(saved, 'hosts') };
  }

  /** Reads the names once. @returns {(host: string, key: string) => string | null} the household's name for what a device sees */
  lookup(householdId) {
    const saved = this.#saved(householdId);
    return (host, key) => entryIn(saved, host, key).name ?? null;
  }

  /** One station's hardware with its names in `label`. Rows without a key, as an older box sends, stay as they are. */
  apply(householdId, host, hardware) {
    const saved = this.#saved(householdId);
    const named = row => {
      if (!row.key) return row;
      const { name, icon, note } = entryIn(saved, host, row.key);
      return { ...row, label: name ?? fallback(row), ...(name && { named: true }), ...(icon && { icon }), ...(note && { note }) };
    };
    return { ...hardware, slots: hardware.slots.map(named), topology: hardware.topology.map(named) };
  }

  /** What one station last reported, by key, or null when it has not reported. */
  #reported({ names, hosts }, householdId, host) {
    const hardware = this.#reports.hardware(host, householdId);
    if (!hardware) return null;
    const online = !hardware.offline;
    const rows = new Map();
    const add = (row, kind, state) => {
      if (!row.key) return;
      const before = rows.get(row.key);
      if (before) {
        // A slot can be waiting for a device that is in another port. It is here, with the slot's label.
        if (before.state === false && connected(state)) {
          before.state = true;
          Object.assign(before.row, { location: row.location || null, connected: online ? true : null });
        }
        return;
      }
      const keyBasis = basisOf(row.key);
      const name = entryIn({ names, hosts }, host, row.key).name ?? null;
      // An empty socket is not equipment, unless somebody named what belongs there.
      if (kind.socket && connected(state) === false && !name) return;
      rows.set(row.key, { state: connected(state), row: { key: row.key, ...(row.keyShared && { keyShared: true }), keyBasis, name,
        label: fallback(row), kind: kind.name ?? null, location: row.location || null, connected: online ? connected(state) : null } });
    };
    const kinds = new Map(hardware.roles.map(role => [role.id, role.kind]));
    // The same device is a slot and a topology row. The slot has the better label and place.
    for (const slot of hardware.slots) add(slot, { name: kinds.get(slot.role) }, slot.presence);
    // The fast half of a USB 3 hub is already listed.
    for (const row of hardware.topology) if (!row.sameHubAs) add(row, { name: row.kind, socket: true }, row.state);
    return { host, online, ageMs: hardware.ageMs, rows };
  }

  /** Every station that reported or has names of its own, and the household-wide names. */
  #look(householdId) {
    const saved = this.#saved(householdId);
    const reported = this.#reports.hardwareHosts(householdId).map(host => this.#reported(saved, householdId, host)).filter(Boolean);
    const stations = new Map(reported.map(station => [station.host, station]));
    for (const host of Object.keys(saved.hosts).filter(hardwareId)) {
      if (!stations.has(host)) stations.set(host, { host, online: false, ageMs: Infinity, rows: new Map() });
    }
    const everywhere = new Set(Object.keys(saved.names).filter(key => hardwareKey(key) && entryOf(saved.names, key).name));
    for (const { rows } of reported) for (const { row } of rows.values()) if (row.keyBasis === 'id') everywhere.add(row.key);
    // What has a name and is not connected now. An entry a station still has for a household-wide key is not used.
    for (const { host, online, rows } of stations.values()) {
      const mine = own(saved.hosts, host);
      for (const key of Object.keys(mine)) {
        const { name } = entryOf(mine, key);
        if (hardwareKey(key) && name && !rows.has(key) && !everywhere.has(key)) rows.set(key, missing(key, basisOf(key), name, online ? false : null));
      }
    }
    return { saved, everywhere, stations };
  }

  /** What one station has attached and what has a name there, or null for a station with neither. */
  equipment(householdId, host) {
    const station = this.#look(householdId).stations.get(host);
    return station ? listed(station, [...station.rows.values()].map(({ row }) => row)) : null;
  }

  /**
   * Every station with equipment, what still needs a name first. A device with a serial of its own is on one of them
   * only: the one that has it now. A named one that no station reports comes last, under `host: null`.
   */
  stations(householdId) {
    const { saved, everywhere, stations } = this.#look(householdId);
    const all = [...stations.values()].sort((a, b) => a.host.localeCompare(b.host));
    const keeper = new Map();
    // Has it, had it when last heard, says it is missing. The latest report decides between stations out of touch.
    const rank = (station, { state }) => (state === false ? 2 : Number(!(station.online && state)));
    for (const station of all) {
      for (const [key, entry] of station.rows) {
        if (entry.row.keyBasis !== 'id') continue;
        const mine = { host: station.host, rank: rank(station, entry), age: station.online ? 0 : station.ageMs };
        const best = keeper.get(key);
        if (!best || mine.rank < best.rank || (mine.rank === best.rank && mine.age < best.age)) keeper.set(key, mine);
      }
    }
    const lists = all.map(station => listed(station, [...station.rows.values()].map(({ row }) => row)
      .filter(row => row.keyBasis !== 'id' || keeper.get(row.key).host === station.host)));
    const nowhere = [...everywhere].filter(key => !keeper.has(key)).map(key => missing(key, 'id', entryOf(saved.names, key).name, false).row);
    return { stations: [...lists, listed({ host: null, online: false }, nowhere)].filter(station => station.equipment.length) };
  }

  /**
   * Saves one name; an empty one takes it away. Answers with the stations as they are then. What the key stands on
   * decides where the name goes, so the caller only says what it saw. `host` is null for what no station reports.
   */
  rename(householdId, { host, key, name } = {}) {
    if ((host !== null && !hardwareId(host)) || !hardwareKey(key)) throw new InvalidInputError('Choose a piece of equipment from the list.');
    if (name !== null && typeof name !== 'string') throw new InvalidInputError('Enter a name.');
    const chosen = name?.trim() || null;
    if (chosen && !line(chosen, MAX_NAME)) throw new InvalidInputError(`Enter a name of up to ${MAX_NAME} characters, on one line.`);
    const { everywhere, stations } = this.#look(householdId);
    const row = stations.get(host)?.rows.get(key)?.row;
    // It can have moved to another station since the list was read. Its name is the household's there too.
    if (!row && !everywhere.has(key)) throw new MissingResourceError('This equipment is no longer listed.');
    const owner = row && row.keyBasis !== 'id' ? host : null;
    const entry = ({ name: _before, ...rest }) => (chosen ? { name: chosen, ...rest } : rest);
    try {
      this.#store.update(householdId, saved => filled(owner === null
        ? { ...saved, names: withEntry(saved.names, key, entry) }
        : { ...saved, hosts: withEntry(saved.hosts, owner, map => withEntry(map, key, entry)) }));
    } catch (error) {
      if (!UNUSABLE.includes(error.code)) throw error;
      throw new StateConflictError('The names file is damaged, so nothing was saved. Repair hardware/hardware-names.yml first.');
    }
    this.#logger?.info?.('hardware.name.saved', { host: owner, basis: basisOf(key), cleared: !chosen });
    return this.stations(householdId);
  }
}
