import { describe, expect, it } from 'vitest';
import { OLD_SILVER_POLICY } from './__fixtures__/oldSilverPolicy.mjs';
import { applyCoachEvent as applyCoachEventRaw, coachFeedback, coachSummary, createCoachPlan, projectCoach, wantsListenFirst, MAX_DRILL_DEPTH } from './learnCoach.mjs';
import { withNoteLog } from './__fixtures__/withNoteLog.mjs';
const applyCoachEvent = withNoteLog(applyCoachEventRaw);

// The fall budget and the exit: a failure leads to something smaller, and a repeated failure ends.
const DAY = '2026-12-04';
const NEXT = '2026-12-05';
const two = [{ id: 'a', inMeasure: 0, outMeasure: 3, playableParts: ['rh', 'lh'] }, { id: 'b', inMeasure: 4, outMeasure: 7, playableParts: ['rh', 'lh'] }];
const planOf = (segments = two) => createCoachPlan({ scoreId: 'files:e.mxl', fingerprint: 'e', segments, tempoMap: [{ onsetQuarter: 0, bpm: 90 }], certification: OLD_SILVER_POLICY });
const tiny = [{ id: 'one', inMeasure: 0, outMeasure: 0, playableParts: ['rh'] }, { id: 'two', inMeasure: 1, outMeasure: 1, playableParts: ['rh'] }];

const spans = { 'measure:0': { diagnostics: { expected_notes: 4, missed_notes: 0, wrong_notes: 0 } }, 'measure:1': { diagnostics: { expected_notes: 4, missed_notes: 3, wrong_notes: 0 } } };
const take = (criteria) => ({ status: 'completed', inputContractVersion: 'onsets-v1', criteria: { completeness: 1, cleanliness: 1, placement: 1, ...criteria },
  diagnostics: { expected_notes: 16, matched_notes: 12, wrong_notes: 0, missed_notes: 0 }, spans });
const good = take({});
const late = take({ placement: 0.2 });
const dirty = take({ completeness: 0.7, cleanliness: 0.5 });
const lost = take({ completeness: 0.3, cleanliness: 0.4, placement: 0.2 });
const shifted = { ...late, entryShift: { beats: 1 } };

let n = 0;
const event = (state, plan, payload, dayKey = DAY) => applyCoachEvent(state, { id: `x${n += 1}`, ...payload }, { plan, now: `${dayKey}T12:00:00Z`, dayKey });
const play = (state, plan, task, result, dayKey) => event(state, plan, { type: 'outcome', task, result }, dayKey);
const twice = (state, plan, task, result, dayKey) => play(play(state, plan, task, result, dayKey), plan, task, result, dayKey);
const select = (state, plan, task, dayKey) => event(state, plan, { type: 'selection', task }, dayKey);
const view = (plan, state, dayKey = DAY) => projectCoach({ plan, state, dayKey });
const step = (plan, find, passageId = plan.segments[0].id) => plan.tasks.find((t) => t.passageId === passageId && find(t));
const rhythmOf = (plan) => step(plan, (t) => t.rhythm);
const timedOf = (plan) => step(plan, (t) => t.track === 'gold' && t.mode === 'cued' && !t.rhythm);
const masteryOf = (plan) => step(plan, (t) => t.mastery);
const chainOf = (task) => { const chain = []; for (let cur = task; cur; cur = cur.parent) chain.push(cur); return chain; };
const exitOf = (state, id) => state.exits?.[id] ?? null;
const bronze = (plan) => plan.tasks.filter((t) => t.assist === 'none' && t.unitKind === 'passage')
  .reduce((state, check) => twice(state, plan, check, good), undefined);

/** Miss `root` into its drill, pass the drill back out, again and again. */
function bounce(plan, root, miss, slot = 'goldResume') {
  let state; const drills = [];
  for (let round = 0; round < 3; round += 1) {
    state = twice(state, plan, root, miss);
    const drill = state[slot];
    if (!drill) break;
    drills.push(drill);
    state = twice(state, plan, drill, good);
  }
  return { state, drills };
}

