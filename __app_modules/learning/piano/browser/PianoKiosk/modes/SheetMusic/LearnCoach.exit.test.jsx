// The exit on the kiosk (2026-12-04): after the coach gives up on a step the child gets one easy win, then moves on.
// The office screen has no touch: every move here is a key (`onResultContinue`) or a menu choice (`useKeyStrip`).
import { useState } from 'react';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import KeyboardOnlyContext from './office/KeyboardOnlyContext.js';
import LearnCoach from './LearnCoach.jsx';
import { applyCoachEvent, createCoachPlan, projectCoach } from '../../../../../../../shared/music/learnCoach.mjs';
import { OLD_SILVER_POLICY } from '../../../../../../../shared/music/__fixtures__/oldSilverPolicy.mjs';

const h = vi.hoisted(() => ({ lab: null, log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), sampled: vi.fn() } }));
vi.mock('../../../../../../../frontend/src/lib/logging/Logger.js', () => ({ default: () => ({ child: () => h.log }) }));
vi.mock('../../PianoUserContext.jsx', () => ({ usePianoUser: () => ({ currentUser: 'guest' }) }));
vi.mock('../../PianoMidiContext.jsx', () => ({ usePianoMidi: () => ({ connected: true }) }));
vi.mock('../../PianoConfig.jsx', () => ({ usePianoKioskConfigOptional: () => ({ config: { timezone: 'America/Los_Angeles' } }) }));
vi.mock('./LearnLab.jsx', () => ({ default: (props) => { h.lab = props; return <div>Drill surface{props.resultActions}{props.extraControls}</div>; } }));

const plan = createCoachPlan({ scoreId: 'score', fingerprint: 'fp', certification: { testOutFirst: false, ...OLD_SILVER_POLICY }, tempoMap: [{ onsetQuarter: 0, bpm: 90 }], segments: [
  { id: 'a', barLabel: 'Bars 1–4', inMeasure: 0, outMeasure: 3, playableParts: ['rh', 'lh'] },
  { id: 'b', barLabel: 'Bars 5–8', inMeasure: 4, outMeasure: 7, playableParts: ['rh', 'lh'] }] });
const miss = (n) => ({ assessmentId: `miss-${n}`, status: 'completed', score: 0.2, verdict: { passed: false },
  diagnostics: { expected_notes: 16, matched_notes: 4, missed_notes: 12, wrong_notes: 8 }, criteria: { completeness: 0.3, cleanliness: 0.3, placement: 0.2 } });
const win = (passed) => ({ assessmentId: `win-${passed}`, status: 'completed', score: passed ? 1 : 0.1, verdict: { passed },
  diagnostics: { expected_notes: 16, matched_notes: passed ? 16 : 1 }, criteria: { completeness: passed ? 1 : 0.1, cleanliness: 1, placement: 1 } });
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const take = (result) => act(async () => { h.lab.onStarted(); h.lab.onOutcome(result); });
const key = () => act(async () => { h.lab.onResultContinue(); });
const logged = (name) => h.log.info.mock.calls.filter(([event]) => event === name).map(([, data]) => data);

/** Miss whatever is offered, going on by key, until the coach offers the win. */
async function missUntilWin() {
  for (let n = 0; n < 30; n += 1) {
    if (h.lab.coachingTask.reason === 'win') return n;
    await take(miss(n));
    if (h.lab.onResultContinue) await key();
  }
  throw new Error('no exit');
}

function office({ onBack = vi.fn(), onPassageChange = vi.fn(), strip = {} } = {}) {
  const keys = { input: 'keyboard-only', canListen: false, menuOpen: false, publishStrip: (source, entry) => { if (entry) strip[source] = entry; } };
  function Host() {
    const [id, setId] = useState('a');
    return <LearnCoach score={{ id: 'score', musicXml: '<score />' }} plan={plan} segment={plan.segments.find((s) => s.id === id)} onBack={onBack}
      onPassageChange={(next) => { onPassageChange(next); setId(next); }} />;
  }
  render(<KeyboardOnlyContext.Provider value={keys}><Host /></KeyboardOnlyContext.Provider>);
  return { onBack, onPassageChange, strip };
}
const choices = (strip) => Object.fromEntries(JSON.parse(strip.coach.signature)[1].filter(([, , enabled]) => enabled).map(([id, label]) => [id, label]));

