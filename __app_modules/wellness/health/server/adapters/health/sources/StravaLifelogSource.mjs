import { IHealthObservationSource } from '../../../application/health/ports/IHealthObservationSource.mjs';

/** A heart-rate series is carried as one string, as the health record stores it. */
function joinSeries(row) {
  const out = { ...row };
  for (const key of ['heartRateOverTime', 'heartRateTimes']) {
    if (Array.isArray(out[key])) out[key] = out[key].join('|');
  }
  return out;
}

/** Workouts from the stored Strava lifelog. It holds no daily measurements. */
export class StravaLifelogSource extends IHealthObservationSource {
  #read;

  /** @param {{ read: (userId: string, path: string) => Object }} config */
  constructor({ read }) {
    super();
    this.#read = read;
  }

  get id() { return 'strava'; }

  async workoutsByDate(userId) {
    const days = this.#read(userId, 'lifelog/strava') || {};
    return Object.fromEntries(Object.entries(days).map(([date, rows]) => [date, (Array.isArray(rows) ? rows : []).map(joinSeries)]));
  }

  async measurementsByDate() { return {}; }
}

export default StravaLifelogSource;
