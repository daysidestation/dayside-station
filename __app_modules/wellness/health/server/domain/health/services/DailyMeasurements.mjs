/**
 * The measurements a source can report once per day. A source leaves out what
 * it did not take; nothing here defaults to zero.
 */
export const DAILY_MEASUREMENTS = Object.freeze({
  steps: { unit: 'count' },
  restingEnergy: { unit: 'kcal' },
  activeMinutes: { unit: 'min' },
  activeEnergy: { unit: 'kcal' },
  maxHeartRate: { unit: 'bpm' },
  avgHeartRate: { unit: 'bpm' },
});

/**
 * One day's measurements across sources. Sources are in order of trust: the
 * first one to state a measurement supplies it.
 *
 * @param {Array<{ source: string, values: Object<string, number> }>} readings
 * @returns {Array<{ metric: string, value: number, unit: string, source: string }>}
 */
export function mergeDailyMeasurements(readings) {
  const out = [];
  for (const metric of Object.keys(DAILY_MEASUREMENTS)) {
    const from = (readings || []).find(({ values }) => values?.[metric] != null);
    if (from) out.push({ metric, value: from.values[metric], unit: DAILY_MEASUREMENTS[metric].unit, source: from.source });
  }
  return out;
}

/** The value of one metric in a merged day, or undefined. */
export const measurementValue = (observations, metric) => observations.find((o) => o.metric === metric)?.value;