describe('the exit on the office screen, keys only', () => {
  beforeEach(() => { h.lab = null; h.log.info.mockClear(); localStorage.clear(); });

  it.each([true, false])('bounce, exit, win take (run passed: %s), then the next unit', async (passed) => {
    const { onPassageChange, strip } = office();
    await missUntilWin();
    expect(h.lab.coachingTask).toMatchObject({ passageId: 'a', reason: 'win', mode: 'free' });
    expect(h.lab.drill.stepId).toBe(h.lab.coachingTask.key);
    expect(logged('piano.learn.coach.exit')).toEqual([expect.objectContaining({ kind: 'set-aside', reason: expect.any(String), passageId: 'a' })]);
    expect(Object.keys(choices(strip))).not.toContain('later');
    await take(win(passed));
    expect(h.lab.card.copy).toMatchObject({ headline: 'You did it', line: 'More next time.' });
    expect(h.lab.resultLabel).toBe('You did it. More next time.');
    expect(logged('piano.learn.coach.win')).toHaveLength(1);
    expect(Object.keys(choices(strip))).not.toContain('retry');
    // Nothing of unit a is started again on the way out.
    expect(h.lab.coachingTask.reason).toBe('win');
    await act(async () => { h.lab.onCardDone(); });
    expect(onPassageChange).toHaveBeenCalledExactlyOnceWith('b');
    expect(h.lab.coachingTask).toMatchObject({ passageId: 'b' });
  });

  it('the exiting miss offers only the win: any key takes it, and no retry is on the menu', async () => {
    const { strip } = office();
    let n = 0;
    while (!logged('piano.learn.coach.exit').length && n < 30) {
      if (h.lab.onResultContinue) await key();
      await take(miss(n += 1));
    }
    expect(h.lab.resultLabel).toBeTruthy();
    expect(h.lab.resultContinueLabel).toBe('have one more, just for fun');
    expect(Object.keys(choices(strip))).not.toContain('retry');
    await key();
    expect(h.lab.coachingTask).toMatchObject({ passageId: 'a', reason: 'win' });
  });

  it('with every unit exited, the win leads back to the piece list', async () => {
    const { onBack } = office();
    await missUntilWin();
    await take(win(true));
    await act(async () => { h.lab.onCardDone(); });
    await missUntilWin();
    expect(h.lab.coachingTask).toMatchObject({ passageId: 'b' });
    await take(win(true));
    expect(onBack).not.toHaveBeenCalled();
    await act(async () => { h.lab.onCardDone(); });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('a Gold step that ends in the exit hands over the win, not the Gold wall again', async () => {
    const projected = projectCoach({ plan }).segments[0];
    const timed = projected.skills.find((skill) => skill.track === 'gold' && skill.mode === 'cued' && !skill.rhythm);
    render(<LearnCoach score={{ id: 'score', musicXml: '<score />' }} plan={plan} segment={plan.segments[0]} onBack={vi.fn()} skipping={{ default: 'open' }} />);
    await act(async () => { h.lab.onPickStep({ id: timed.key }); });
    await missUntilWin();
    expect(h.lab.coachingTask).toMatchObject({ passageId: 'a', reason: 'win' });
    expect(logged('piano.learn.coach.exit')).toHaveLength(1);
  });
});

describe('Skip rhythm in a rhythm lineage', () => {
  beforeEach(() => { h.lab = null; localStorage.clear(); });
  it('is offered on a drill of the rhythm step, and skips the step it came from', async () => {
    render(<LearnCoach score={{ id: 'score', musicXml: '<score />' }} plan={plan} segment={plan.segments[0]} onBack={vi.fn()} skipping={{ default: 'open' }} />);
    const rhythm = projectCoach({ plan }).segments[0].skills.find((skill) => skill.rhythm);
    await act(async () => { h.lab.onPickStep({ id: rhythm.key }); });
    await take(miss(1));
    await key();
    await take(miss(2));
    await key();
    expect(h.lab.coachingTask.depth).toBeGreaterThan(0);
    await take(miss(3));
    await act(async () => { screen.getByRole('button', { name: 'Skip rhythm' }).click(); });
    expect(h.lab.coachingTask.rhythm).not.toBe(true);
    expect(h.lab.coachingTask.parent).toBeFalsy();
  });
});

describe('listen first at a dead end', () => {
  beforeEach(() => { h.lab = null; localStorage.clear(); });
  it('plays the bars again on a step already listened to this sitting, a drill included', async () => {
    const step = plan.tasks.find((t) => t.passageId === 'a' && t.skill === 'right');
    const dayKey = today();
    const base = projectCoach({ plan, dayKey });
    const coach = { profileId: 'learner', loaded: true, projection: base, state: base.state, dayKey, saveStatus: 'saved', selectTask: vi.fn(), record: vi.fn() };
    const props = { score: { id: 'score', musicXml: '<score />' }, plan, segment: plan.segments[0], onBack: vi.fn() };
    const { rerender } = render(<LearnCoach {...props} coach={coach} />);
    expect(h.lab.coachingTask.key).toBe(step.key);
    expect(h.lab.autoListen).toBe(true);
    act(() => h.lab.onListen({ auto: true }));
    await take(miss(1));
    rerender(<LearnCoach {...props} coach={{ ...coach, state: { ...base.state, listened: { a: { dayKey, key: step.key, misses: 0 } } } }} />);
    expect(h.lab.autoListen).toBe(true);
    act(() => h.lab.onListen({ auto: true }));
    rerender(<LearnCoach {...props} coach={{ ...coach, state: { ...base.state, listened: { a: { dayKey, key: step.key, misses: 0 } } } }} />);
    expect(h.lab.autoListen).toBe(false);
  });
});


// A coach whose state the test can also move from outside, as a reload from the server does.
function liveCoach({ initial, keys = null, segmentId = 'a' } = {}) {
  const api = {};
  let n = 0;
  const apply = (state, payload) => applyCoachEvent(state, { id: payload.id ?? `live-${n += 1}`, ...payload }, { plan, now: `${today()}T12:00:00Z`, dayKey: today() });
  function Host() {
    const [state, setState] = useState(initial);
    api.set = setState;
    const projection = projectCoach({ plan, state, dayKey: today() });
    const coach = { profileId: 'learner', loaded: true, projection, state: state ?? projection.state, dayKey: today(), saveStatus: 'saved', selectTask: vi.fn(),
      record: (task, result) => setState((was) => apply(was, { id: result.assessmentId, type: 'outcome', task, result: { ...result, inputContractVersion: 'onsets-v1' } })) };
    const learn = <LearnCoach score={{ id: 'score', musicXml: '<score />' }} plan={plan} segment={plan.segments.find((s) => s.id === segmentId)} onBack={vi.fn()} skipping={{ default: 'open' }} coach={coach} />;
    return keys ? <KeyboardOnlyContext.Provider value={keys}>{learn}</KeyboardOnlyContext.Provider> : learn;
  }
  api.apply = apply;
  api.view = render(<Host />);
  return api;
}
const outcomes = (state, task, result, times) => { let at = state; for (let i = 0; i < times; i += 1) at = applyCoachEvent(at, { id: `s${Math.random()}`, type: 'outcome', task, result: { ...result, inputContractVersion: 'onsets-v1' } }, { plan, now: `${today()}T12:00:00Z`, dayKey: today() }); return at; };
const clean = { ...win(true), criteria: { completeness: 1, cleanliness: 1, placement: 1 } };
const bronze = () => outcomes(undefined, plan.tasks.find((t) => t.passageId === 'a' && t.assist === 'none'), clean, 2);
/** Miss `task` (and whatever the coach drops to) until unit a has a win pending. */
function exitedState(from, task) {
  let state = from;
  for (let n = 0; n < 40; n += 1) {
    const projection = projectCoach({ plan, state, dayKey: today() });
    if (projection.win) return state;
    state = outcomes(state, projection.goldResume ?? projection.state.resume ?? task, miss(n), 1);
  }
  throw new Error('no exit');
}

describe('after the exit, nothing on screen leads back to the wall', () => {
  beforeEach(() => { h.lab = null; h.log.info.mockClear(); localStorage.clear(); });

  it('a certified unit offers no Practice Bronze on the exit card, on the win, or after it', async () => {
    const strip = {};
    const keys = { input: 'keyboard-only', canListen: false, publishStrip: (source, entry) => { if (entry) strip[source] = entry; } };
    const initial = ['b', 'join:a:b'].reduce((state, id) =>
      outcomes(state, plan.tasks.find((task) => task.passageId === id && task.assist === 'none'), clean, 2), bronze());
    const timed = projectCoach({ plan }).segments[0].skills.find((skill) => skill.track === 'gold' && skill.mode === 'cued' && !skill.rhythm);
    const api = liveCoach({ initial, keys });
    expect(choices(strip).silver).toBe('Practice Bronze');
    // One miss short of the exit, then the exiting take on screen.
    let near = initial;
    for (let n = 0; n < 40; n += 1) {
      const task = projectCoach({ plan, state: near, dayKey: today() }).goldResume ?? timed;
      const after = outcomes(near, task, miss(n), 1);
      if (projectCoach({ plan, state: after, dayKey: today() }).win) break;
      near = after;
    }
    const wall = projectCoach({ plan, state: near, dayKey: today() }).goldResume ?? timed;
    await act(async () => { api.set(near); });
    await act(async () => { h.lab.onStarted(); });
    expect(h.lab.coachingTask.passageId).toBe('a');
    await act(async () => { api.set(exitedState(near, wall)); });
    await act(async () => { h.lab.onOutcome(miss(99)); });
    expect(choices(strip).silver).toBeUndefined();
    await key();
    expect(h.lab.coachingTask.reason).toBe('win');
    expect(choices(strip).silver).toBeUndefined();
    await take(win(false));
    expect(choices(strip).silver).toBeUndefined();
  });

  it('the win lights the keys, whatever the learner\'s own hint setting', async () => {
    const task = plan.tasks.find((t) => t.passageId === 'a' && t.skill === 'right');
    liveCoach({ initial: exitedState(undefined, task) });
    expect(h.lab.coachingTask.reason).toBe('win');
    expect(h.lab.assist).toMatchObject({ keyboardHints: 'always' });
  });

  it('a key does not cut the "You did it" card short after a failed win', async () => {
    const { onPassageChange, onBack } = office();
    await missUntilWin();
    await take(win(false));
    await key();
    expect(onPassageChange).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
    expect(h.lab.card.copy.headline).toBe('You did it');
    await act(async () => { h.lab.onCardDone(); });
    expect(onPassageChange).toHaveBeenCalledExactlyOnceWith('b');
  });

  it('a reload that brings a win mid-take leaves the take playing and logs no exit', async () => {
    const task = plan.tasks.find((t) => t.passageId === 'a' && t.skill === 'right');
    const api = liveCoach({});
    await take(miss(1));
    await key();
    const playing = h.lab.coachingTask;
    await act(async () => { h.lab.onStarted(); });
    const lab = h.lab.coachingTask.key;
    await act(async () => { api.set(exitedState(undefined, task)); });
    expect(h.lab.coachingTask.key).toBe(lab);
    expect(h.lab.coachingTask.key).toBe(playing.key);
    expect(logged('piano.learn.coach.exit')).toEqual([]);
    // The take finishes, passed: the win follows it, never the exited step's next rep.
    await act(async () => { h.lab.onOutcome(clean); });
    if (h.lab.card) await act(async () => { h.lab.onCardDone(); });
    expect(h.lab.coachingTask.reason).toBe('win');
  });

  it('a reload between takes that brings a win logs no exit against the last take', async () => {
    const task = plan.tasks.find((t) => t.passageId === 'a' && t.skill === 'right');
    const api = liveCoach({});
    await take(miss(1));
    await act(async () => { api.set(exitedState(undefined, task)); });
    expect(logged('piano.learn.coach.exit')).toEqual([]);
  });
});

describe('a dead end where the piano cannot play the bars', () => {
  beforeEach(() => { h.lab = null; localStorage.clear(); });
  const stuckCoach = (skill) => {
    const step = plan.tasks.find((t) => t.passageId === 'a' && t.skill === skill);
    const dayKey = today();
    const base = projectCoach({ plan, dayKey });
    const state = { ...base.state, listened: { a: { dayKey, key: step.key, misses: 0 } } };
    return { step, coach: { profileId: 'learner', loaded: true, projection: base, state, dayKey, saveStatus: 'saved', selectTask: vi.fn(), record: vi.fn() } };
  };
  const mount = (coach, canListen) => render(<KeyboardOnlyContext.Provider value={{ input: 'keyboard-only', canListen, menuOpen: false, publishStrip: () => {} }}>
    <LearnCoach score={{ id: 'score', musicXml: '<score />' }} plan={plan} segment={plan.segments[0]} onBack={vi.fn()} coach={coach} /></KeyboardOnlyContext.Provider>);

  it('lights the keys on the retry of the stuck step, on the office screen only', () => {
    const { step, coach } = stuckCoach('right');
    const first = mount(coach, false);
    expect(h.lab.coachingTask.key).toBe(step.key);
    expect(h.lab.assist).toMatchObject({ keyboardHints: 'always' });
    first.unmount();
    mount(coach, true);
    expect(h.lab.assist?.keyboardHints ?? null).toBeNull();
  });

  it('never lights a Silver check: the medallion is judged as for anyone', () => {
    const { step, coach } = stuckCoach('silver');
    mount({ ...coach, projection: { ...coach.projection, recommended: step } }, false);
    expect(h.lab.coachingTask.key).toBe(step.key);
    expect(h.lab.assist?.keyboardHints ?? null).toBeNull();
  });
});

describe('leftovers of the exit', () => {
  beforeEach(() => { h.lab = null; h.log.info.mockClear(); h.log.warn.mockClear(); localStorage.clear(); });

  it('a win brought mid-take stays next when the run passed a take the coach did not', async () => {
    const task = plan.tasks.find((t) => t.passageId === 'a' && t.skill === 'right');
    const api = liveCoach({});
    await act(async () => { h.lab.onStarted(); });
    await act(async () => { api.set(exitedState(undefined, task)); });
    await act(async () => { h.lab.onOutcome({ ...miss(50), verdict: { passed: true } }); });
    expect(h.log.warn.mock.calls.some(([name]) => name === 'piano.learn.coach.verdict-disagrees')).toBe(true);
    expect(h.lab.coachingTask.reason).toBe('win');
  });

  it("the failed win's card does not promise that a key will do something", async () => {
    office();
    await missUntilWin();
    await take(win(false));
    expect(h.lab.resultOnwardNote).toBe('One moment\u2026');
  });
});
