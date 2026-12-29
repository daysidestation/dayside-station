/**
 * Session Entity - Represents a fitness session
 *
 * SessionId format: YYYYMMDDHHmmss (14 digits derived from start time)
 * Timeline contains:
 *   - series: { [participantName]: number[] } - heart rate values per second
 *   - events: { timestamp, type, data }[] - discrete events during session
 */

import { ValidationError } from '#domains/core/errors/index.mjs';
import { SessionId } from "../value-objects/SessionId.mjs";
import { appendStrengthRun, mergeStrengthRuns } from "../workout/strengthLog.mjs";

const toEpochMs = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value == null) return null;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
};

export class Session {
  // True once setSpan has run on this instance. The store reads it to know the
  // stored start, end and duration must be rewritten from the root span.
  #spanRevised = false;

  constructor({
    sessionId,
    startTime,
    endTime = null,
    durationMs = null,
    timezone = null,
    roster = [],
    timeline = { series: {}, events: [] },
    snapshots = { captures: [], updatedAt: null },
    metadata = {},
    // v3 fields
    version = 3,
    events = [],
    participants = {},
    entities = [],
    treasureBox = null,
    session = null,
    summary = null,   // Session summary (computed by frontend, preserved through persistence)
    strava = null,     // Strava activity metadata (name, type, sportType, etc.)
    strava_notes = null, // Manually-entered Strava notes pulled back via reconciliation
    finalized = false,
    provisional = false, // Real but sub-5-min, not-yet-finalized session (resumable). Junk is kept out by shared/junkSession.mjs, not this flag. See PersistenceManager Stage 3.
    timelapse = null, // Session time-lapse recap status/record
    strength = null, // Strength runs performed in this session: { runs: [...] }. Absent on a session with no strength work.
    extensions = null // Root fields of the stored record this entity does not model. Carried as they are.
  }) {
    // Normalize sessionId to SessionId value object
    this.sessionId = sessionId instanceof SessionId ? sessionId : new SessionId(sessionId);
    this.startTime = startTime;
    this.endTime = endTime;
    this.durationMs = durationMs;
    this.timezone = timezone;
    this.roster = roster;
    this.timeline = timeline;
    this.snapshots = snapshots;
    this.metadata = metadata;
    // v3 fields - preserved through persistence round-trip
    this.version = version;
    this.events = Array.isArray(events) ? events : [];
    this.participants = participants && typeof participants === 'object' ? participants : {};
    this.entities = Array.isArray(entities) ? entities : [];
    this.treasureBox = treasureBox;
    this.session = session;
    this.summary = summary;
    this.strava = strava;
    this.strava_notes = strava_notes;
    this.finalized = !!finalized;
    this.provisional = !!provisional;
    this.timelapse = timelapse;
    // A copy: the caller's block and array stay the caller's, so nothing outside
    // the aggregate can add, drop or reorder runs after construction.
    this.strength = Array.isArray(strength?.runs) ? { ...strength, runs: [...strength.runs] } : null;
    this.extensions = extensions && typeof extensions === 'object' && !Array.isArray(extensions) ? { ...extensions } : {};
  }

  /** Whether the span was revised on this instance (see setSpan). */
  get spanRevised() {
    return this.#spanRevised;
  }

  /**
   * Revise the session span. The root startTime and endTime (epoch ms) are the
   * one span of a session, and this is the one place its duration is derived
   * from them. A side that is not given keeps its value.
   *
   * @param {Object} span
   * @param {number} [span.startTime] Epoch ms
   * @param {number} [span.endTime] Epoch ms
   */
  setSpan({ startTime = this.startTime, endTime = this.endTime } = {}) {
    this.startTime = startTime;
    this.endTime = endTime;
    const start = toEpochMs(startTime);
    const end = toEpochMs(endTime);
    if (start != null && end != null) this.durationMs = Math.max(0, end - start);
    this.#spanRevised = true;
  }

  /**
   * Record a finished strength run on this session.
   *
   * A garage session is one visit, and a visit can contain a ride, a bailed workout and a
   * restart of it. The aggregate root owns the accumulation so no caller can overwrite
   * sets somebody actually performed. See `appendStrengthRun` for the append/replace rule.
   *
   * @param {Object} run A run block from `makeStrengthRun` (2_domains/fitness/workout).
   */
  addStrengthRun(run) {
    if (!run || typeof run !== 'object') return;
    this.strength = appendStrengthRun(this.strength, run);
  }

