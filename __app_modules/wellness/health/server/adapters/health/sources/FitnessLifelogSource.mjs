import { IHealthObservationSource } from '../../../application/health/ports/IHealthObservationSource.mjs';

const MEASUREMENTS = {
  steps: 'steps_count',
  restingEnergy: 'bmr',
  activeMinutes: 'duration',
  activeEnergy: 'calories',
  maxHeartRate: 'maxHeartRate',
  avgHeartRate: 'avgHeartRate',
};

/**
 * Workouts and the daily step summary from the stored watch lifelog
 * (FitnessSyncer). Its harvester can write the same activity more than once
 * in a day, so repeats are dropped here.
 */
export class FitnessLifelogSource extends IHealthObservationSource {
  #read;

  /** @param {{ read: (userId: string, path: string) => Object }} config */
  constructor({ read }) {
    super();
    this.#read = read;
  }

  get id() { return 'fitness'; }

  async workoutsByDate(userId) {
    const days = this.#read(userId, 'lifelog/fitness') || {};
    return Object.fromEntries(Object.entries(days).map(([date, day]) => {
      const seen = new Set();
      const rows = (Array.isArray(day?.activities) ? day.activities : []).filter((row) => {
        const key = `${row?.title}|${row?.minutes}|${row?.calories}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return [date, rows];
    }));
  }

  async measurementsByDate(userId) {
    const days = this.#read(userId, 'lifelog/fitness') || {};
    const out = {};
    for (const [date, day] of Object.entries(days)) {
      if (!day?.steps) continue;
      out[date] = Object.fromEntries(Object.entries(MEASUREMENTS)
        .filter(([, field]) => day.steps[field] != null)
        .map(([metric, field]) => [metric, day.steps[field]]));
    }
    return out;
  }
}

export default FitnessLifelogSource;
