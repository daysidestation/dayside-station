import { IHealthObservationSource } from '../../../application/health/ports/IHealthObservationSource.mjs';

const MEASUREMENTS = {
  steps: 'steps_count',
  restingEnergy: 'bmr',
  activeMinutes: 'duration',
  activeEnergy: 'calories',
  maxHeartRate: 'maxHeartRate',
  avgHeartRate: 'avgHeartRate',
};

const clock = (row) => String(row?.startTime ?? '').trim().toLowerCase();

/**
 * Whether two rows of one day are the same workout. One native ID is one
 * workout. Otherwise the start time decides: nobody starts the same activity
 * twice in one minute. A row without a clock only matches an exact repeat, and
 * never one the service gave a different ID.
 */
function sameWorkout(a, b) {
  if (a?.id != null && a.id === b?.id) return true;
  if (a?.title !== b?.title) return false;
  if (clock(a) && clock(b)) return clock(a) === clock(b);
  return !(a?.id != null && b?.id != null) && a?.minutes === b?.minutes && a?.calories === b?.calories;
}

/** One row per workout. The later row is the corrected reading and takes the earlier one's place. */
function latestReadings(rows) {
  const kept = [];
  for (const row of rows) {
    const index = kept.findIndex((earlier) => sameWorkout(earlier, row));
    if (index < 0) kept.push(row); else kept[index] = row;
  }
  return kept;
}

/**
 * Workouts and the daily step summary from the stored watch lifelog
 * (FitnessSyncer). Its harvester can write the same activity more than once
 * in a day, and again with a corrected reading, so a day holds each once.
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
    return Object.fromEntries(Object.entries(days)
      .map(([date, day]) => [date, latestReadings(Array.isArray(day?.activities) ? day.activities : [])]));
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