  /**
   * Take in the runs another copy of this session holds (the stored record on a
   * whole-session save, the other session in a merge). No run of either side is
   * lost and a run both hold is kept once. See `mergeStrengthRuns`.
   *
   * @param {Object|null} block A strength block: { runs: [...] }
   */
  absorbStrengthRuns(block) {
    this.strength = mergeStrengthRuns(block, this.strength);
  }

  /** Strength runs recorded on this session, oldest first. A copy. */
  getStrengthRuns() {
    return Array.isArray(this.strength?.runs) ? [...this.strength.runs] : [];
  }

  /**
   * Time-lapse recap lifecycle — the aggregate root owns its status transitions.
   * status: processing | ready | skipped | failed
   */
  markTimelapseProcessing(now) {
    Session.#requireNow(now);
    this.timelapse = { status: 'processing', startedAt: now };
  }

  /**
   * `speedup` (session seconds per video second) and `startMs` (session instant of
   * frame 0) are the recap's time mapping: video t ↔ session elapsed t × speedup.
   * The detail pane seeks the recap from the charts with it.
   */
  attachTimelapse({ videoPath, durationSeconds = null, fps = null, frameCount = null, speedup = null, startMs = null, now }) {
    if (videoPath == null) {
      throw new ValidationError('videoPath required', { code: 'MISSING_VIDEO_PATH', field: 'videoPath' });
    }
    Session.#requireNow(now);
    this.timelapse = { status: 'ready', videoPath, durationSeconds, fps, frameCount, speedup, startMs, createdAt: now };
  }

  markTimelapseSkipped(reason = 'no-captures', now) {
    Session.#requireNow(now);
    this.timelapse = { status: 'skipped', reason, createdAt: now };
  }

  markTimelapseFailed(error, now) {
    Session.#requireNow(now);
    this.timelapse = { status: 'failed', error: error?.message || String(error), failedAt: now };
  }

  static #requireNow(now) {
    if (typeof now !== 'number' || !Number.isFinite(now)) {
      throw new ValidationError('now (epoch ms) is required', { code: 'MISSING_CLOCK', field: 'now' });
    }
  }

  /**
   * Get session duration in milliseconds
   * Uses stored durationMs if available, otherwise calculates from times
   */
  getDurationMs() {
    if (this.durationMs != null) return this.durationMs;
    if (!this.endTime || !this.startTime) return null;
    const start = typeof this.startTime === 'number' ? this.startTime : new Date(this.startTime).getTime();
    const end = typeof this.endTime === 'number' ? this.endTime : new Date(this.endTime).getTime();
    return Math.max(0, end - start);
  }

  /**
   * Get duration in minutes
   */
  getDurationMinutes() {
    const duration = this.getDurationMs();
    return duration != null ? Math.round(duration / 60000) : null;
  }

  /**
   * Check if session is active (not ended)
   */
  isActive() {
    return this.endTime === null;
  }

  /**
   * Check if session is completed
   */
  isCompleted() {
    return this.endTime !== null;
  }

  /**
   * Get participant by name
   */
  getParticipant(name) {
    return this.roster.find(p => p.name === name) ?? null;
  }

  /**
   * Get primary participant
   */
  getPrimaryParticipant() {
    return this.roster.find(p => p.isPrimary) ?? this.roster[0] ?? null;
  }

  /**
   * Get roster count
   */
  getRosterCount() {
    return this.roster.length;
  }

  /**
   * Add a participant to roster
   */
  addParticipant(participant) {
    if (!this.getParticipant(participant.name)) {
      this.roster.push(participant);
    }
  }

  /**
   * Remove a participant from roster
   */
  removeParticipant(name) {
    this.roster = this.roster.filter(p => p.name !== name);
  }

  /**
   * End the session.
   *
   * Sets endTime, derives durationMs from the new span, and marks the session `finalized`
   * so it won't be offered for resume or auto-merged into a later
   * workout. A "finalized" session is a clean split — subsequent HR
   * readings belong to a new session.
   *
   * @param {number} endTime - End timestamp in milliseconds (required)
   */
  end(endTime) {
    if (endTime == null) {
      throw new ValidationError('endTime required', { code: 'MISSING_END_TIME', field: 'endTime' });
    }
    this.setSpan({ endTime });
    this.finalized = true;
  }

  /**
   * Replace timeline (for encoding/decoding transforms)
   */
  replaceTimeline(timeline) {
    this.timeline = timeline;
  }

  /**
   * Replace snapshots (for merging from existing session data)
   */
  replaceSnapshots(snapshots) {
    this.snapshots = snapshots;
  }

  /**
   * Remove snapshot by filename (dedup before adding new)
   */
  removeDuplicateSnapshot(filename) {
    if (this.snapshots?.captures) {
      this.snapshots.captures = this.snapshots.captures.filter(
        entry => entry?.filename !== filename
      );
    }
  }

  /**
   * Add heart rate value to a participant's series
   */
  addHeartRate(participantName, value) {
    if (!this.timeline.series[participantName]) {
      this.timeline.series[participantName] = [];
    }
    this.timeline.series[participantName].push(value);
  }

  /**
   * Add a timeline event
   * @param {string} type - Event type
   * @param {Object} data - Event data
   * @param {number} timestamp - Event timestamp in milliseconds (required)
   */
  addEvent(type, data = {}, timestamp) {
    if (timestamp == null) {
      throw new ValidationError('timestamp required', { code: 'MISSING_TIMESTAMP', field: 'timestamp' });
    }
    this.timeline.events.push({
      timestamp,
      type,
      ...data
    });
  }

  /**
   * Add a snapshot/screenshot
   * @param {Object} capture - Capture info
   * @param {number} timestamp - Timestamp in milliseconds (required)
   */
  addSnapshot(capture, timestamp) {
    if (timestamp == null) {
      throw new ValidationError('timestamp required', { code: 'MISSING_TIMESTAMP', field: 'timestamp' });
    }
    if (!this.snapshots.captures) {
      this.snapshots.captures = [];
    }
    this.snapshots.captures.push(capture);
    this.snapshots.updatedAt = timestamp;
  }

  /**
   * Get session date in YYYY-MM-DD format (derived from sessionId)
   */
  getDate() {
    return this.sessionId.getDate();
  }

  /**
   * Create a session summary (for list views)
   */
  toSummary() {
    return {
      sessionId: this.sessionId.toString(),
      startTime: this.startTime,
      endTime: this.endTime,
      durationMs: this.getDurationMs(),
      rosterCount: this.getRosterCount()
    };
  }

  /**
   * Generate sessionId from a timestamp
   * Format: YYYYMMDDHHmmss (14 digits)
   * @param {Date|string} date - Date object or ISO string (required)
   * @returns {string} - The generated sessionId string
   * @deprecated Use SessionId.generate(date).toString() instead
   */
  static generateSessionId(date) {
    return SessionId.generate(date).toString();
  }

  /**
   * Validate sessionId format (14 digits)
   * @deprecated Use SessionId.isValid(id) instead
   */
  static isValidSessionId(id) {
    return SessionId.isValid(id);
  }

  /**
   * Sanitize sessionId (remove non-digits)
   * @deprecated Use SessionId.sanitize(id) instead
   */
  static sanitizeSessionId(id) {
    return SessionId.sanitize(id);
  }
}