describe('the fall budget', () => {
  it('a rhythm step missed and its drill passed, over and over, ends in an exit that skips the rhythm', () => {
    const plan = planOf(); const rhythm = rhythmOf(plan);
    const { state, drills } = bounce(plan, rhythm, dirty);
    expect(drills).toHaveLength(2);
    expect(state.falls.a).toEqual({ dayKey: DAY, counts: { [rhythm.key]: 3 } });
    expect(state.skippedRhythm).toMatchObject({ a: DAY });
    expect(state.setAside?.a).toBeUndefined();
    expect(state.goldResume).toBeNull();
    expect(exitOf(state, 'a')).toMatchObject({ dayKey: DAY, win: { reason: 'win' } });
  });

  it('a timed step bouncing ends in a set-aside, and nothing earned is lost', () => {
    const plan = planOf(); const timed = timedOf(plan);
    let state = bronze(plan);
    const earned = structuredClone({ achievements: state.achievements, silverBar: state.silverBar });
    for (let round = 0; round < 2; round += 1) {
      state = twice(state, plan, timed, late);
      state = twice(state, plan, state.goldResume, good);
    }
    const before = structuredClone(state.achievements);
    state = twice(state, plan, timed, late);
    expect(state.setAside.a).toBe(DAY);
    expect(state.resume).toBeNull();
    expect(state.goldResume).toBeNull();
    expect(state.achievements).toEqual(before);
    expect(state.silverBar).toEqual(earned.silverBar);
    expect(view(plan, state).certifications.a.silver).not.toBeNull();
  });

  it('counts a step alternating between two different drills as one budget', () => {
    const plan = planOf(); const timed = timedOf(plan);
    let state = twice(undefined, plan, timed, late);
    const slower = state.goldResume;
    state = twice(state, plan, slower, good);
    state = twice(state, plan, timed, lost);
    const other = state.goldResume;
    expect(other.key).not.toBe(slower.key);
    state = twice(state, plan, other, good);
    state = twice(state, plan, timed, late);
    expect(exitOf(state, 'a')).not.toBeNull();
  });

  it('replaying the left step counts a fall for each two further misses, never for one', () => {
    const plan = planOf(); const timed = timedOf(plan);
    const again = (state) => play(select(state, plan, timed), plan, timed, late);
    let state = twice(undefined, plan, timed, late);
    state = again(state);
    expect(state.falls.a.counts).toEqual({ [timed.key]: 1 });
    state = again(state);
    expect(state.falls.a.counts).toEqual({ [timed.key]: 2 });
    state = again(state);
    expect(exitOf(state, 'a')).toBeNull();
    state = again(state);
    expect(exitOf(state, 'a')).not.toBeNull();
  });

  it('a first walk down the ladder (100, 85, 70, 50, bars) does not exit', () => {
    // entryBpm raised so this 120 bpm piece still opens its rhythm step at score tempo (the whole ladder is walked).
    const plan = createCoachPlan({ scoreId: 'files:e.mxl', fingerprint: 'e', segments: two, tempoMap: [{ onsetQuarter: 0, bpm: 120 }], certification: OLD_SILVER_POLICY,
      goldLadder: { entryBpm: 120 } });
    let state; let task = rhythmOf(plan); const walked = [task.tempoPercent];
    for (let i = 0; i < 4; i += 1) {
      state = twice(state, plan, task, dirty);
      task = state.goldResume;
      walked.push(task.reason === 'slower-beat' ? task.tempoPercent : task.reason);
    }
    expect(walked).toEqual([100, 85, 70, 50, 'focus-bars']);
    expect(exitOf(state, 'a')).toBeNull();
    expect(Object.values(state.falls.a.counts)).toEqual([1, 1, 1, 1]);
  });

  it('climbs and back-chaining are not falls', () => {
    const plan = planOf([{ id: 'tail', inMeasure: 5, outMeasure: 8, playableParts: ['rh', 'lh'] }]);
    const together = step(plan, (t) => t.skill === 'together');
    let state = twice(undefined, plan, together, { ...dirty, spans: { 'measure:8': { diagnostics: { expected_notes: 8, missed_notes: 4, wrong_notes: 2 } } } });
    state = twice(state, plan, state.resume, good);
    expect(state.resume.reason).toBe('back-chain');
    expect(state.falls.tail.counts).toEqual({ [together.key]: 1 });
  });

  it('a new day starts the budget again', () => {
    const plan = planOf(); const timed = timedOf(plan);
    let state;
    for (let round = 0; round < 2; round += 1) {
      state = twice(state, plan, timed, late);
      state = twice(state, plan, state.goldResume, good);
    }
    state = twice(state, plan, timed, late, NEXT);
    expect(exitOf(state, 'a')).toBeNull();
    expect(state.falls.a).toEqual({ dayKey: NEXT, counts: { [timed.key]: 1 } });
  });

  it('every step-back counts toward "come back later", and a manual set-aside clears the count', () => {
    const plan = planOf(); const timed = timedOf(plan);
    let state = twice(undefined, plan, timed, late);
    expect(view(plan, state).canSetAside.a).toBe(false);
    state = twice(state, plan, state.goldResume, late);
    expect(view(plan, state).canSetAside.a).toBe(true);
    state = event(state, plan, { type: 'set-aside', task: timed });
    state = select(state, plan, timed);
    expect(view(plan, state).canSetAside.a).toBe(false);
  });
});

