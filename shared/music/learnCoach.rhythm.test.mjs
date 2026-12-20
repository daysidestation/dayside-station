import { describe, expect, it } from 'vitest';
import { createCoachPlan, projectCoach, applyCoachEvent, coachTaskKey, goldEntryPercent, rhythmTemposFor } from './learnCoach.mjs';

const segments = [{ id: 'a', inMeasure: 0, outMeasure: 3, playableParts: ['rh', 'lh'] }, { id: 'b', inMeasure: 4, outMeasure: 7, playableParts: ['rh', 'lh'] }];
const plan = createCoachPlan({ scoreId: 'files:t.musicxml', fingerprint: 'fp', segments, tempoMap: [{ onsetQuarter: 0, bpm: 90 }], goldLadder: { minBpm: 40 } });
const good = { status: 'completed', inputContractVersion: 'onsets-v1', criteria: { completeness: 1, cleanliness: 1, placement: 1 }, diagnostics: { expected_notes: 8, matched_notes: 8, wrong_notes: 0, missed_notes: 0 } };
const lateOnly = { ...good, criteria: { completeness: 1, cleanliness: 1, placement: 0.2 }, diagnostics: { expected_notes: 8, matched_notes: 8, wrong_notes: 0, missed_notes: 0 } };
const dayKey = '2026-11-23';
let n = 0;
const play = (state, task, result = good) => applyCoachEvent(state, { id: `r${++n}`, type: 'outcome', task, result }, { plan, now: '2026-11-23T18:00:00Z', dayKey });
const step = (skill) => plan.tasks.find((t) => t.passageId === 'a' && t.skill === skill);

describe('rhythm recovery rung', () => {
  it('is offered when timing keeps failing at the slowest tempo, instead of nothing smaller', () => {
    const task = step('timed-50');
    const state = play(play(undefined, task, lateOnly), task, lateOnly);
    const resume = projectCoach({ plan, state, dayKey }).goldResume;
    expect(resume).toMatchObject({ reason: 'rhythm', rhythm: true, label: 'Tap the rhythm', depth: 1, mode: 'cued', tempoPercent: 50, parts: ['rh', 'lh'] });
  });
  it('is not offered while a slower tempo exists: that comes first', () => {
    const task = step('timed-70');
    const state = play(play(undefined, task, lateOnly), task, lateOnly);
    expect(projectCoach({ plan, state, dayKey }).goldResume).toMatchObject({ reason: 'slower-beat', tempoPercent: 50 });
  });
  it('never nests: a failed rhythm take goes to the ordinary smaller steps', () => {
    const task = step('timed-50');
    let state = play(play(undefined, task, lateOnly), task, lateOnly);
    const rhythm = projectCoach({ plan, state, dayKey }).goldResume;
    state = play(play(state, rhythm, lateOnly), rhythm, lateOnly);
    expect(projectCoach({ plan, state, dayKey }).goldResume).toMatchObject({ depth: 2 });
    expect(projectCoach({ plan, state, dayKey }).goldResume.reason).not.toBe('rhythm');
  });
  it('has its own key, so a pitchless pass is never credit for the real timed step', () => {
    const task = step('timed-50');
    let state = play(play(undefined, task, lateOnly), task, lateOnly);
    const rhythm = projectCoach({ plan, state, dayKey }).goldResume;
    expect(coachTaskKey(rhythm)).not.toBe(coachTaskKey(task));
    state = play(play(state, rhythm), rhythm);
    const skills = projectCoach({ plan, state, dayKey }).segments.find((s) => s.id === 'a').skills;
    expect(skills.find((s) => s.skill === 'timed-50').ready).toBe(false);
  });
  it('and a real pass never counts for the rhythm rung, which a pass returns to its parent', () => {
    const task = step('timed-50');
    let state = play(play(undefined, task, lateOnly), task, lateOnly);
    const rhythm = projectCoach({ plan, state, dayKey }).goldResume;
    state = play(play(state, rhythm), rhythm);
    expect(projectCoach({ plan, state, dayKey }).goldResume).toMatchObject({ skill: 'timed-50' });
    expect(projectCoach({ plan, state, dayKey }).goldResume.rhythm).toBeUndefined();
  });
});

