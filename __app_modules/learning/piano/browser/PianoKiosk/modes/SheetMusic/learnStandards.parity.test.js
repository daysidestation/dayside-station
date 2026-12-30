// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { resolveLearnPlan } from './resolveLearnPlan.js';
import { serializeCoachPlan } from './learnCoachClient.js';
import { applyCoachEvent, createCoachPlan, projectCoach } from '../../../../../../../shared/music/learnCoach.mjs';
import { GetPianoDesk, practiceKeyOfScore } from '../../../../server/application/usecases/GetPianoDesk.mjs';

// `sheetmusic.learners.<id>.standards.rhythmStep: false` is read the same way by the kiosk, the server (which rebuilds the
// plan the kiosk posts) and the home desk: all three name the same next step.
const SCORE = 'files:docs/sheet-music/example.mxl';
const DAY = '2026-11-18';
const learners = { learner1: { standards: { rhythmStep: false } } };
const score = { id: SCORE, tempo: 90, measures: [0, 1, 2, 3].map((i) => ({ number: String(i + 1), firstStep: i, lastStep: i })),
  steps: [0, 1, 2, 3].map(() => ({ notes: [{ staff: 0 }, { staff: 1 }] })) };

function kioskPlan(userId, config = learners, onWarn) {
  const learn = resolveLearnPlan({ scoreFile: { segments: [{ id: 'm0-3', start: 0, end: 3 }] }, score, learners: config, userId, onWarn });
  return createCoachPlan({ scoreId: SCORE, fingerprint: 'c', segments: learn.segments, authoredLadder: learn.authoredLadder, tempoMap: learn.tempoMap,
    certification: learn.certification, goldLadder: learn.goldLadder, freshness: learn.freshness, standards: learn.standards });
}
let n = 0;
const take = (criteria) => ({ status: 'completed', inputContractVersion: 'onsets-v1', criteria: { completeness: 1, cleanliness: 1, placement: 1, ...criteria },
  diagnostics: { expected_notes: 16, matched_notes: 16, wrong_notes: 0, missed_notes: 0 } });
const twice = (plan, state, task, result) => [1, 2].reduce((current) => applyCoachEvent(current, { id: `p${n += 1}`, type: 'outcome', task, result },
  { plan, now: `${DAY}T12:00:00Z`, dayKey: DAY }), state);

const standard = kioskPlan('learner2');
const find = (test) => standard.tasks.find(test);
const bronze = () => twice(standard, undefined, find((t) => t.assist === 'none'), take({}));
const states = {
  'at the rhythm step': bronze,
  'past the rhythm step': () => twice(standard, bronze(), find((t) => t.rhythm), take({})),
  'with a saved rhythm drill': () => twice(standard, bronze(), find((t) => t.rhythm), take({ completeness: 0.4 })),
};

const next = (task) => (task ? { skill: task.skill, rhythm: Boolean(task.rhythm), depth: task.depth ?? 0 } : null);
async function deskNext(userId, state) {
  const record = { fingerprint: { contentSha256: 'c' }, updatedAt: '2026-11-01T00:00:00Z', learn: { segments: { 'm0-3': {} } },
    learnCoach: { ...state, summary: { baseBpm: 90 } } };
  const desk = new GetPianoDesk({ datastore: { listPractice: () => [{ scoreKey: practiceKeyOfScore(SCORE), record }], listSheetMusicIds: () => [SCORE] },
    configProjection: { roster: () => [userId], profile: () => null, raw: () => ({ sheetmusic: { learners } }) },
    clock: () => new Date(`${DAY}T20:00:00Z`), timezone: 'UTC' });
  return (await desk.execute()).players[0].piece.next;
}

describe('rhythm step off: kiosk, server and desk agree', () => {
  it.each(Object.keys(states))('%s', async (name) => {
    const state = states[name]();
    const plan = kioskPlan('learner1');
    const recipe = JSON.parse(JSON.stringify(serializeCoachPlan(plan)));
    expect(recipe.standards).toEqual({ rhythmStep: false });
    const kiosk = projectCoach({ plan, state, dayKey: DAY }).recommended;
    const server = projectCoach({ plan: createCoachPlan(recipe), state, dayKey: DAY }).recommended;
    expect(next(kiosk)).not.toBeNull();
    expect(kiosk.rhythm).not.toBe(true);
    expect(server.key).toBe(kiosk.key);
    const desk = await deskNext('learner1', state);
    expect(desk).toMatchObject({ skill: kiosk.skill, label: kiosk.label, passageId: kiosk.passageId });
  });

  it('a learner without the block keeps the rhythm step, on all three', async () => {
    const state = states['at the rhythm step']();
    const plan = kioskPlan('learner2');
    expect(projectCoach({ plan, state, dayKey: DAY }).recommended.skill).toBe('rhythm');
    expect(projectCoach({ plan: createCoachPlan(serializeCoachPlan(plan)), state, dayKey: DAY }).recommended.skill).toBe('rhythm');
    expect((await deskNext('learner2', state)).skill).toBe('rhythm');
  });

  it('warns about a malformed value and keeps the rhythm step', () => {
    const onWarn = vi.fn();
    const plan = kioskPlan('learner1', { learner1: { standards: { rhythmStep: 'no' } } }, onWarn);
    expect(plan.standards).toEqual({ rhythmStep: true });
    expect(onWarn).toHaveBeenCalled();
  });
});
