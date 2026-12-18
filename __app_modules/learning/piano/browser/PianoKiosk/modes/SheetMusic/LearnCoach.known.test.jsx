// "Play one I know" and one hand, from the menu: on the tablet's buttons, and on the screen with no touch through its key menu.
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import KeyboardOnlyContext from './office/KeyboardOnlyContext.js';
import { menuChoices } from './office/officeMenu.js';
import LearnCoach from './LearnCoach.jsx';
import { applyCoachEvent, createCoachPlan, projectCoach } from '../../../../../../../shared/music/learnCoach.mjs';
import { OLD_SILVER_POLICY } from '../../../../../../../shared/music/__fixtures__/oldSilverPolicy.mjs';

const h = vi.hoisted(() => ({ lab: null, log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), sampled: vi.fn() } }));
vi.mock('../../../../../../../frontend/src/lib/logging/Logger.js', () => ({ default: () => ({ child: () => h.log }) }));
vi.mock('../../PianoUserContext.jsx', () => ({ usePianoUser: () => ({ currentUser: 'guest' }) }));
vi.mock('../../PianoMidiContext.jsx', () => ({ usePianoMidi: () => ({ connected: true }) }));
vi.mock('../../PianoConfig.jsx', () => ({ usePianoKioskConfigOptional: () => ({ config: { timezone: 'America/Los_Angeles' } }) }));
vi.mock('./LearnLab.jsx', () => ({ default: (props) => { h.lab = props; return <div>Drill surface{props.resultActions}{props.extraControls}</div>; } }));

const plan = createCoachPlan({ scoreId: 'score', fingerprint: 'fp', certification: { testOutFirst: false, ...OLD_SILVER_POLICY }, tempoMap: [{ onsetQuarter: 0, bpm: 90 }],
  segments: [{ id: 'a', barLabel: 'Bars 1-4', inMeasure: 0, outMeasure: 3, playableParts: ['rh', 'lh'] }, { id: 'b', barLabel: 'Bars 5-8', inMeasure: 4, outMeasure: 7, playableParts: ['rh', 'lh'] }] });
const clean = { assessmentId: 'x', status: 'completed', score: 1, verdict: { passed: true }, criteria: { completeness: 1, cleanliness: 1, placement: 1 },
  diagnostics: { expected_notes: 16, matched_notes: 16, missed_notes: 0, wrong_notes: 0 }, spans: {}, notes: [] };
const checkOf = (id) => plan.tasks.find((t) => t.passageId === id && t.assist === 'none' && t.unitKind);
const DAY = '2026-12-17';
const earnedState = () => {
  let state;
  for (let i = 0; i < 2; i += 1) state = applyCoachEvent(state, { id: `s${i}`, type: 'outcome', task: checkOf('a'), result: clean }, { plan, now: `${DAY}T09:00:00Z`, dayKey: DAY });
  return state;
};
const together = plan.tasks.find((t) => t.passageId === 'b' && t.skill === 'together');
const coachOf = (state, onBoth = false) => {
  const projection = projectCoach({ plan, state, dayKey: DAY });
  return { profileId: 'learner', loaded: true, state: projection.state, dayKey: DAY, saveStatus: 'saved', selectTask: vi.fn(), record: vi.fn(),
    projection: onBoth ? { ...projection, recommended: together } : projection };
};

let strip;
const publishStrip = (source, entry) => { if (source === 'coach') strip = entry; };
const mountKeys = (coach) => render(<KeyboardOnlyContext.Provider value={{ input: 'keyboard-only', canListen: false, menuOpen: false, publishStrip }}>
  <LearnCoach score={{ id: 'score', musicXml: '<score />' }} plan={plan} segment={plan.segments[1]} onBack={vi.fn()} coach={coach} />
</KeyboardOnlyContext.Provider>);
const mountTablet = (coach) => render(<LearnCoach score={{ id: 'score', musicXml: '<score />' }} plan={plan} segment={plan.segments[1]} onBack={vi.fn()} coach={coach} />);
const actions = () => strip?.actionsRef.current ?? {};