describe('the rhythm step (first of the Gold lap)', () => {
  const plain = createCoachPlan({ scoreId: 'files:t.musicxml', fingerprint: 'fp', segments, tempoMap: [{ onsetQuarter: 0, bpm: 90 }], goldLadder: { minBpm: 40 } });
  const gold = (state) => projectCoach({ plan: plain, state, dayKey }).gold.a;
  const doTwice = (state, task, result = good) => [1, 2].reduce((acc) => applyCoachEvent(acc, { id: `s${++n}`, type: 'outcome', task, result }, { plan: plain, now: '2026-11-23T18:00:00Z', dayKey }), state);
  const stepOf = (skill) => plain.tasks.find((t) => t.passageId === 'a' && t.skill === skill);
  it('is the first Gold step, pitch-free at the opening pace', () => {
    expect(gold(undefined)).toMatchObject({ skill: 'rhythm', rhythm: true, mode: 'cued', tempoPercent: 50, label: 'Tap the rhythm' });
  });
  it('once clear, the right hand at the first speed comes next (there is no beat step)', () => {
    expect(gold(doTwice(undefined, stepOf('rhythm')))).toMatchObject({ skill: 'timed-50-rh' });
    expect(plain.tasks.some((t) => t.skill === 'pulse' || t.mode === 'metronome')).toBe(false);
  });
  it('a pitch-free pass proves no timed step, even at a faster tempo than one', () => {
    const state = doTwice(undefined, stepOf('rhythm'));
    const skills = projectCoach({ plan: plain, state, dayKey }).segments[0].skills;
    for (const skill of ['timed-50-rh', 'timed-50', 'timed-85', 'mastery']) expect(skills.find((s) => s.skill === skill).ready).toBe(false);
  });
  it('playing the real notes in time at either speed proves the rhythm step', () => {
    const slower = projectCoach({ plan: plain, state: doTwice(undefined, stepOf('timed-85')), dayKey }).segments[0].skills;
    expect(slower.find((s) => s.skill === 'rhythm').ready).toBe(true);
    const state = doTwice(undefined, stepOf('mastery'));
    const skills = projectCoach({ plan: plain, state, dayKey }).segments[0].skills;
    expect(skills.find((s) => s.skill === 'rhythm').ready).toBe(true);
  });
  it('speaks of taps, not notes', async () => {
    const { coachFeedback } = await import('./learnCoach.mjs');
    const rhythm = stepOf('rhythm');
    expect(coachFeedback({ ...good, criteria: { completeness: 0.8, cleanliness: 1, placement: 1 } }, rhythm)).toMatchObject({ title: 'A tap went missing', reason: 'coverage' });
    expect(coachFeedback(good, rhythm)).toMatchObject({ title: 'Nice rhythm!', reason: 'passed' });
  });
});

describe('a missed rhythm step slows down over the same bars, and a slower pass clears it', () => {
  const plain = createCoachPlan({ scoreId: 'files:t.musicxml', fingerprint: 'fp', segments, tempoMap: [{ onsetQuarter: 0, bpm: 200 }], goldLadder: { minBpm: 40 } });
  const go = (state, task, result) => applyCoachEvent(state, { id: `w${++n}`, type: 'outcome', task, result }, { plan: plain, now: '2026-11-24T17:00:00Z', dayKey });
  const tapMissing = { ...good, criteria: { completeness: 0.8, cleanliness: 1, placement: 0.6 }, diagnostics: { expected_notes: 8, matched_notes: 7, wrong_notes: 0, missed_notes: 1 } };
  const rhythm = plain.tasks.find((t) => t.passageId === 'a' && t.skill === 'rhythm');
  const resume = (state) => projectCoach({ plan: plain, state, dayKey }).goldResume;
  it('a tap gone missing twice steps the tempo down, never the bars', () => {
    const state = go(go(undefined, rhythm, tapMissing), rhythm, tapMissing);
    expect(resume(state)).toMatchObject({ rhythm: true, reason: 'slower-beat', tempoPercent: 40, range: rhythm.range, parts: rhythm.parts, depth: 1 });
  });
  it('down the ladder to its slowest speed, each one level below the step, then the bars shrink', () => {
    let state = go(go(undefined, rhythm, tapMissing), rhythm, tapMissing);
    for (const tempo of [30, 20]) {
      const drill = resume(state);
      state = go(go(state, drill, tapMissing), drill, tapMissing);
      expect(resume(state)).toMatchObject({ rhythm: true, tempoPercent: tempo, range: rhythm.range, depth: 1 });
    }
    const slowest = resume(state);
    state = go(go(state, slowest, tapMissing), slowest, tapMissing);
    const bars = resume(state);
    expect(bars).toMatchObject({ rhythm: true, tempoPercent: 20, depth: 2 });
    expect(bars.range.end - bars.range.start).toBeLessThan(rhythm.range.end - rhythm.range.start);
  });
  it('a pass at 30% after misses at 50 and 40 clears the step and moves on, never back to the 40% drill', () => {
    let state = go(go(undefined, rhythm, tapMissing), rhythm, tapMissing);
    const at40 = resume(state);
    state = go(go(state, at40, tapMissing), at40, tapMissing);
    const at30 = resume(state);
    expect(at30).toMatchObject({ tempoPercent: 30 });
    state = go(go(state, at30, good), at30, good);
    const after = projectCoach({ plan: plain, state, dayKey });
    expect(after.segments.find((s) => s.id === 'a').skills.find((s) => s.skill === 'rhythm').ready).toBe(true);
    expect(after.goldResume?.rhythm).not.toBe(true);
    expect(after.gold.a).toMatchObject({ skill: 'timed-50-rh' });
  });
  it('two passes at the slower speed clear the rhythm step, and the lap moves on', () => {
    let state = go(go(undefined, rhythm, tapMissing), rhythm, tapMissing);
    const drill = resume(state);
    state = go(go(state, drill, good), drill, good);
    const skills = projectCoach({ plan: plain, state, dayKey }).segments.find((s) => s.id === 'a').skills;
    expect(skills.find((s) => s.skill === 'rhythm').ready).toBe(true);
    expect(projectCoach({ plan: plain, state, dayKey }).gold.a).toMatchObject({ skill: 'timed-50-rh' });
  });
});

