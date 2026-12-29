/**
 * HealthAggregator
 *
 * Pure domain utility for aggregating health data from multiple sources
 * (weight, workout and measurement sources, nutrition) into unified daily health metrics.
 *
 * All methods are static and pure — no I/O, no side effects.
 * I/O orchestration lives in AggregateHealthUseCase (application layer).
 *
 * @module domains/health/services
 */

import { HealthMetric } from "../entities/HealthMetric.mjs";
import { WorkoutEntry } from "../entities/WorkoutEntry.mjs";
import { mergeDailyMeasurements, measurementValue } from "./DailyMeasurements.mjs";

export class HealthAggregator {

  /**
   * Generate array of date strings going back N days from a reference date
   * @param {number} daysBack - Number of days to look back
   * @param {Date} today - Reference date for "today"
   * @returns {string[]} Array of YYYY-MM-DD date strings
   */
  static generateDateRange(daysBack, today) {
    const dates = [];

    for (let i = 0; i < daysBack; i++) {
      // UTC steps, as the string is UTC: local steps skip or repeat a date across a clock change.
      const date = new Date(today);
      date.setUTCDate(date.getUTCDate() - i);
      dates.push(date.toISOString().split('T')[0]);
    }

    return dates;
  }

  /**
   * Aggregate metrics for a single day from multiple data sources
   * @param {string} date - YYYY-MM-DD
   * @param {Object} sources - Data sources for the day
   * @param {Object} [sources.weight] - Weight data
   * @param {Array<{source: string, workouts: Object[]}>} [sources.workouts] - the day's workouts, one list per source, in order of trust
   * @param {Array<{source: string, values: Object}>} [sources.measurements] - the day's measurements, one set per source, in order of trust
   * @param {Object} [sources.nutrition] - Nutrition data
   * @param {Object} [sources.coaching] - Coaching data
   * @param {Object} [sources.calibration] - DEXA calibration (F-007). When
   *   present, `getCorrectedLean(rawBIA)` and `getCorrectedBodyFat(rawBIA)`
   *   are applied to weight.lean_lbs and weight.fat_percent respectively.
   *   Identity functions when no DEXA is on file, so passing an unloaded
   *   calibration is safe.
   * @returns {HealthMetric}
   */
  static aggregateDayMetrics(date, sources) {
    const { weight, nutrition, coaching, adjustedNutrition, calibration } = sources;

    // Merge workouts from all sources
    const workouts = HealthAggregator.mergeWorkouts(sources.workouts);
    const measured = mergeDailyMeasurements(sources.measurements);

    // Apply DEXA calibration to BIA-derived body composition when provided.
    // `calibration` is optional; existing callers don't pass it. Each accessor
    // is only called when its raw input is finite, so missing fields don't
    // produce NaN.
    const rawLean = weight?.lean_lbs;
    const rawBf = weight?.fat_percent;
    const correctedLean = calibration && rawLean != null
      ? calibration.getCorrectedLean(rawLean)
      : rawLean;
    const correctedBf = calibration && rawBf != null
      ? calibration.getCorrectedBodyFat(rawBf)
      : rawBf;

    // Build weight data
    const weightData = weight ? {
      lbs: weight.lbs,
      fatPercent: correctedBf,
      leanLbs: correctedLean,
      waterWeight: weight.water_weight,
      trend: weight.lbs_adjusted_average_7day_trend
    } : null;

    // Build nutrition data
    const adjustedData = adjustedNutrition ? {
      calories: adjustedNutrition.calories,
      protein: adjustedNutrition.protein,
      carbs: adjustedNutrition.carbs,
      fat: adjustedNutrition.fat,
      fiber: adjustedNutrition.fiber,
      sodium: adjustedNutrition.sodium,
      sugar: adjustedNutrition.sugar,
      cholesterol: adjustedNutrition.cholesterol,
      portion_multiplier: adjustedNutrition.adjustment_metadata?.portion_multiplier,
      phantom_calories: adjustedNutrition.adjustment_metadata?.phantom_calories,
      tracking_accuracy: adjustedNutrition.adjustment_metadata?.tracking_accuracy,
    } : null;

    const nutritionData = nutrition ? {
      calories: nutrition.calories,
      protein: nutrition.protein,
      carbs: nutrition.carbs,
      fat: nutrition.fat,
      foodCount: nutrition.food_items?.length || 0,
      adjusted: adjustedData,
    } : null;

    // Build steps data
    const stepsData = measured.length ? {
      count: measurementValue(measured, 'steps'),
      bmr: measurementValue(measured, 'restingEnergy'),
      duration: measurementValue(measured, 'activeMinutes'),
      calories: measurementValue(measured, 'activeEnergy'),
      maxHr: measurementValue(measured, 'maxHeartRate'),
      avgHr: measurementValue(measured, 'avgHeartRate')
    } : null;

    return new HealthMetric({
      date,
      weight: weightData,
      nutrition: nutritionData,
      steps: stepsData,
      workouts,
      coaching
    });
  }

