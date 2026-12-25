import { expect, it, vi } from 'vitest';
import { GetStatusBoardDay } from './GetStatusBoardDay.mjs';

const learner = {
  learnerId: 'pat', learnerName: 'Pat',
  sessions: [
    { sessionId: 's1', unitId: 'u1', subject: 'math', state: 'graded', lessonTitle: 'Sums', machineScore: { percent: 40 },
      effectiveScore: { percent: 40 }, reviewStatus: 'pending', artifacts: { receipt: {} }, outcome: { result: 'passed', percent: 40, at: 'x' } },
    { sessionId: 's2', unitId: 'u2', subject: null, state: 'issued', outcome: null },
  ],
  processedToday: [{}], attention: [{ kind: 'remediation-cap' }], effectiveScoreTotals: { percent: 40 }, pendingReview: 2,
  reflections: [{ note: 'private' }], pianoActivity: { status: 'ok' }, attemptsToday: 3,
  readingActivity: { status: 'ok', studyDay: '2026-12-25', hasActivity: true, progressCount: 1, finishedCount: 0, bookCount: 1, minutes: 20 },
  fitnessActivity: { status: 'ok', studyDay: '2026-12-25', hasActivity: true, rings: 5, sessionCount: 1 },
  dayCompletion: { state: 'complete', studyDate: '2026-12-25', excused: 'why' },
};

it('answers only what the board draws, from the teacher day', async () => {
  const execute = vi.fn(async () => ({ studyDay: '2026-12-25', learners: [learner] }));
  const board = new GetStatusBoardDay({ teacherDay: { execute } });
  expect(await board.execute({ learnerId: 'pat', studyDay: '2026-12-25' })).toEqual({
    schema: 'school.status-board-day/v1', studyDay: '2026-12-25', learners: [{ learnerId: 'pat', sessions: [
      { unitId: 'u1', subject: 'math', state: 'graded', outcome: { result: 'passed' } },
      { unitId: 'u2', subject: null, state: 'issued', outcome: null },
    ],
    readingActivity: { status: 'ok', studyDay: '2026-12-25', hasActivity: true, progressCount: 1, finishedCount: 0, bookCount: 1 },
    fitnessActivity: { status: 'ok', studyDay: '2026-12-25', hasActivity: true, rings: 5, sessionCount: 1 },
    dayCompletion: { state: 'complete' },
  }] });
  expect(execute).toHaveBeenCalledWith({ version: 'v2', learnerId: 'pat', studyDay: '2026-12-25' });
});

it('has no card for a learner off the roster, and keeps an unknown verdict unknown', async () => {
  const day = { studyDay: '2026-12-25', learners: [] };
  const board = new GetStatusBoardDay({ teacherDay: { execute: async () => day } });
  expect((await board.execute({ learnerId: 'pat' })).learners).toEqual([]);
  day.learners = [{ learnerId: 'pat', sessions: [], dayCompletion: null }];
  expect((await board.execute()).learners).toEqual([{ learnerId: 'pat', sessions: [], dayCompletion: null, readingActivity: null, fitnessActivity: null }]);
});
