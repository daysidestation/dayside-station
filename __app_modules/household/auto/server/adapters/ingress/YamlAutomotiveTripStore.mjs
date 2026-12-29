import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import yaml from 'js-yaml';
import { IAutomotiveTripStore } from "../../application/ports/IAutomotiveTripStore.mjs";
import { keepUnreadableCopy, readDirectoryAsync, readTextFromPathAsync, writeFileAtomic } from '#system/utils/FileIO.mjs';
import { formatLocalTimestamp } from '#domains/core/utils/time.mjs';

const sanitize = (value) => String(value).replace(/[^a-zA-Z0-9_-]/g, '_');

/** A value as it reads back from its file. */
const plain = (value) => yaml.load(yaml.dump(value, { noRefs: true }));
const previousMonth = (month) => {
  const [year, number] = month.split('-').map(Number);
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, '0')}`;
};

export function automotiveTripStorageKey(trip, timezone) {
  const stamp = trip.meta.started ? new Date(trip.meta.started) : new Date(trip.meta.received);
  const [day, clock] = formatLocalTimestamp(stamp, timezone).split(' ');
  const hhmm = clock.slice(0, 5).replace(':', '');
  const prefix = trip.meta.started ? '' : 'unknown_';
  return { month: day.slice(0, 7), fileName: `${prefix}${day}_${hhmm}_${sanitize(trip.meta.trip_id)}.yml` };
}

export function automotiveTripRelativePath(trip, timezone) {
  const key = automotiveTripStorageKey(trip, timezone);
  return `${key.month}/${key.fileName}`;
}

export const encodeAutomotiveTrip = trip => yaml.dump(trip, { noRefs: true, flowLevel: 2, lineWidth: -1 });

export class YamlAutomotiveTripStore extends IAutomotiveTripStore {
  constructor({ root }) { super(); if (!root) throw new Error('YamlAutomotiveTripStore requires root'); this.root = root; }

  #location(vehicleId, { month, fileName }) {
    const reference = `trips/${month}/${fileName}`;
    return { reference, file: path.join(this.root, sanitize(vehicleId), 'trips', month, fileName) };
  }

  async inspect(vehicleId, trip, timezone) {
    const key = automotiveTripStorageKey(trip, timezone);
    const location = this.#location(vehicleId, key);
    const direct = await this.#readTrip(location.file);
    if (direct) return { exists: true, reference: location.reference, meta: direct.meta };
    // Without a device clock the file name comes from the upload time, so a
    // retry a minute later names another file. Device trip ids can repeat after
    // a reboot, so only the same samples make it the same trip.
    if (trip.meta.time_source !== 'device') {
      const samples = plain(trip.samples);
      for (const month of [key.month, previousMonth(key.month)]) {
        for (const fileName of await this.#tripFiles(vehicleId, month, trip.meta.trip_id)) {
          const candidate = this.#location(vehicleId, { month, fileName });
          const stored = await this.#readTrip(candidate.file);
          if (stored && isDeepStrictEqual(stored.samples, samples)) return { exists: true, reference: candidate.reference, meta: stored.meta };
        }
      }
    }
    return { exists: false, reference: location.reference, meta: null };
  }

  async #tripFiles(vehicleId, month, tripId) {
    try {
      const names = await readDirectoryAsync(path.join(this.root, sanitize(vehicleId), 'trips', month));
      return names.filter((name) => name.endsWith(`_${sanitize(tripId)}.yml`)).sort();
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  /** The stored trip, or null when it is absent or is not a whole trip document. */
  async #readTrip(file) {
    let text;
    try {
      text = await readTextFromPathAsync(file);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      const trip = yaml.load(text);
      return trip?.meta && Array.isArray(trip.samples) ? trip : null;
    } catch { return null; }
  }

  async save(vehicleId, trip, timezone) {
    const location = this.#location(vehicleId, automotiveTripStorageKey(trip, timezone));
    // `inspect` found no usable trip here, so whatever is there is kept aside.
    keepUnreadableCopy(location.file);
    writeFileAtomic(location.file, encodeAutomotiveTrip(trip));
    return location.reference;
  }
}

export default YamlAutomotiveTripStore;