  /**
   * Merge one day's workouts from any number of sources into one list.
   *
   * Sources are in order of trust. Each later source is matched against the
   * workouts already gathered: a match adds that source to the workout, and
   * anything unmatched becomes a workout of its own.
   *
   * Start time decides a match when both sides carry one: duration alone
   * paired an evening 35-min ride with an afternoon 38-min strength session
   * (taking its calories), and missed a run logged as 42 min moving by one
   * source but 87 min elapsed by another (counting it twice). Duration is
   * only the fallback without start times. Pairing is global and
   * closest-first, so an earlier workout can never take a later one's closer
   * match.
   *
   * @param {Array<{ source: string, workouts: Object[] }>} lists
   * @returns {WorkoutEntry[]}
   */
  static mergeWorkouts(lists) {
    // Duration tolerance for matching when start times are missing (5 minutes)
    const DURATION_TOLERANCE = 5;
    // Start-time tolerance: the same activity starts within a few minutes on both services
    const START_TOLERANCE = 10;

    // Each gathered workout is the rows that reported it, leading source first.
    const gathered = [];
    for (const { source, workouts } of lists || []) {
      const rows = Array.isArray(workouts) ? workouts : [];
      const known = gathered.length;
      const candidates = [];
      for (let gi = 0; gi < known; gi++) {
        const lead = gathered[gi][0].row;
        const leadStart = clockMinutes(lead.startTime);
        rows.forEach((row, ri) => {
          const start = clockMinutes(row.startTime);
          if (leadStart != null && start != null) {
            const gap = Math.abs(leadStart - start);
            if (gap <= START_TOLERANCE) candidates.push({ gi, ri, score: gap });
            return;
          }
          const durationDiff = Math.abs((lead.minutes || 0) - (row.minutes || 0));
          if (durationDiff < DURATION_TOLERANCE) candidates.push({ gi, ri, score: START_TOLERANCE + durationDiff });
        });
      }
      candidates.sort((a, b) => a.score - b.score || a.gi - b.gi || a.ri - b.ri);
      const taken = new Set();
      const matched = new Set();
      for (const { gi, ri } of candidates) {
        if (taken.has(gi) || matched.has(ri)) continue;
        taken.add(gi);
        matched.add(ri);
        gathered[gi].push({ source, row: rows[ri] });
      }
      rows.forEach((row, ri) => {
        if (!matched.has(ri)) gathered.push([{ source, row }]);
      });
    }

    const first = (reports, field) => reports.map(({ row }) => row[field]).find((value) => value != null && value !== '');
    return gathered.map((reports) => new WorkoutEntry({
      sources: reports.map(({ source }) => source),
      title: first(reports, 'title'),
      type: first(reports, 'type') ?? 'Activity',
      duration: reports[0].row.minutes,
      longestMinutes: Math.max(...reports.map(({ row }) => Number(row.minutes) || 0)),
      calories: Math.max(...reports.map(({ row }) => Number(row.calories) || 0)),
      avgHr: first(reports, 'avgHeartrate'),
      maxHr: first(reports, 'maxHeartrate'),
      distance: first(reports, 'distance'),
      startTime: first(reports, 'startTime'),
      endTime: first(reports, 'endTime'),
      details: Object.fromEntries(reports.map(({ source, row }) => [source, row])),
    }));
  }

  /**
   * One day out of what every source holds.
   * @param {Array<{ source: string, workouts: Object, measurements: Object }>} observations - as the store loads them, keyed by date inside
   * @param {string} date - YYYY-MM-DD
   * @returns {{ workouts: Array<{source: string, workouts: Object[]}>, measurements: Array<{source: string, values: Object}> }}
   */
  static observationsOn(observations, date) {
    const list = Array.isArray(observations) ? observations : [];
    return {
      workouts: list.map(({ source, workouts }) => ({ source, workouts: workouts?.[date] || [] })),
      measurements: list.map(({ source, measurements }) => ({ source, values: measurements?.[date] }))
        .filter(({ values }) => values),
    };
  }

}

/** "02:45 pm" / "14:45" → minutes after midnight, or null. */
function clockMinutes(value) {
  const m = /^(\d{1,2}):(\d{2})\s*([ap]m)?$/i.exec(String(value ?? '').trim());
  if (!m) return null;
  let h = Number(m[1]) % 24;
  const ampm = m[3]?.toLowerCase();
  if (ampm === 'pm' && h < 12) h += 12;
  if (ampm === 'am' && h === 12) h = 0;
  return h * 60 + Number(m[2]);
}

export default HealthAggregator;
