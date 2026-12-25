/**
 * WorkoutEntry Entity
 *
 * One workout, as one or more sources reported it. A source is named by an
 * opaque ID; the entity never knows which services exist.
 *
 * @module domains/health/entities
 */

export class WorkoutEntry {
  /**
   * @param {Object} data
   * @param {string[]} [data.sources] - IDs of the sources that reported it, first one leading
   * @param {string} [data.source] - the same IDs joined with "+", as stored
   * @param {string} data.title
   * @param {string} data.type - Activity type (e.g., 'Run', 'Ride')
   * @param {number} [data.duration] - Minutes, as the leading source states them
   * @param {number} [data.longestMinutes] - The longest duration any source states
   * @param {number} [data.calories]
   * @param {number} [data.avgHr]
   * @param {number} [data.maxHr]
   * @param {number} [data.distance]
   * @param {string} [data.startTime]
   * @param {string} [data.endTime]
   * @param {Object<string, Object>} [data.details] - each source's own row, by source ID; never interpreted here
   */
  constructor(data) {
    this.sources = Array.isArray(data.sources) && data.sources.length
      ? [...data.sources]
      : String(data.source ?? '').split('+').filter(Boolean);
    this.source = this.sources.join('+');
    this.title = data.title;
    this.type = data.type;
    this.duration = data.duration || 0;
    this.longestMinutes = data.longestMinutes || this.duration;
    this.calories = data.calories || 0;
    this.avgHr = data.avgHr || null;
    this.maxHr = data.maxHr || null;
    this.distance = data.distance || null;
    this.startTime = data.startTime || null;
    this.endTime = data.endTime || null;
    this.details = { ...(data.details || {}) };
  }

  /** @returns {boolean} whether the named source reported this workout */
  hasSource(id) {
    return this.sources.includes(id);
  }

  /** @returns {boolean} whether more than one source reported it */
  isMerged() {
    return this.sources.length > 1;
  }
}

export default WorkoutEntry;
