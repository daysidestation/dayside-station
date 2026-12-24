import { buildRecordedSession } from '../../domain/services/recordedWorkout.mjs';

const CLIENT = 'Dayside recording';

/**
 * Saves a ride somebody else measured as one finished Fitness session, through
 * the same save the browser uses. The caller gives only the person, the title of
 * the program, the start, the end and one reading per second, so nothing else can
 * reach the session.
 */
export class SaveRecordedWorkout {
  /**
   * @param {Object} deps
   * @param {{save: Function, exists: (id: string) => Promise<boolean>}} deps.sessions
   * @param {(id: string) => Object|null} deps.findPerson - profile of a household member
   * @param {() => Object|null} deps.loadConfig - the household's fitness settings
   */
  constructor({ sessions, findPerson, loadConfig, getTimezone, householdId }) {
    Object.assign(this, { sessions, findPerson, loadConfig, getTimezone, householdId });
  }

  /** @returns {Promise<{saved: true}|{saved: false, reason: string}>} */
  async execute({ participantId, title, startedAt, endedAt, heartRate, cadence }) {
    const person = this.findPerson(participantId);
    if (!person) return { saved: false, reason: 'unknown-person' };
    const { zones, ring_time_unit_ms: intervalMs = 5000 } = this.loadConfig() ?? {};
    if (!zones?.length) return { saved: false, reason: 'no-zones' };

    const build = start => buildRecordedSession({
      workout: { participantId, title, startedAt: start, endedAt: endedAt + start - startedAt, heartRate, cadence },
      displayName: person.display_name ?? participantId,
      zones, zoneOverrides: person.apps?.fitness?.heart_rate_zones ?? {}, intervalMs, timezone: this.getTimezone(),
    });
    // A session is named by the second it began. Never write over another one.
    let start = startedAt;
    let { session, reason } = build(start);
    while (session && await this.sessions.exists(session.sessionId)) {
      start += 1000;
      ({ session } = build(start));
    }
    if (!session) return { saved: false, reason };

    const { kind } = await this.sessions.save({ sessionData: session, householdId: this.householdId, userAgent: CLIENT });
    return kind === 'saved' ? { saved: true } : { saved: false, reason: kind };
  }
}