describe('nothing smaller: listen first, then the exit', () => {
  const dead = (plan) => step(plan, (t) => t.skill === 'notes', 'one');

  it('the second miss keeps the step and listens first, drills and Gold work included', () => {
    const plan = planOf(tiny); const only = dead(plan);
    const state = twice(undefined, plan, only, dirty);
    expect(state.resume.key).toBe(only.key);
    expect(state.listened.one).toMatchObject({ dayKey: DAY, key: only.key });
    expect(wantsListenFirst(state.evidence, only, null, state, DAY)).toBe(true);
    expect(wantsListenFirst(state.evidence, { ...only, depth: 2, track: 'gold' }, null, state, DAY)).toBe(true);
    expect(wantsListenFirst(state.evidence, only, null, state, NEXT)).toBe(false);
    expect(wantsListenFirst(state.evidence, { ...only, review: true }, null, state, DAY)).toBe(false);
    expect(exitOf(state, 'one')).toBeNull();
  });

  it('two further misses exit, even across another step and a new visit', () => {
    const plan = planOf(tiny); const only = dead(plan);
    const check = step(plan, (t) => t.assist === 'none', 'one');
    let state = twice(undefined, plan, only, dirty);
    state = play(state, plan, only, dirty);
    expect(exitOf(state, 'one')).toBeNull();
    state = play(state, plan, check, good);
    state = play(state, plan, only, dirty);
    expect(exitOf(state, 'one')).not.toBeNull();
    expect(state.setAside.one).toBe(DAY);
  });

  it('a timing-only dead end gives listen, then exit', () => {
    const plan = planOf(); const timed = timedOf(plan);
    // The bottom of the timing ladder: a rhythm tap of one bar, one hand, at the slowest speed.
    const floor = { ...timed, rhythm: true, tempoPercent: 60, range: { start: 0, end: 0 }, parts: ['rh'], depth: 2, reason: 'focus-bars', parent: { ...timed, depth: 1, parent: timed } };
    let state = twice(undefined, plan, floor, late);
    expect(state.goldResume.tempoPercent).toBe(60);
    expect(view(plan, state).goldResume).not.toBeNull();
    expect(wantsListenFirst(state.evidence, state.goldResume, null, state, DAY)).toBe(true);
    state = twice(state, plan, state.goldResume, late);
    expect(state.setAside.a).toBe(DAY);
    expect(exitOf(state, 'a').win).toMatchObject({ range: { start: 0, end: 0 }, parts: ['rh'], mode: 'free' });
  });

  it('a named shifted entry neither records listening nor counts toward the exit', () => {
    const plan = planOf(); const timed = timedOf(plan);
    let state = twice(undefined, plan, timed, shifted);
    expect(state.goldResume.key).toBe(timed.key);
    expect(state.listened).toBeUndefined();
    expect(state.falls).toBeUndefined();
  });
});

