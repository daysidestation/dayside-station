import moment from 'moment-timezone';
import { ILifelogExtractor, ExtractorCategory } from '../../application/ports/ILifelogExtractor.mjs';
import { countedStays } from '../../domain/countedStays.mjs';

export class LocationWaypointsExtractor extends ILifelogExtractor {
  get source() { return 'location-waypoints'; }
  get filename() { return this.source; }
  get category() { return ExtractorCategory.SOCIAL; }

  extractForDate(data, date) {
    if (!Array.isArray(data)) return null;
    const entries = this.#entries(countedStays(this.#staysOn(data, date)));
    return entries.length ? entries : null;
  }

  /** The day's stays of earlier accounts that the current account's stays do not already cover. */
  extractEarlier(earlier, current, date) {
    const counted = countedStays(this.#staysOn([...earlier, ...current], date));
    const currentKeys = new Set(current.map(stay => stay.sourceKey));
    return this.#entries(counted.filter(stay => !currentKeys.has(stay.sourceKey)));
  }

  /** Published entries. The source key decided which stays count and goes no further. */
  #entries(stays) {
    return stays.map(({ id, placeName, arrivalAt, departureAt, latitude, longitude, from, to, time }) => ({
      id, placeName, arrivalAt, departureAt, latitude, longitude, durationSeconds: (to - from) / 1000, time,
    })).sort((a, b) => a.arrivalAt.localeCompare(b.arrivalAt));
  }

  /** The stays that touch one local day, cut to it, each with its source key. */
  #staysOn(data, date) {
    return data.flatMap(waypoint => {
      const timezone = waypoint.timezone || 'UTC';
      const start = moment.tz(date, 'YYYY-MM-DD', timezone);
      const end = start.clone().add(1, 'day');
      const arrival = moment.tz(waypoint.arrivalAt, timezone);
      const departure = moment.tz(waypoint.departureAt, timezone);
      const from = Math.max(start, arrival);
      const to = Math.min(end, departure);
      return to > from ? [{ ...waypoint, from, to, time: arrival.format('h:mm A') }] : [];
    });
  }

  summarize(entries) {
    return entries?.map(entry => `${entry.time}: ${entry.placeName}`).join('\n') || null;
  }
}

export const locationWaypointsExtractor = new LocationWaypointsExtractor();