describe('the first timed step starts at a speed the child can enter', () => {
  const planAt = (bpm, goldLadder = { minBpm: 40 }) => createCoachPlan({ scoreId: 'files:t.musicxml', fingerprint: 'fp', segments, tempoMap: bpm ? [{ onsetQuarter: 0, bpm }] : [], goldLadder });
  const rhythmOf = (p) => p.tasks.find((t) => t.passageId === 'a' && t.skill === 'rhythm');
  it('raises half speed toward 40 bpm within the hard limits', () => {
    expect([80, 60, 120, undefined].map(bpm => goldEntryPercent(bpm, {}))).toEqual([50, 67, 50, 50]);
    expect(goldEntryPercent(30, {})).toBe(85);
    expect(goldEntryPercent(210, { entryBpm: 80 })).toBe(38);
    expect(goldEntryPercent(20000, {})).toBe(1);
  });
  it.each([[60, 67], [30, 85], [undefined, 50]])('opens both X and pitch below score speed at %s bpm', (bpm, opening) => {
    const p = planAt(bpm, {});
    expect(rhythmOf(p).tempoPercent).toBe(opening);
    expect(p.tasks.find(t => t.track === 'gold' && !t.rhythm).tempoPercent).toBe(opening);
    expect(p.goldTempos.at(-1)).toBe(100);
    expect(p.tasks.filter(t => t.track === 'silver').every(t => t.mode === 'free')).toBe(true);
  });
  it('keeps faster household speeds and skips X from the outset when disabled', () => {
    const p = createCoachPlan({ ...planAt(200, { tempos: [60, 100], entryBpm: 80 }), standards: { rhythmStep: false } });
    expect(p.goldTempos).toEqual([40, 60, 100]);
    expect(projectCoach({ plan: p, dayKey }).gold.a).toMatchObject({ skill: 'timed-40-rh' });
  });
  it('keeps a new manual mastery choice but drops a legacy unearned resume even after another event', () => {
    const saved = applyCoachEvent(undefined, { id: 'sel', type: 'selection', task: step('mastery') }, { plan, dayKey });
    expect(projectCoach({ plan, state: saved, dayKey }).goldResume.skill).toBe('mastery');
    const old = { ...saved, ladder: 3 };
    expect(projectCoach({ plan, state: old, dayKey }).goldResume).toBeNull();
    const changed = applyCoachEvent(old, { id: 'other', type: 'selection', task: step('silver') }, { plan, dayKey });
    expect(projectCoach({ plan, state: changed, dayKey }).goldResume).toBeNull();
  });
  it('an old rhythm pass at score tempo still proves the new, slower rung', () => {
    const fast = planAt(200);
    const old = { ...rhythmOf(fast), tempoPercent: 100 };
    const state = [1, 2].reduce((acc) => applyCoachEvent(acc, { id: `o${++n}`, type: 'outcome', task: old, result: good }, { plan: fast, now: '2026-11-23T18:00:00Z', dayKey }), undefined);
    expect(projectCoach({ plan: fast, state, dayKey }).segments[0].skills.find((s) => s.skill === 'rhythm').ready).toBe(true);
  });
});

