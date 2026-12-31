/**
 * YamlHealthDatastore - YAML-based health data persistence
 *
 * Implements IHealthDataDatastore port for health metrics storage.
 * Data stored at: users/{username}/lifelog/
 *   - weight.yml
 *   - strava.yml
 *   - fitness.yml
 *   - nutrition/nutriday.yml
 *   - health.yml
 *   - health_coaching.yml
 *   - reconciliation.yml
 *
 * @module adapters/persistence/yaml
 */

import { readHealthYaml, readHealthYamlCached, writeHealthYaml } from './healthYaml.mjs';
import { workoutPulse } from '../../../../../../../shared/contracts/workoutPulse.mjs';
import { eachDate } from '../../../../portable/contracts/health/isoDate.mjs';
import { IHealthDataDatastore } from "../../../application/health/ports/IHealthDataDatastore.mjs";
import { dehydrateHealthDataRecord } from "./HealthMetricRecordCodec.mjs";
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { StravaLifelogSource } from '../../health/sources/StravaLifelogSource.mjs';
import { FitnessLifelogSource } from '../../health/sources/FitnessLifelogSource.mjs';

const letOthersRun = () => new Promise((resolve) => { setImmediate(resolve); });

// A day_closed record as an object: a legacy bare `true` is a `done` closure.
const recordOf = (record) => (record === true ? { status: 'done' } : (record && typeof record === 'object' ? { ...record } : {}));

export class YamlHealthDatastore extends IHealthDataDatastore {
  #dataService;
  #pulseCache = new Map();

