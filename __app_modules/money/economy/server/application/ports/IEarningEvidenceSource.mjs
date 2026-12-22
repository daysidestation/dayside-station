/**
 * The evidence a weekly earnings preview prices. Implemented by the producing
 * contexts (School, Fitness) and injected by composition — the economy never
 * reads their files. Fact vocabularies are the term grid's, verbatim.
 *
 * ISchoolEarningEvidence.schoolWeek({learnerId, week: {from, to}}) → {
 *   sectionDays: [{day, subject, state: served|obligated|excused|faulted, reason, timeliness}],
 *   days:        [{day, state: met|partial|none|exempt|unknown, reason, timeliness}],
 *   week:        {weekId, state, reason, open} | null,
 *   units:       [{day, unitId, subject, courseId, timeliness}],
 *   debriefs:    [{day, state: completed|excused|rejected|open|missed|unknown, timeliness, substantive, quiz:{right,graded}, quizPassed}],
 * }
 *
 * IRingEvidence.standings({learnerIds, fromMs, toMs}) → [{learnerId, rings, settled?}]
 *   every learner's rings from fitness sessions STARTED in [fromMs, toMs) — the award week.
 *   `settled: false` while one of those sessions can still grow, or a session file of
 *   the window cannot be read; the source must stop saying so in the end.
 */
export class ISchoolEarningEvidence {
  // eslint-disable-next-line no-unused-vars
  async schoolWeek(args) { throw new Error('ISchoolEarningEvidence.schoolWeek must be implemented'); }
}

export class IRingEvidence {
  // eslint-disable-next-line no-unused-vars
  async standings(args) { throw new Error('IRingEvidence.standings must be implemented'); }
}

/**
 * IAchievementEvidence.week(args) → {
 *   learners:    { [learnerId]: { days: {activity: [studyDay]}, milestones: {activity: [{key, day, label, level?}]},
 *                                played?: [{game, day}],   // each game played, on each day (activity-variety)
 *                                unavailable?: [activity] } },   // unreadable for this learner alone: indeterminate for them, never "not earned"
 *   contests:    { [activity]: { standings: [{learnerId, score}], closed, settled? } },  // settled: false = closed, but a score can still move or a record cannot be read
 *   unavailable: [activity],   // a provider that failed: its activities read indeterminate for every learner
 * }
 * args: { learnerIds, week: {from, to}, schoolMs: {fromMs, toMs}, ringMs: {fromMs, toMs},
 *         contestClosed, today, studyDay: (ms) => 'YYYY-MM-DD' }
 *
 * Achievements are the household's other activities (cycle races, Skyline
 * Glider, board games, piano, flashcards, reading, worksheets) for the
 * activity-days / activity-contest / milestone / activity-variety earn rules. Each producing
 * module implements a provider; `CompositeAchievementEvidence` merges them.
 *
 * `played.game` is ONE canonical id per game, the same from every provider:
 * two names for one game would count as two. Every provider that sees games
 * played lists `game-variety` in its `activities`, so when it fails the
 * game-variety line reads indeterminate, never "too few games".
 */
export class IAchievementEvidence {
  // eslint-disable-next-line no-unused-vars
  async week(args) { throw new Error('IAchievementEvidence.week must be implemented'); }
}