describe('the win take', () => {
  const exited = (plan = planOf()) => bounce(plan, rhythmOf(plan), dirty).state;

  it('is free, of the same bars and hands, with lit keys, no parent and its own key', () => {
    const plan = planOf(); const win = exitOf(exited(plan), 'a').win;
    expect(win).toMatchObject({ passageId: 'a', skill: 'win', reason: 'win', mode: 'free', tempoPercent: null, depth: 0 });
    expect(win.parent).toBeUndefined();
    expect(win.rhythm).toBeUndefined();
    expect(win.assist).toBeUndefined();
    expect(plan.tasks.map((t) => t.key)).not.toContain(win.key);
  });

  it('is the recommendation until played', () => {
    const plan = planOf(); const state = exited(plan);
    const shown = view(plan, state);
    expect(shown.recommended.key).toBe(exitOf(state, 'a').win.key);
    expect(shown.win.key).toBe(shown.recommended.key);
    expect(shown.exitedToday).toMatchObject({ a: true, b: false });
    expect(shown.exhaustedToday).toBe(false);
  });

  it.each([['passed', good], ['missed', dirty], ['empty', { status: 'completed', criteria: {}, diagnostics: {} }]])('%s: records nothing and moves on to the next unit', (_name, result) => {
    const plan = planOf(); let state = exited(plan);
    const win = exitOf(state, 'a').win;
    state = select(state, plan, win);
    const before = structuredClone(state);
    state = play(state, plan, win, result);
    expect(state.evidence).toEqual(before.evidence);
    expect(state.counts).toEqual(before.counts);
    expect(state.achievements).toEqual(before.achievements);
    expect(state.resume).toEqual(before.resume);
    expect(exitOf(state, 'a')).toEqual({ dayKey: DAY, win: null });
    expect(view(plan, state).recommended.passageId).toBe('b');
    expect(view(plan, state).piece.nextPassageId).toBe('b');
    expect(coachSummary(view(plan, state), { now: `${DAY}T12:00:00Z` }).nextPassageId).toBe('b');
  });

  it('starting something else ends it', () => {
    const plan = planOf(); let state = exited(plan);
    state = select(state, plan, step(plan, (t) => t.skill === 'together', 'b'));
    expect(exitOf(state, 'a')).toEqual({ dayKey: DAY, win: null });
    expect(view(plan, state).exitedToday.a).toBe(true);
  });

  it('with no other stop, nothing is recommended today', () => {
    const plan = planOf([two[0]]); let state = exited(plan);
    state = play(state, plan, exitOf(state, 'a').win, good);
    const shown = view(plan, state);
    expect(shown.recommended).toBeNull();
    expect(shown.exhaustedToday).toBe(true);
    const tomorrow = view(plan, state, NEXT);
    expect(tomorrow.recommended.passageId).toBe('a');
    expect(tomorrow.exhaustedToday).toBe(false);
  });

  it('picking the unit brings it back; its falls stay counted, so another fall off the same step exits again', () => {
    const plan = planOf([two[0]]); const rhythm = rhythmOf(plan);
    let state = exited(plan);
    state = select(state, plan, rhythm);
    expect(exitOf(state, 'a')).toBeNull();
    expect(view(plan, state).recommended).not.toBeNull();
    state = twice(state, plan, rhythm, dirty);
    expect(exitOf(state, 'a')).not.toBeNull();
  });

  it('has the words for its card whatever the take', () => {
    const win = exitOf(exited(), 'a').win;
    for (const result of [good, dirty]) expect(coachFeedback(result, win)).toEqual({ title: 'You did it', detail: 'More next time.', reason: 'win' });
  });
});