  // Older summaries lack the sample distribution. Read only the requested
  // workout from the member's rolling archive, never scan the media library.
  withPulse(userId, date, row) {
    if (row?.pulse || !row?.avgHeartrate || !/^\d+$/.test(row.id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return row;
    const type = String(row.type || 'activity').replace(/[^A-Za-z0-9_-]/g, '');
    const path = 'lifelog/strava/' + date + '_' + type + '_' + row.id;
    const key = JSON.stringify([userId, path, row.avgHeartrate, row.minutes]);
    if (!this.#pulseCache.has(key)) {
      try {
        const pulse = workoutPulse(this.#loadUserFile(userId, path, readHealthYaml)?.data?.heartRateOverTime);
        if (!pulse) return row;
        if (this.#pulseCache.size >= 512) this.#pulseCache.delete(this.#pulseCache.keys().next().value);
        this.#pulseCache.set(key, pulse);
      } catch {
        return row;
      }
    }
    return { ...row, pulse: this.#pulseCache.get(key) };
  }
  #userResolver;
  #configService;
  #homeSessionStore;
  #observationSources;
  #logger;

  /**
   * @param {Object} config
   * @param {Object} config.dataService - DataService instance for YAML I/O
   * @param {Object} [config.userResolver] - UserResolver for ID to username mapping
   * @param {Object} [config.configService] - ConfigService for default user lookup
   * @param {Object} [config.homeSessionStore] - fitness session store
   *   (`findInRange(from, to)`); home sessions the user was in join the
   *   workout views as `home`
   * @param {Object} [config.logger] - Logger instance
   */
  constructor(config) {
    super();
    if (!config.dataService) {
      throw new InfrastructureError('YamlHealthDatastore requires dataService', {
        code: 'MISSING_DEPENDENCY',
        dependency: 'dataService'
      });
    }
    this.#dataService = config.dataService;
    this.#userResolver = config.userResolver;
    this.#configService = config.configService;
    this.#homeSessionStore = config.homeSessionStore || null;
    // Workout and measurement sources, in order of trust. The two stored
    // lifelogs lead; a deployment adds more with `observationSources`.
    const read = (userId, path) => this.#loadUserFile(userId, path);
    this.#observationSources = [
      new StravaLifelogSource({ read }),
      new FitnessLifelogSource({ read }),
      ...(config.observationSources || []),
    ];
    this.#logger = config.logger || console;
  }

  // ===========================================================================
  // Private Helpers
  // ===========================================================================

  /**
   * Get username from userId (resolve if needed)
   * @private
   */
  #resolveUsername(userId) {
    if (this.#userResolver?.resolveUser) {
      // Strip canonical 'c' prefix from chat IDs if present
      const cleanId = String(userId).replace(/^c/, '');
      return this.#userResolver.resolveUser('telegram', cleanId) || userId;
    }
    return userId;
  }

  /**
   * Get default username from config
   * @private
   */
  #getDefaultUsername() {
    return this.#configService?.getHeadOfHousehold?.() ||
           this.#configService?.getDefaultUsername?.() ||
           'default';
  }

  /**
   * Load user lifelog file. A missing file is empty. One that cannot be read
   * throws: most of these files are read, changed and written back whole.
   * Pass `readHealthYaml` for a file read once, to keep it out of the parse cache.
   * @private
   */
  #loadUserFile(userId, path, read = readHealthYamlCached) {
    const username = userId ? this.#resolveUsername(userId) : this.#getDefaultUsername();
    return read(this.#dataService, path, username) || {};
  }

  /**
   * Save user lifelog file
   * @private
   */
  #saveUserFile(userId, path, data) {
    const username = userId ? this.#resolveUsername(userId) : this.#getDefaultUsername();
    writeHealthYaml(this.#dataService, path, username, data);
  }

  // ===========================================================================
  // IHealthDataStore Implementation
  // ===========================================================================

  // Keep the compare and write in one turn for local callers. External sync can still race.
  replaceDashboard(userId, expectedRevision, doc, resolveDashboard) {
    let current;
    try {
      current = resolveDashboard(this.loadDashboard(userId));
    } catch {
      throw Object.assign(new Error('Cannot read the current dashboard'), { status: 409 });
    }
    if (!current.revision || current.revision !== expectedRevision) {
      throw Object.assign(new Error('Dashboard changed or is invalid'), { status: 409 });
    }

    const next = resolveDashboard({ found: true, value: doc });
    let written;
    try {
      written = this.#dataService.user.writeAtomic('health/dashboard', doc, userId);
    } catch {
      written = false;
    }
    if (written !== true) {
      throw Object.assign(new Error('Dashboard write could not be confirmed'), { status: 503 });
    }
    return next;
  }

  loadDashboard(userId) {
    return this.#dataService.user.readStrictEntry('health/dashboard', userId);
  }

  /**
   * Load weight data for a user
   * @param {string} userId
   * @returns {Promise<Object>} Weight data keyed by date
   */
  async loadWeightData(userId) {
    await letOthersRun();
    this.#logger.debug?.('health.store.loadWeight', { userId });
    return this.#loadUserFile(userId, 'lifelog/weight');
  }

  async loadWeightReadings(userId) {
    const current = this.#loadUserFile(userId, 'lifelog/withings');
    const archive = this.#loadUserFile(userId, 'lifelog/weight-history');
    return [current, archive].filter(Array.isArray).flat();
  }

  /**
   * What every workout and measurement source holds, in order of trust.
   * A source that fails is logged, reads as empty and is marked `unavailable`,
   * so a writer can tell it from a source with nothing to report. It never
   * takes the others down.
   * @param {string} userId
   */
  async loadObservations(userId) {
    return this.#readObservations(userId, { measurements: true });
  }

  async #readObservations(userId, { measurements: includeMeasurements }) {
    this.#logger.debug?.('health.store.loadObservations', { userId, includeMeasurements });
    return Promise.all(this.#observationSources.map((source, turn) => this.#readSource(userId, source, turn, includeMeasurements)));
  }

  // Side by side, because some wait on many small files, but each starts in a
  // turn of its own: the stored ones parse or copy years of records in one go.
  async #readSource(userId, source, turn, includeMeasurements) {
    for (let waited = 0; waited <= turn; waited += 1) await letOthersRun();
    try {
      const [workouts, measurements] = await Promise.all([
        source.workoutsByDate(userId),
        includeMeasurements ? source.measurementsByDate(userId) : null,
      ]);
      return { source: source.id, workouts: workouts || {}, measurements: measurements || {} };
    } catch (err) {
      this.#logger.warn?.('health.store.observation_source_unreadable', { userId, source: source.id, error: err.message });
      return { source: source.id, workouts: {}, measurements: {}, unavailable: true };
    }
  }

  /**
   * Load the stored record of the leading workout feed, as written
   * @param {string} userId
   * @returns {Promise<Object>} Activity data keyed by date
   */
  async loadActivityData(userId) {
    this.#logger.debug?.('health.store.loadActivity', { userId });
    return this.#loadUserFile(userId, 'lifelog/strava');
  }

  /**
   * Load the stored record of the daily activity summary, as written
   * @param {string} userId
   * @returns {Promise<Object>} Fitness data keyed by date
   */
  async loadFitnessData(userId) {
    this.#logger.debug?.('health.store.loadFitness', { userId });
    return this.#loadUserFile(userId, 'lifelog/fitness');
  }

  /**
   * Load nutrition summary data for a user
   * @param {string} userId
   * @returns {Promise<Object>} Nutrition data keyed by date
   */
  async loadNutritionData(userId) {
    await letOthersRun();
    this.#logger.debug?.('health.store.loadNutrition', { userId });
    return this.#loadUserFile(userId, 'lifelog/nutrition/nutriday');
  }

  /**
   * Load aggregated health data for a user
   * @param {string} userId
   * @returns {Promise<Object>} Health data keyed by date
   */
  async loadHealthData(userId) {
    await letOthersRun();
    this.#logger.debug?.('health.store.loadHealth', { userId });
    return this.#loadUserFile(userId, 'lifelog/health');
  }

  /**
   * Save aggregated health data for a user
   * @param {string} userId
   * @param {Object} healthData - Health data keyed by date
   * @returns {Promise<void>}
   */
  async saveHealthData(userId, healthData) {
    this.#logger.debug?.('health.store.saveHealth', { userId, dates: Object.keys(healthData).length });
    const record = dehydrateHealthDataRecord(healthData);
    // Every read of the daily summary ends here, and most change nothing.
    if (JSON.stringify(record) === JSON.stringify(this.#loadUserFile(userId, 'lifelog/health'))) return;
    this.#saveUserFile(userId, 'lifelog/health', record);
  }

  /**
   * Load health coaching messages for a user
   * @param {string} userId
   * @returns {Promise<Object>} Coaching data keyed by date
   */
  async loadCoachingData(userId) {
    await letOthersRun();
    this.#logger.debug?.('health.store.loadCoaching', { userId });
    return this.#loadUserFile(userId, 'health_coaching');
  }

  /**
   * Save health coaching data for a user
   * @param {string} userId
   * @param {Object} coachingData - Coaching data keyed by date
   * @returns {Promise<void>}
   */
  async saveCoachingData(userId, coachingData) {
    this.#logger.debug?.('health.store.saveCoaching', { userId });
    this.#saveUserFile(userId, 'health_coaching', coachingData);
  }

  /**
   * Load reconciliation data for a user
   * @param {string} userId
   * @returns {Promise<Object>} Reconciliation data keyed by date
   */
  async loadReconciliationData(userId) {
    await letOthersRun();
    this.#logger.debug?.('health.store.loadReconciliation', { userId });
    return this.#loadUserFile(userId, 'lifelog/reconciliation');
  }

  /**
   * Save reconciliation data for a user
   * @param {string} userId
   * @param {Object} data - Reconciliation data keyed by date
   * @returns {Promise<void>}
   */
  async saveReconciliationData(userId, data) {
    this.#logger.debug?.('health.store.saveReconciliation', { userId, dates: Object.keys(data).length });
    this.#saveUserFile(userId, 'lifelog/reconciliation', data);
  }

  /**
   * Load adjusted nutrition data for a user
   * @param {string} userId
   * @returns {Promise<Object>} Adjusted nutrition data keyed by date
   */
  async loadAdjustedNutritionData(userId) {
    await letOthersRun();
    this.#logger.debug?.('health.store.loadAdjustedNutrition', { userId });
    return this.#loadUserFile(userId, 'lifelog/nutrition/nutriday_adjusted');
  }

  /**
   * Save adjusted nutrition data for a user
   * @param {string} userId
   * @param {Object} data - Adjusted nutrition data keyed by date
   * @returns {Promise<void>}
   */
  async saveAdjustedNutritionData(userId, data) {
    this.#logger.debug?.('health.store.saveAdjustedNutrition', { userId, dates: Object.keys(data).length });
    this.#saveUserFile(userId, 'lifelog/nutrition/nutriday_adjusted', data);
  }

  // ===========================================================================
  // Day-Closed Flags
  // ===========================================================================

  /**
   * Load day-closed flags for a user
   * @param {string} userId
   * @returns {Promise<Object>} Object keyed by date, e.g. { "2026-03-28": true }
   */
  async loadDayClosedData(userId) {
    this.#logger.debug?.('health.store.loadDayClosed', { userId });
    return this.#loadUserFile(userId, 'day_closed') || {};
  }

  /**
   * Save day-closed flags for a user
   * @param {string} userId
   * @param {Object} data - Object keyed by date
   * @returns {Promise<void>}
   */
  async saveDayClosedData(userId, data) {
    this.#logger.debug?.('health.store.saveDayClosed', { userId });
    this.#saveUserFile(userId, 'day_closed', data);
  }

  /**
   * Mark a specific date as closed (user is done eating for the day)
   * @param {string} userId
   * @param {string} date - YYYY-MM-DD
   * @returns {Promise<void>}
   */
  async markDayClosed(userId, date) {
    await this.markDayStatus(userId, date, 'done');
  }

  /**
   * Record that a day's log is final: `done` (everything eaten is logged) or
   * `fasting` (a fast — low or zero intake is real). Coaching trusts a closed
   * day's totals even under the completeness threshold.
   * @param {string} userId
   * @param {string} date - YYYY-MM-DD
   * @param {'done'|'fasting'} status
   * @returns {Promise<void>}
   */
  async markDayStatus(userId, date, status) {
    const data = await this.loadDayClosedData(userId);
    // MERGE: a day record may also carry meal fasts (`meals`), which closing
    // the day must not wipe.
    data[date] = { ...recordOf(data[date]), status, at: new Date().toISOString() };
    await this.saveDayClosedData(userId, data);
  }

  /**
   * Undo a /done or /fast: the day is judged by its logged total again. Meal
   * fasts on the same date survive; the record goes only when nothing is left.
   * @param {string} userId
   * @param {string} date - YYYY-MM-DD
   * @returns {Promise<void>}
   */
  async clearDayStatus(userId, date) {
    const data = await this.loadDayClosedData(userId);
    if (!(date in data)) return;
    const { status: _status, at: _at, ...rest } = recordOf(data[date]);
    if (Object.keys(rest.meals || {}).length) data[date] = rest;
    else delete data[date];
    await this.saveDayClosedData(userId, data);
  }

  /**
   * Declare one meal of a day fasted (or undo it). Information for the coach
   * only: it says the meal was intentionally empty. It never closes the day.
   * @param {string} userId
   * @param {string} date - YYYY-MM-DD
   * @param {string} meal - bucket id (morning|afternoon|evening|night)
   * @param {boolean} fasted
   * @returns {Promise<void>}
   */
  async setMealFast(userId, date, meal, fasted) {
    const data = await this.loadDayClosedData(userId);
    const record = recordOf(data[date]);
    const meals = { ...(record.meals || {}) };
    if (fasted) meals[meal] = { status: 'fasting', at: new Date().toISOString() };
    else delete meals[meal];
    const next = { ...record, meals };
    if (!Object.keys(meals).length) delete next.meals;
    if (Object.keys(next).length) data[date] = next;
    else delete data[date];
    await this.saveDayClosedData(userId, data);
  }

  /**
   * Check if a specific date is closed (done or fasting). A record holding
   * only meal fasts is NOT a closed day.
   * @param {string} userId
   * @param {string} date - YYYY-MM-DD
   * @returns {Promise<boolean>}
   */
  async isDayClosed(userId, date) {
    const data = await this.loadDayClosedData(userId);
    const record = data[date];
    return record === true || record?.status === 'done' || record?.status === 'fasting';
  }

  // ===========================================================================
  // Additional Convenience Methods
  // ===========================================================================

  /**
   * Get weight for a specific date
   * @param {string} userId
   * @param {string} date - YYYY-MM-DD
   * @returns {Promise<Object|null>}
   */
  async getWeightForDate(userId, date) {
    const data = await this.loadWeightData(userId);
    return data[date] || null;
  }

  // Budget reads only need workouts. Reading watch measurements here would
  // load the same fitness file a second time for every day and range.
  #workoutSources(userId, startDate, endDate) {
    return Promise.all([
      this.#readObservations(userId, { measurements: false }),
      this.#homeSessionsByDate(userId, startDate, endDate),
    ]);
  }

  /**
   * Get all workouts for a specific date
   * @param {string} userId
   * @param {string} date - YYYY-MM-DD
   * @returns {Promise<Object>} { ledgers: [rows, ...] (one list per source, in order of trust), home: [] },
   *   with `homeUnreadable: true` when the home sessions could not be read, and
   *   `sourceUnreadable: true` when a workout source could not
   */
  async getWorkoutsForDate(userId, date) {
    const [observations, home] = await this.#workoutSources(userId, date, date);
    return {
      ledgers: observations.map(({ workouts }, i) => i ? workouts[date] || [] : (workouts[date] || []).map(row => this.withPulse(userId, date, row))),
      home: home.byDate[date] || [],
      ...(home.unreadable ? { homeUnreadable: true } : {}),
      ...(observations.some(({ unavailable }) => unavailable) ? { sourceUnreadable: true } : {}),
    };
  }

  /**
   * Home Fitness-app sessions this user took part in, keyed by date, in the
   * shape the budget's merge expects. The fitness store is optional and never
   * allowed to take the workout views down: a failure logs and is reported as
   * `unreadable`, so a caller can tell it from a day with no sessions.
   * @returns {Promise<{ byDate: Object<string, Object[]>, unreadable: boolean }>}
   * @private
   */
  async #homeSessionsByDate(userId, startDate, endDate) {
    if (!this.#homeSessionStore?.findInRange) return { byDate: {}, unreadable: false };
    const username = userId ? this.#resolveUsername(userId) : this.#getDefaultUsername();
    let sessions;
    try {
      sessions = await this.#homeSessionStore.findInRange(startDate, endDate);
    } catch (err) {
      this.#logger.warn?.('health.store.home_sessions_unreadable', { userId, startDate, endDate, error: err.message });
      return { byDate: {}, unreadable: true };
    }
    const out = {};
    for (const s of sessions || []) {
      const me = s?.participants?.[username];
      if (!me || !s.date) continue;
      const media = s.media?.primary;
      const title = media?.showTitle && media?.title ? `${media.showTitle}—${media.title}`
        : (media?.title || media?.showTitle || null);
      (out[s.date] ||= []).push({
        sessionId: s.sessionId,
        segmentIds: (s.segments || []).map((seg) => seg.sessionId).filter(Boolean),
        startTime: s.startTime,
        durationMs: s.durationMs,
        timezone: s.timezone,
        title,
        stravaActivityId: s.stravaActivityId ?? null,
        avgHeartrate: me.hrAvg ?? null,
      });
    }
    return { byDate: out, unreadable: false };
  }

  /**
   * Workouts for every date in an inclusive range, in ONE pass over storage.
   *
   * `getWorkoutsForDate` re-reads every source on every call, so a
   * 62-day budget range through it would be dozens of whole-file loads on a single
   * request. Same shape per day as `getWorkoutsForDate`; dates with nothing
   * logged are absent from the result, except that every date is present and
   * marked `homeUnreadable` or `sourceUnreadable` when those could not be read.
   *
   * @param {string} userId
   * @param {string} startDate - YYYY-MM-DD (inclusive)
   * @param {string} endDate - YYYY-MM-DD (inclusive)
   * @returns {Promise<Object>} { [date]: { ledgers: [rows, ...], home: [] } }
   */
  async getWorkoutsForRange(userId, startDate, endDate) {
    const [observations, home] = await this.#workoutSources(userId, startDate, endDate);
    const out = {};
    const slot = (date) => {
      if (date < startDate || date > endDate) return null;
      if (!out[date]) out[date] = { ledgers: observations.map(() => []), home: [] };
      return out[date];
    };
    for (const [date, list] of Object.entries(home.byDate)) {
      const bucket = slot(date);
      if (bucket) bucket.home = list;
    }
    if (home.unreadable) for (const date of eachDate(startDate, endDate)) slot(date).homeUnreadable = true;
    if (observations.some(({ unavailable }) => unavailable)) {
      for (const date of eachDate(startDate, endDate)) slot(date).sourceUnreadable = true;
    }
    observations.forEach(({ workouts }, index) => {
      for (const [date, list] of Object.entries(workouts)) {
        const bucket = slot(date);
        if (bucket) bucket.ledgers[index] = list || [];
      }
    });
    return out;
  }

  /**
   * Get aggregated health for a date range
   * @param {string} userId
   * @param {string} startDate - YYYY-MM-DD
   * @param {string} endDate - YYYY-MM-DD
   * @returns {Promise<Object>} Health data keyed by date
   */
  async getHealthForRange(userId, startDate, endDate) {
    const allData = await this.loadHealthData(userId);
    const result = {};

    for (const [date, data] of Object.entries(allData)) {
      if (date >= startDate && date <= endDate) {
        result[date] = data;
      }
    }

    return result;
  }
}

export default YamlHealthDatastore;