/** Project a Session for results, events and storage. The only such projection. */
export function serializeSession(session) {
  // Some ports return an already-shaped storage/read DTO. Preserve it exactly;
  // only domain Session instances need projection at this application boundary.
  if (typeof session?.getDurationMs !== 'function') {
    return typeof session?.toJSON === 'function' ? session.toJSON() : session;
  }
  const hasV3Session = !!session.session;
  const hasV3Participants = Object.keys(session.participants).length > 0;
  const result = { version: session.version, sessionId: session.sessionId.toString() };
  if (hasV3Session) result.session = session.session;
  if (session.timezone) result.timezone = session.timezone;
  if (hasV3Participants) result.participants = session.participants;
  if (!hasV3Session) {
    result.startTime = session.startTime;
    result.endTime = session.endTime;
    result.durationMs = session.durationMs;
  }
  if (!hasV3Participants) result.roster = session.roster;
  result.timeline = session.timeline;
  if (session.events.length > 0 && !(session.timeline?.events?.length > 0)) result.events = session.events;
  if (session.treasureBox) result.treasureBox = session.treasureBox;
  if (session.summary) result.summary = session.summary;
  if (session.strava) result.strava = session.strava;
  if (session.strava_notes) result.strava_notes = session.strava_notes;
  if (session.finalized) result.finalized = session.finalized;
  if (session.provisional) result.provisional = session.provisional;
  if (session.entities.length > 0) result.entities = session.entities;
  const hasSnapshots = session.snapshots &&
    ((Array.isArray(session.snapshots.captures) && session.snapshots.captures.length > 0) || session.snapshots.updatedAt != null);
  if (hasSnapshots) result.snapshots = session.snapshots;
  if (session.metadata && Object.keys(session.metadata).length > 0) result.metadata = session.metadata;
  if (session.timelapse) result.timelapse = session.timelapse;
  if (session.strength?.runs?.length > 0) result.strength = session.strength;
  for (const [key, value] of Object.entries(session.extensions || {})) {
    if (!(key in result)) result[key] = value;
  }
  return result;
}

export default Session;