describe('what the budget leaves alone', () => {
  it('every task an endless run of misses produces stays within the chain the server accepts, and the run ends', () => {
    for (const miss of [late, dirty, lost]) {
      const plan = planOf();
      // A free step asks nothing of timing, so a late take passes it.
      for (const root of plan.tasks.filter((t) => t.passageId === 'a' && (miss !== late || t.mode === 'cued'))) {
        let state; let task = root; let takes = 0;
        while (!exitOf(state ?? {}, 'a') && takes < 40) {
          state = play(state, plan, task, miss); takes += 1;
          task = state.exits?.a ? task : state.goldResume ?? state.resume ?? task;
          expect(chainOf(task).length).toBeLessThanOrEqual(MAX_DRILL_DEPTH + 1);
        }
        expect(exitOf(state, 'a'), `${root.skill} ${takes}`).not.toBeNull();
      }
    }
  });
});

describe('a saved drill sharing a key with a ready step', () => {
  it('is still offered: two timing misses on score tempo drill the 85% speed already earned', () => {
    const plan = planOf(); const full = masteryOf(plan);
    const at85 = step(plan, (t) => t.skill === 'timed-85');
    let state = play(bronze(plan), plan, at85, good);
    state = twice(state, plan, full, late);
    expect(state.goldResume.key).toBe(at85.key);
    expect(view(plan, state).goldResume).toMatchObject({ key: at85.key, depth: 1, reason: 'slower-beat' });
  });
});

describe('replayed events', () => {
  it('reach the same state however they are applied (offline queue and server)', () => {
    const plan = planOf(); const rhythm = rhythmOf(plan); const events = [];
    let live; let task = rhythm;
    for (let i = 0; i < 20 && !live?.exits?.a; i += 1) {
      const sent = { id: `q${i}`, type: 'outcome', task, result: task.key === rhythm.key ? dirty : good };
      events.push(sent);
      live = applyCoachEvent(live, sent, { plan, now: `${DAY}T12:00:00Z`, dayKey: DAY });
      task = live.goldResume ?? rhythm;
    }
    const replayed = events.reduce((state, sent) => applyCoachEvent(state && structuredClone(state), structuredClone(sent), { plan, now: `${DAY}T12:00:00Z`, dayKey: DAY }), undefined);
    expect(replayed).toEqual(live);
    expect(replayed.exits.a.win.reason).toBe('win');
  });
});