describe('a take that never found the cue goes slower (cueCapped)', () => {
  const capped = { ...good, criteria: { completeness: 0, cleanliness: 0, placement: 0 }, diagnostics: { expected_notes: 8, matched_notes: 0, wrong_notes: 0, missed_notes: 8 }, cueCapped: true };
  const fast = createCoachPlan({ scoreId: 'files:t.musicxml', fingerprint: 'fp', segments, tempoMap: [{ onsetQuarter: 0, bpm: 90 }], goldLadder: { minBpm: 40 } });
  const go = (state, task, result) => applyCoachEvent(state, { id: `c${++n}`, type: 'outcome', task, result }, { plan: fast, now: '2026-12-06T18:00:00Z', dayKey });
  it('one capped timed take at 85% is followed by 70%, as a slower-beat step', () => {
    const task = fast.tasks.find((t) => t.passageId === 'a' && t.skill === 'timed-85');
    const state = go(undefined, task, capped);
    expect(projectCoach({ plan: fast, state, dayKey }).goldResume).toMatchObject({ reason: 'slower-beat', tempoPercent: 70 });
  });
  it('the same take without the flag (nothing played) is not read as a timing miss', () => {
    const task = fast.tasks.find((t) => t.passageId === 'a' && t.skill === 'timed-85');
    const { cueCapped, ...plain } = capped;
    const state = go(go(undefined, task, plain), task, plain);
    expect(projectCoach({ plan: fast, state, dayKey }).goldResume?.reason).not.toBe('slower-beat');
  });
});

describe('final review fixes: a capped take is not a free pass for broken input, and an old 100% rhythm resume is not kept', () => {
  const mk = (bpm) => createCoachPlan({ scoreId: 'files:t.musicxml', fingerprint: 'fp', segments, tempoMap: [{ onsetQuarter: 0, bpm }], goldLadder: { minBpm: 40 } });
  const slowPlan = mk(90); const fastPlan = mk(200);
  const empty = { status: 'completed', inputContractVersion: 'onsets-v1', cueCapped: true, criteria: { completeness: 0, cleanliness: 0, placement: 0 }, diagnostics: { expected_notes: 8, matched_notes: 0, wrong_notes: 0, missed_notes: 8 } };
  it('an invalid capped take (a broken link, not a slow child) changes nothing', () => {
    const task = fastPlan.tasks.find((t) => t.passageId === 'a' && t.skill === 'timed-85');
    const state = applyCoachEvent(undefined, { id: 'inv', type: 'outcome', task, result: { ...empty, validity: 'invalid' } }, { plan: fastPlan, now: '2026-12-06T18:00:00Z', dayKey });
    expect(state?.evidence?.length ?? 0).toBe(0);
  });
  it('a capped take says the count went by, not "progress is safe, check the piano"', async () => {
    const { coachFeedback } = await import('./learnCoach.mjs');
    const task = fastPlan.tasks.find((t) => t.passageId === 'a' && t.skill === 'timed-85');
    expect(coachFeedback(empty, task)).toMatchObject({ reason: 'cue-missed' });
  });
  it('a capped take on a due review never lapses the unit', () => {
    const task = { ...fastPlan.tasks.find((t) => t.passageId === 'a' && t.skill === 'mastery'), review: true, reason: 'freshness' };
    const state = applyCoachEvent(undefined, { id: 'rv', type: 'outcome', task, result: empty }, { plan: fastPlan, now: '2026-12-06T18:00:00Z', dayKey });
    expect(state?.retention?.a?.lapses ?? 0).toBe(0);
  });
  it('a Gold resume saved on the old 100% rhythm step is dropped when the step now opens slower', () => {
    const oldRhythm = { ...slowPlan.tasks.find((t) => t.passageId === 'a' && t.skill === 'rhythm'), tempoPercent: 100 };
    oldRhythm.key = coachTaskKey(oldRhythm);
    expect(oldRhythm.tempoPercent).toBe(100);
    const saved = applyCoachEvent(undefined, { id: 'sel', type: 'selection', task: oldRhythm }, { plan: slowPlan, now: '2026-12-06T18:00:00Z', dayKey });
    const resume = projectCoach({ plan: fastPlan, state: saved, dayKey }).goldResume;
    expect(resume?.tempoPercent).not.toBe(100);
    expect(projectCoach({ plan: fastPlan, state: saved, dayKey }).gold.a).toMatchObject({ skill: 'rhythm', tempoPercent: 50 });
  });
});

