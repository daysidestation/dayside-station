/**
 * What the household calls the equipment attached to its stations.
 *
 * A station reports what a piece of equipment is (its `key`); the name is kept here, so a rename needs no new build
 * and follows the equipment to another port. A name belongs to one key on one station. Another device in its place has
 * another key, so it never takes the name over.
 *
 * Names are only decoration on the hardware answer: without a usable names file it falls back to the labels.
 */
import { InvalidInputError, MissingResourceError, StateConflictError } from '#apps/common/errors/SemanticErrors.mjs';
import { hardwareId, hardwareKey } from '#shared-contracts/devices/deviceReport.mjs';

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

const fallback = row => row.label || row.model || NEW;
const CONNECTED = { present: true, connected: true, missing: false, disconnected: false };
const connected = state => CONNECTED[state] ?? null;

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

  /** Every station's names. A file that is missing or cannot be used is the same as no names. */
  #saved(householdId) {
    try {
      const hosts = this.#store.read(householdId);
      this.#unreadable = false;
      return isMap(hosts) ? hosts : {};
    } catch (error) {
      // Read every few seconds, so said once. The message can quote the file, so only its kind is logged.
      if (!this.#unreadable) this.#logger?.warn?.('hardware.names.unreadable', { error: error.code ?? error.name });
      this.#unreadable = true;
      return {};
    }
  }

  /** One station's hardware with its names in `label`. Rows without a key, as an older box sends, stay as they are. */
  apply(householdId, host, hardware) {
    const saved = own(this.#saved(householdId), host);
    const named = row => {
      if (!row.key) return row;
      const { name, icon, note } = entryOf(saved, row.key);
      return { ...row, label: name ?? fallback(row), ...(name && { named: true }), ...(icon && { icon }), ...(note && { note }) };
    };
    return { ...hardware, slots: hardware.slots.map(named), topology: hardware.topology.map(named) };
  }

  /** What one station has attached and what has a name there, or null for a station with neither. */
  equipment(householdId, host) {
    const hosts = this.#saved(householdId);
    const saved = own(hosts, host);
    const hardware = this.#reports.hardware(host, householdId);
    if (!hardware && !Object.hasOwn(hosts, host)) return null;
    const online = Boolean(hardware) && !hardware.offline;
    const rows = new Map();
    const add = (row, kind, state) => {
      if (!row.key || rows.has(row.key)) return;
      rows.set(row.key, { key: row.key, ...(row.keyShared && { keyShared: true }), name: entryOf(saved, row.key).name ?? null,
        label: fallback(row), kind, location: row.location || null, connected: online ? connected(state) : null });
    };
    const kinds = new Map(hardware?.roles.map(role => [role.id, role.kind]));
    // The same device is a slot and a topology row. The slot has the better label and place.
    for (const slot of hardware?.slots ?? []) add(slot, kinds.get(slot.role), slot.presence);
    for (const row of hardware?.topology ?? []) {
      if (row.sameHubAs) continue; // The fast half of a USB 3 hub that is already listed.
      // An empty socket is not equipment, unless somebody named what belongs there.
      if (connected(row.state) !== false || entryOf(saved, row.key).name) add(row, row.kind, row.state);
    }
    for (const key of Object.keys(saved)) {
      if (hardwareKey(key) && entryOf(saved, key).name) add({ key }, null, 'missing');
    }
    const last = row => Number(Boolean(row.name)) * 2 + Number(['hub', 'controller'].includes(row.kind));
    return { host, online, equipment: [...rows.values()].sort((a, b) => last(a) - last(b)
      || (a.name ?? a.label).localeCompare(b.name ?? b.label) || a.key.localeCompare(b.key)) };
  }

  /** Every station with equipment, what still needs a name first. */
  stations(householdId) {
    const hosts = new Set([...this.#reports.hardwareHosts(householdId), ...Object.keys(this.#saved(householdId)).filter(hardwareId)]);
    return { stations: [...hosts].sort().map(host => this.equipment(householdId, host)).filter(station => station.equipment.length) };
  }

  /** Saves one name; an empty one takes it away. Answers with the stations as they are then. */
  rename(householdId, { host, key, name } = {}) {
    if (!hardwareId(host) || !hardwareKey(key)) throw new InvalidInputError('Choose a piece of equipment from the list.');
    if (name !== null && typeof name !== 'string') throw new InvalidInputError('Enter a name.');
    const chosen = name?.trim() || null;
    if (chosen && !line(chosen, MAX_NAME)) throw new InvalidInputError(`Enter a name of up to ${MAX_NAME} characters, on one line.`);
    if (!this.equipment(householdId, host)?.equipment.some(row => row.key === key)) {
      throw new MissingResourceError('The station no longer lists this equipment.');
    }
    try {
      this.#store.update(householdId, hosts => {
        const { [key]: entry, ...others } = own(hosts, host);
        const { name: _before, ...rest } = isMap(entry) ? entry : {};
        const next = chosen ? { name: chosen, ...rest } : rest;
        return { ...hosts, [host]: { ...others, ...(Object.keys(next).length && { [key]: next }) } };
      });
    } catch (error) {
      if (!UNUSABLE.includes(error.code)) throw error;
      throw new StateConflictError('The names file is damaged, so nothing was saved. Repair hardware/hardware-names.yml first.');
    }
    this.#logger?.info?.('hardware.name.saved', { host, key, cleared: !chosen });
    return this.stations(householdId);
  }
}
