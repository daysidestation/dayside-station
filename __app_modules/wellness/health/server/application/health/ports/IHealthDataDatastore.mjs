/**
 * IHealthDataDatastore Port
 *
 * Interface for health data persistence.
 *
 * @module domains/health/ports
 */

/**
 * @interface IHealthDataDatastore
 */
export class IHealthDataDatastore {
  /** @returns {{found: boolean, value: unknown}} The stored personal dashboard entry. */
  loadDashboard(userId) {
    throw new Error('Not implemented');
  }

  /** Compare and replace the personal dashboard synchronously. */
  replaceDashboard(userId, expectedRevision, doc, resolveDashboard) {
    throw new Error('Not implemented');
  }

  /**
   * Load weight data for a user
   * @param {string} userId
   * @returns {Promise<Object>} Weight data keyed by date
   */
  async loadWeightData(userId) {
    throw new Error('Not implemented');
  }

  /** Measured weights in source priority order, separate from budget analytics. */
  async loadWeightReadings(userId) { return []; }

  /**
   * Load what every workout and measurement source holds for a user.
   * Sources come in order of trust: the first is the leading one. A source that
   * could not be read is empty and carries `unavailable: true`.
   * @param {string} userId
   * @returns {Promise<Array<{ source: string, workouts: Object<string, Object[]>, measurements: Object<string, Object>, unavailable?: true }>>}
   */
  async loadObservations(userId) {
    throw new Error('Not implemented');
  }

  /**
   * Load the stored record of the leading workout feed, as written.
   * Only the plain read route and the demo seeder use it; anything that
   * computes reads loadObservations.
   * @param {string} userId
   * @returns {Promise<Object>} Activity data keyed by date
   */
  async loadActivityData(userId) {
    throw new Error('Not implemented');
  }

  /**
   * Load the stored record of the daily activity summary, as written.
   * Only the plain read route and the demo seeder use it.
   * @param {string} userId
   * @returns {Promise<Object>} Fitness data keyed by date
   */
  async loadFitnessData(userId) {
    throw new Error('Not implemented');
  }

  /**
   * Load nutrition summary data for a user
   * @param {string} userId
   * @returns {Promise<Object>} Nutrition data keyed by date
   */
  async loadNutritionData(userId) {
    throw new Error('Not implemented');
  }

  /**
   * Load aggregated health data for a user
   * @param {string} userId
   * @returns {Promise<Object>} Health data keyed by date
   */
  async loadHealthData(userId) {
    throw new Error('Not implemented');
  }

  /**
   * Save aggregated health data for a user
   * @param {string} userId
   * @param {Object} healthData - Health data keyed by date
   * @returns {Promise<void>}
   */
  async saveHealthData(userId, healthData) {
    throw new Error('Not implemented');
  }

  /**
   * Load health coaching messages for a user
   * @param {string} userId
   * @returns {Promise<Object>} Coaching data keyed by date
   */
  async loadCoachingData(userId) {
    throw new Error('Not implemented');
  }

  /**
   * Save health coaching data for a user
   * @param {string} userId
   * @param {Object} coachingData - Coaching data keyed by date
   * @returns {Promise<void>}
   */
  async saveCoachingData(userId, coachingData) {
    throw new Error('Not implemented');
  }

  /**
   * Load reconciliation data for a user
   * @param {string} userId
   * @returns {Promise<Object>} Reconciliation data keyed by date
   */
  async loadReconciliationData(userId) {
    throw new Error('Not implemented');
  }

  /**
   * Save reconciliation data for a user
   * @param {string} userId
   * @param {Object} data - Reconciliation data keyed by date
   * @returns {Promise<void>}
   */
  async saveReconciliationData(userId, data) {
    throw new Error('Not implemented');
  }

  /**
   * Load adjusted nutrition data for a user
   * @param {string} userId
   * @returns {Promise<Object>} Adjusted nutrition data keyed by date
   */
  async loadAdjustedNutritionData(userId) {
    throw new Error('Not implemented');
  }

  /**
   * Save adjusted nutrition data for a user
   * @param {string} userId
   * @param {Object} data - Adjusted nutrition data keyed by date
   * @returns {Promise<void>}
   */
  async saveAdjustedNutritionData(userId, data) {
    throw new Error('Not implemented');
  }
}

export default IHealthDataDatastore;