describe('known material and one hand in the menu', () => {
  beforeEach(() => { h.lab = null; strip = null; localStorage.clear(); });

  it('with nothing earned, Play one I know is absent; both hands are offered on the both-hands step', () => {
    mountKeys(coachOf(undefined, true));
    expect(actions().known).toBeNull();
    expect(typeof actions().rh?.onSelect).toBe('function');
    expect(typeof actions().lh?.onSelect).toBe('function');
  });

  it('on a one-hand step only the other hand is offered', () => {
    mountKeys(coachOf(undefined));
    expect(h.lab.coachingTask.parts).toEqual(['rh']);
    expect(actions().rh).toBeNull();
    expect(typeof actions().lh?.onSelect).toBe('function');
  });

  it('keys-only: both entries are in the key menu and selectable by their keys', () => {
    mountKeys(coachOf(earnedState(), true));
    expect(typeof actions().known?.onSelect).toBe('function');
    const choices = menuChoices({ inDrill: true, actions: actions() });
    for (const id of ['known', 'rh', 'lh']) expect(choices.find((choice) => choice.id === id)).toMatchObject({ enabled: true });
    act(() => actions().rh.onSelect());
    expect(h.lab.coachingTask).toMatchObject({ reason: 'hands-warm-up', parts: ['rh'], range: together.range });
    act(() => actions().known.onSelect());
    expect(h.lab.coachingTask).toMatchObject({ reason: 'known', passageId: 'a', range: checkOf('a').range });
  });

  it('a known take returns to the step after, and writes nothing', async () => {
    const coach = coachOf(earnedState(), true);
    mountKeys(coach);
    act(() => actions().known.onSelect());
    await act(async () => { h.lab.onStarted(); h.lab.onOutcome({ ...clean, assessmentId: 'k1' }); });
    expect(h.lab.coachingTask.key).toBe(together.key);
  });

  it('tablet: the entries are in the Learn controls when a unit is earned or both hands are in play, and absent otherwise', () => {
    // The band is for a learner in a rut: a missed take of this unit today. A fresh step has none (the score keeps its share).
    const stuck = (state) => applyCoachEvent(state, { id: 'rut', type: 'outcome', task: together, result: { ...clean, assessmentId: 'rut', score: 0.3, verdict: { passed: false },
      criteria: { completeness: 0.5, cleanliness: 0.5, placement: 0.5 }, diagnostics: { expected_notes: 16, matched_notes: 8, missed_notes: 4, wrong_notes: 4 } } }, { plan, now: `${DAY}T09:30:00Z`, dayKey: DAY });
    mountTablet(coachOf(earnedState(), true));
    expect(h.lab.rutControls).toBeNull();
    mountTablet(coachOf(stuck(earnedState()), true));
    const row = () => [...render(<div>{h.lab.rutControls}</div>).container.querySelectorAll('button')];
    let labels = row().map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(['Play one I know', 'Right hand only', 'Left hand only']);
    expect(row().map((b) => b.textContent.trim())).toEqual(['One I know', 'Right hand', 'Left hand']);
    // The controls row holds nothing of them.
    expect(render(<div>{h.lab.extraControls}</div>).container.querySelectorAll('button[aria-label="Play one I know"]')).toHaveLength(0);
    mountTablet(coachOf(stuck(undefined)));
    labels = row().map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(['Left hand only']);
  });

  it('tablet: the buttons are on a same-spot result card and start the take', async () => {
    let n = 0;
    const spotMiss = () => ({ assessmentId: `m${n += 1}`, status: 'completed', score: 0.5, verdict: { passed: false },
      diagnostics: { expected_notes: 8, matched_notes: 6, missed_notes: 1, wrong_notes: 1 }, criteria: { completeness: 0.8, cleanliness: 0.5, placement: 0.9 },
      parts: { rh: { diagnostics: { expected_notes: 8, missed_notes: 1, wrong_notes: 1 } } },
      notes: [{ eventId: 'e7', measure: 2, part: 'rh', expected: [64], wrong: [65], waitMs: 400, revealed: false }] });
    const take = () => act(async () => { h.lab.onStarted(); h.lab.onOutcome(spotMiss()); });
    const cont = async () => { if (h.lab.onResultContinue) await act(async () => { h.lab.onResultContinue(); }); };
    render(<LearnCoach score={{ id: 'score', musicXml: '<score />' }} plan={plan} segment={plan.segments[0]} onBack={vi.fn()} />);
    await take(); await cont(); await take(); await cont();
    expect(h.lab.coachingTask.reason).toBe('same-spot');
    await take();
    const card = render(<div>{h.lab.resultActions}</div>).container;
    const button = card.querySelector('button[aria-label="Left hand only"]');
    expect(button).not.toBeNull();
    expect(button.className).toContain('piano-learn-lab__action');
    await act(async () => { button.click(); });
    expect(h.lab.coachingTask).toMatchObject({ reason: 'hands-warm-up', parts: ['lh'] });
  });
});

describe('the win on a known unit, offered on the unit that exited', () => {
  it('the exited unit shows the win the coach put on the earned unit, not its own next step', () => {
    let state = earnedState();
    const blown = { ...clean, assessmentId: 'bl', score: 0.1, verdict: { passed: false }, criteria: { completeness: 1, cleanliness: 0.1, placement: 1 } };
    const stepB = plan.tasks.find((t) => t.passageId === 'b' && t.parts.length === 2 && t.mode === 'free' && !t.assist);
    for (let i = 0; i < 2; i += 1) state = applyCoachEvent(state, { id: `b${i}`, type: 'outcome', task: stepB, result: { ...blown, assessmentId: `bl${i}` } }, { plan, now: `${DAY}T09:0${i + 1}:00Z`, dayKey: DAY });
    const coach = coachOf(state);
    expect(coach.projection.recommended).toMatchObject({ reason: 'win', passageId: 'a' });
    mountTablet(coach);
    expect(h.lab.coachingTask).toMatchObject({ reason: 'win', passageId: 'a' });
  });
});
