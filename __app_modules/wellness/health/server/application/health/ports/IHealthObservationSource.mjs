/**
 * IHealthObservationSource Port
 *
 * One place a person's workouts and daily measurements come from: a watch
 * service, a training log, another health app. The health owner reads every
 * source through this port and never names one.
 *
 * A workout row uses these field names. Every one is optional, and a source
 * may carry more fields; the row is kept whole as that source's detail.
 *   id, title, type, minutes, calories, avgHeartrate, maxHeartrate,
 *   distance, startTime ("hh:mm am" or "HH:mm"), endTime
 *
 * Daily measurements use the keys of DAILY_MEASUREMENTS in the health domain.
 * A measurement the source did not take is left out.
 */
export class IHealthObservationSource {
  /** A short, stable name for this source. Stored with each workout it supplied. */
  get id() {
    throw new Error('Not implemented');
  }

  /**
   * @param {string} userId
   * @returns {Promise<Object<string, Object[]>>} workout rows keyed by YYYY-MM-DD
   */
  async workoutsByDate(userId) {
    throw new Error('Not implemented');
  }

  /**
   * @param {string} userId
   * @returns {Promise<Object<string, Object<string, number>>>} measurements keyed by YYYY-MM-DD
   */
  async measurementsByDate(userId) {
    throw new Error('Not implemented');
  }
}

export default IHealthObservationSource;