// Every way found to go round for ever. Each drives the coach as the kiosk does and must reach an exit within a bound.
describe('every loop ends', () => {
  const LIMIT = 60;
  const one = [{ id: 'one', inMeasure: 0, outMeasure: 0, playableParts: ['rh'] }];
  /**
   * `pattern` is one letter per take (N miss, P pass), repeated. `follow` plays whatever the coach saved (as the kiosk
   * does); otherwise the same step again, picked first (`reselect`) or not.
   */
  function run(plan, root, { pattern = 'N', follow = true, reselect = false, miss = dirty, start } = {}) {
    let state = start; let task = root;
    for (let takes = 1; takes <= LIMIT; takes += 1) {
      if (follow || reselect) state = select(state, plan, task);
      state = play(state, plan, task, pattern[(takes - 1) % pattern.length] === 'N' ? miss : good);
      const unit = root.passageId;
      if (state.exits?.[unit]) return { takes, state };
      if (follow) task = [state.goldResume, state.resume].find((saved) => saved?.passageId === unit) ?? task;
    }
    return { takes: Infinity, state };
  }
  const checkOf = (plan) => step(plan, (t) => t.assist === 'none');
  const reviewOf = (task) => ({ ...task, review: true, reason: 'freshness' });
  const certified = (plan) => bronze(plan);
  const cases = [
    ['review check, always missed', planOf, (p) => reviewOf(checkOf(p)), {}, 10],
    ['review check, NNPP', planOf, (p) => reviewOf(checkOf(p)), { pattern: 'NNPP' }, 10],
    ['review score tempo, timing misses', planOf, (p) => reviewOf(masteryOf(p)), { miss: late }, 10],
    ['review score tempo, NNPP', planOf, (p) => reviewOf(masteryOf(p)), { miss: late, pattern: 'NNPP' }, 10],
    ['step picked again every time', planOf, timedOf, { follow: false, reselect: true, miss: late }, 6],
    ['step replayed without picking', planOf, timedOf, { follow: false, miss: late }, 6],
    ['review replayed', planOf, (p) => reviewOf(masteryOf(p)), { follow: false, reselect: true, miss: late }, 6],
    ['one-bar passage, miss miss pass', () => planOf(one), checkOf, { pattern: 'NNP' }, 8],
    ['one-bar passage, always missed', () => planOf(one), checkOf, {}, 4],
    ['one-bar notes step, miss miss pass', () => planOf(one), (p) => step(p, (t) => t.skill === 'notes'), { pattern: 'NNP' }, 8],
    ['shifted start every time', planOf, timedOf, { miss: shifted }, 7],
    ['shifted start, replayed', planOf, timedOf, { miss: shifted, follow: false, reselect: true }, 7],
  ];

  it.each(cases)('%s', (_name, plan_, rootOf, options, bound) => {
    const plan = plan_(); const root = rootOf(plan);
    const start = root.review ? certified(plan) : undefined;
    const earned = structuredClone({ achievements: start?.achievements ?? {}, silverBar: start?.silverBar });
    const { takes, state } = run(plan, root, { ...options, start });
    expect(takes).toBe(bound);
    if (root.review) expect({ achievements: state.achievements, silverBar: state.silverBar }).toEqual(earned);
  });

  it("a review's exit skips the review for the day and offers the win, setting nothing aside", () => {
    const plan = planOf(); const review = reviewOf(masteryOf(plan));
    const { state } = run(plan, review, { miss: late, start: certified(plan) });
    expect(state.reviewSkipped.a).toBe(DAY);
    expect(state.exits.a.win.reason).toBe('win');
    expect(state.setAside?.a).toBeUndefined();
    expect(state.skippedRhythm).toBeUndefined();
    expect(state.goldResume).toBeNull();
  });

  it('four shifted starts are excused: the same step, nothing recorded', () => {
    const plan = planOf(); const timed = timedOf(plan);
    let state;
    for (let i = 0; i < 4; i += 1) state = play(state, plan, timed, shifted);
    expect(state.goldResume.key).toBe(timed.key);
    expect(state.listened).toBeUndefined();
    expect(state.falls).toBeUndefined();
    state = play(state, plan, timed, shifted);
    expect(state.listened.a).toMatchObject({ key: timed.key, misses: 0 });
  });

  it('every step of a passage, a one-bar passage and its reviews ends, whatever is missed', () => {
    let worst = 0;
    for (const plan of [planOf(), planOf(one)]) {
      const roots = plan.tasks.filter((t) => t.passageId === plan.segments[0].id);
      for (const root of [...roots, ...roots.filter((t) => t.assist === 'none' || t.mastery).map(reviewOf)]) {
        for (const miss of [late, dirty, lost, shifted]) {
          // A free step asks nothing of timing, so a late take passes it.
          if ((miss === late || miss === shifted) && root.mode !== 'cued') continue;
          for (const how of [{}, { follow: false }, { follow: false, reselect: true }]) {
            const { takes } = run(plan, root, { ...how, miss });
            expect(takes, `${root.skill} ${root.review ? 'review ' : ''}${JSON.stringify(how)}`).toBeLessThanOrEqual(LIMIT);
            worst = Math.max(worst, takes);
          }
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(25);
  });
});

describe('skip rhythm from a drill of the rhythm step', () => {
  it('drops a saved drill that does not itself tap the rhythm', () => {
    const plan = planOf(); const rhythm = rhythmOf(plan);
    const drill = { ...rhythm, key: undefined, rhythm: undefined, skill: 'bars', reason: 'smaller', mode: 'free', depth: 1, parent: rhythm };
    let state = select(undefined, plan, drill);
    expect(state.goldResume).not.toBeNull();
    state = event(state, plan, { type: 'skip-rhythm', task: rhythm });
    expect(state.goldResume).toBeNull();
  });
});
