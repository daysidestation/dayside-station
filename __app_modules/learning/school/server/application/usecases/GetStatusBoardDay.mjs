/**
 * What the wall status board may know about the learners' day.
 *
 * The board hangs in a room with nobody signed in, so it cannot read the
 * teacher's digest: that carries scores, holds, reviews and reflections. This
 * is the same day, from the same use case, cut to the fields the board draws.
 * Each field is named here, so a new teacher field never reaches the wall by
 * itself.
 */
const pick = (row, fields) => (row
  ? Object.fromEntries(fields.filter((field) => row[field] !== undefined).map((field) => [field, row[field]])) : null);

const READING = ['status', 'studyDay', 'hasActivity', 'progressCount', 'finishedCount', 'bookCount'];
const FITNESS = ['status', 'studyDay', 'hasActivity', 'rings', 'sessionCount'];

export class GetStatusBoardDay {
  #teacherDay;

  constructor({ teacherDay }) {
    if (typeof teacherDay?.execute !== 'function') throw new Error('GetStatusBoardDay requires teacherDay');
    this.#teacherDay = teacherDay;
  }

  /** `studyDay` null reads today's; `learnerId` null reads the whole roster. */
  async execute({ learnerId = null, studyDay = null } = {}) {
    const day = await this.#teacherDay.execute({ version: 'v2', learnerId, studyDay });
    return { schema: 'school.status-board-day/v1', studyDay: day.studyDay, learners: day.learners.map((row) => this.#card(row)) };
  }

  #card(row) {
    return {
      learnerId: row.learnerId,
      sessions: row.sessions.map((session) => ({
        unitId: session.unitId ?? null,
        subject: session.subject ?? null,
        state: session.state ?? null,
        // Passed or not is a colour on the disc. The score stays with the teacher.
        outcome: session.outcome ? { result: session.outcome.result ?? null } : null,
      })),
      readingActivity: pick(row.readingActivity, READING),
      fitnessActivity: pick(row.fitnessActivity, FITNESS),
      dayCompletion: pick(row.dayCompletion, ['state']),
    };
  }
}

export default GetStatusBoardDay;
