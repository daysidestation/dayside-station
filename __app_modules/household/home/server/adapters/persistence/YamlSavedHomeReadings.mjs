/**
 * YamlSavedHomeReadings — the house as a file describes it, for a household
 * whose home platform is not connected. It implements both home ports
 * (IHomeEntityGateway and IHomeHistoryGateway) over one document,
 * `household/home/saved-readings.yml`:
 *
 *   rooms: [{ id: kitchen, name: Kitchen }]
 *   entities:
 *     - id: light.kitchen
 *       name: Kitchen light
 *       room: kitchen
 *       device_class: null      # optional
 *       unit: null              # optional
 *       history: [['2027-01-01T08:00:00.000Z', 'on'], …]   # oldest first
 *
 * An entity's current state is its newest reading that is not in the future.
 * No file means no rooms and no readings, which the dashboard reports as
 * "not connected" rather than as a failure.
 *
 * @module adapters/persistence/YamlSavedHomeReadings
 */

import { InfrastructureError } from '#system/utils/errors/index.mjs';

const DOCUMENT_PATH = 'home/saved-readings';

const isEntry = (raw) => typeof raw?.id === 'string' && raw.id.includes('.');

function seriesOf(raw, untilMs) {
  return (Array.isArray(raw.history) ? raw.history : [])
    .map((point) => ({ t: Date.parse(point?.[0]), v: point?.[1] ?? null }))
    .filter((point) => Number.isFinite(point.t) && point.t <= untilMs);
}

export class YamlSavedHomeReadings {
  #dataService;
  #householdId;
  #clock;

  constructor({ dataService, configService, householdId, clock = Date.now } = {}) {
    if (!dataService) {
      throw new InfrastructureError('YamlSavedHomeReadings requires dataService', {
        code: 'MISSING_DEPENDENCY', dependency: 'dataService',
      });
    }
    this.#dataService = dataService;
    this.#householdId = householdId || configService?.getDefaultHouseholdId?.() || 'default';
    this.#clock = clock;
  }

  async listReadings() {
    const now = this.#clock();
    return this.#entries().map((raw) => {
      const latest = seriesOf(raw, now).at(-1);
      return {
        entityId: raw.id,
        state: latest?.v == null ? null : String(latest.v),
        name: raw.name || null,
        deviceClass: raw.device_class || null,
        unit: raw.unit || null,
        lastChanged: latest ? new Date(latest.t).toISOString() : null,
        detail: {},
      };
    });
  }

  async listRooms() {
    const { rooms } = this.#document();
    return {
      rooms: (Array.isArray(rooms) ? rooms : []).filter((room) => room?.id && room?.name),
      assignments: Object.fromEntries(this.#entries().filter((raw) => raw.room).map((raw) => [raw.id, raw.room])),
    };
  }

  /** The whole series up to the window's end: the point before the window says how it opened. */
  async readHistory(entityIds, { endMs = null } = {}) {
    const until = Math.min(endMs ?? Infinity, this.#clock());
    return new Map(this.#entries()
      .filter((raw) => entityIds.includes(raw.id))
      .map((raw) => [raw.id, seriesOf(raw, until)]));
  }

  #document() {
    return this.#dataService.household.read(DOCUMENT_PATH, this.#householdId) || {};
  }

  #entries() {
    const { entities } = this.#document();
    return (Array.isArray(entities) ? entities : []).filter(isEntry);
  }
}

export default YamlSavedHomeReadings;