describe('a missed rhythm take on a fast-marked piece slows below the Gold rungs, to the bpm floor', () => {
  it('rhythmTemposFor extends the rungs down to minBpm in 10-point steps', () => {
    expect(rhythmTemposFor([50, 70, 85, 100], { minBpm: 60 }, [{ onsetQuarter: 0, bpm: 200 }])).toEqual([30, 40, 50, 70, 85, 100]);
    // A floor within a step of the rung above replaces it, never a near-duplicate pair.
    expect(rhythmTemposFor([50, 70, 85, 100], { minBpm: 75 }, [{ onsetQuarter: 0, bpm: 200 }])).toEqual([38, 50, 70, 85, 100]);
    // Already slow enough, or no tempo known: the rungs as they are.
    expect(rhythmTemposFor([67, 70, 85, 100], { minBpm: 60 }, [{ onsetQuarter: 0, bpm: 90 }])).toEqual([67, 70, 85, 100]);
    expect(rhythmTemposFor([50, 70, 85, 100], { minBpm: 60 }, [])).toEqual([50, 70, 85, 100]);
  });
  it('a 200 bpm score: 100 bpm, then 80, then 60, over the same bars, then the bars shrink at 60', () => {
    const fast = createCoachPlan({ scoreId: 'files:t.musicxml', fingerprint: 'fp', segments, tempoMap: [{ onsetQuarter: 0, bpm: 200 }], goldLadder: { minBpm: 60 } });
    const go = (state, task, result) => applyCoachEvent(state, { id: `f${++n}`, type: 'outcome', task, result }, { plan: fast, now: '2026-12-07T18:00:00Z', dayKey });
    const rushed = { ...good, criteria: { completeness: 1, cleanliness: 1, placement: 0.6 } };
    const resume = (state) => projectCoach({ plan: fast, state, dayKey }).goldResume;
    const rhythm = fast.tasks.find((t) => t.passageId === 'a' && t.skill === 'rhythm');
    expect(rhythm.tempoPercent).toBe(50);
    let state = go(go(undefined, rhythm, rushed), rhythm, rushed);
    for (const tempo of [40, 30]) {
      expect(resume(state)).toMatchObject({ rhythm: true, reason: 'slower-beat', tempoPercent: tempo, range: rhythm.range, depth: 1 });
      const drill = resume(state);
      state = go(go(state, drill, rushed), drill, rushed);
    }
    const bars = resume(state);
    expect(bars).toMatchObject({ rhythm: true, tempoPercent: 30, depth: 2 });
    expect(bars.range.end - bars.range.start).toBeLessThan(rhythm.range.end - rhythm.range.start);
  });
  it('a pass at the floor clears the rhythm step', () => {
    const fast = createCoachPlan({ scoreId: 'files:t.musicxml', fingerprint: 'fp', segments, tempoMap: [{ onsetQuarter: 0, bpm: 200 }], goldLadder: { minBpm: 60 } });
    const go = (state, task, result) => applyCoachEvent(state, { id: `g${++n}`, type: 'outcome', task, result }, { plan: fast, now: '2026-12-07T18:00:00Z', dayKey });
    const rushed = { ...good, criteria: { completeness: 1, cleanliness: 1, placement: 0.6 } };
    const rhythm = fast.tasks.find((t) => t.passageId === 'a' && t.skill === 'rhythm');
    let state = go(go(undefined, rhythm, rushed), rhythm, rushed);
    let drill = projectCoach({ plan: fast, state, dayKey }).goldResume;
    state = go(go(state, drill, rushed), drill, rushed);
    drill = projectCoach({ plan: fast, state, dayKey }).goldResume;
    expect(drill.tempoPercent).toBe(30);
    state = go(go(state, drill, good), drill, good);
    expect(projectCoach({ plan: fast, state, dayKey }).segments.find((s) => s.id === 'a').skills.find((s) => s.skill === 'rhythm').ready).toBe(true);
  });
});
