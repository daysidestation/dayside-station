// The same-spot drill on the screen with no touch and a piano that cannot sound notes: heard-first becomes lit keys.
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import KeyboardOnlyContext from './office/KeyboardOnlyContext.js';
import LearnCoach from './LearnCoach.jsx';
import { createCoachPlan } from '../../../../../../../shared/music/learnCoach.mjs';
import { OLD_SILVER_POLICY } from '../../../../../../../shared/music/__fixtures__/oldSilverPolicy.mjs';

const h = vi.hoisted(() => ({ lab: null, log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), sampled: vi.fn() } }));
vi.mock('../../../../../../../frontend/src/lib/logging/Logger.js', () => ({ default: () => ({ child: () => h.log }) }));
vi.mock('../../PianoUserContext.jsx', () => ({ usePianoUser: () => ({ currentUser: 'guest' }) }));
vi.mock('../../PianoMidiContext.jsx', () => ({ usePianoMidi: () => ({ connected: true }) }));
vi.mock('../../PianoConfig.jsx', () => ({ usePianoKioskConfigOptional: () => ({ config: { timezone: 'America/Los_Angeles' } }) }));
vi.mock('./LearnLab.jsx', () => ({ default: (props) => { h.lab = props; return <div>Drill surface{props.resultActions}{props.extraControls}</div>; } }));

const plan = createCoachPlan({ scoreId: 'score', fingerprint: 'fp', certification: { testOutFirst: false, ...OLD_SILVER_POLICY }, tempoMap: [{ onsetQuarter: 0, bpm: 90 }],
  segments: [{ id: 'a', barLabel: 'Bars 1-4', inMeasure: 0, outMeasure: 3, playableParts: ['rh', 'lh'] }] });
let n = 0;
const spotMiss = () => ({ assessmentId: `m${n += 1}`, status: 'completed', score: 0.5, verdict: { passed: false },
  diagnostics: { expected_notes: 8, matched_notes: 6, missed_notes: 1, wrong_notes: 1 }, criteria: { completeness: 0.8, cleanliness: 0.5, placement: 0.9 },
  parts: { rh: { diagnostics: { expected_notes: 8, missed_notes: 1, wrong_notes: 1 } } },
  notes: [{ eventId: 'e7', measure: 2, part: 'rh', expected: [64], wrong: [65], waitMs: 400, revealed: false }] });
const take = (result) => act(async () => { h.lab.onStarted(); h.lab.onOutcome(result); });

const mount = (canListen) => render(<KeyboardOnlyContext.Provider value={{ input: 'keyboard-only', canListen, menuOpen: false, publishStrip: () => {} }}>
  <LearnCoach score={{ id: 'score', musicXml: '<score />' }} plan={plan} segment={plan.segments[0]} onBack={vi.fn()} />
</KeyboardOnlyContext.Provider>);

describe('a same-spot drill heard first', () => {
  beforeEach(() => { h.lab = null; localStorage.clear(); });

  it('keys only, no listening piano: the keys are lit instead, and the spot note is pre-lit', async () => {
    mount(false);
    await take(spotMiss());
    if (h.lab.onResultContinue) await act(async () => { h.lab.onResultContinue(); });
    await take(spotMiss());
    if (h.lab.onResultContinue) await act(async () => { h.lab.onResultContinue(); });
    expect(h.lab.coachingTask).toMatchObject({ reason: 'same-spot', range: { start: 2, end: 2 }, parts: ['rh'], litNotes: [{ measure: 2, part: 'rh', midis: [64] }], listenFirst: true });
    expect(h.lab.assist.keyboardHints).toBe('always');
    expect(h.lab.autoListen).toBe(true);
  });

  it('a screen whose piano can play: heard first, no lit-instead override', async () => {
    mount(true);
    await take(spotMiss());
    if (h.lab.onResultContinue) await act(async () => { h.lab.onResultContinue(); });
    await take(spotMiss());
    if (h.lab.onResultContinue) await act(async () => { h.lab.onResultContinue(); });
    expect(h.lab.coachingTask.reason).toBe('same-spot');
    expect(h.lab.autoListen).toBe(true);
    expect(h.lab.assist?.keyboardHints).not.toBe('always');
  });

  // A both-hands miss with one hand clearly heavier and no note log: the coach drills that hand, and plays it first.
  const handMiss = () => ({ assessmentId: `m${n += 1}`, status: 'completed', score: 0.5, verdict: { passed: false },
    diagnostics: { expected_notes: 16, matched_notes: 10, missed_notes: 6, wrong_notes: 0 }, criteria: { completeness: 1, cleanliness: 0.5, placement: 0.9 },
    parts: { rh: { diagnostics: { expected_notes: 8, missed_notes: 5, wrong_notes: 0 } }, lh: { diagnostics: { expected_notes: 8, missed_notes: 1, wrong_notes: 0 } } },
    spans: {}, notes: [] });

  it('keys only, no listening piano: a first-take drill lights the keys instead of doing nothing', async () => {
    mount(false);
    await take(handMiss());
    if (h.lab.onResultContinue) await act(async () => { h.lab.onResultContinue(); });
    await take(handMiss());
    if (h.lab.onResultContinue) await act(async () => { h.lab.onResultContinue(); });
    expect(h.lab.coachingTask).toMatchObject({ depth: 1, parts: ['rh'] });
    expect(h.lab.autoListen).toBe(true);
    expect(h.lab.assist.keyboardHints).toBe('always');
  });
});

describe('an assisted take on the screen', () => {
  beforeEach(() => { h.lab = null; localStorage.clear(); });
  // Played clean, but a note was shown after a pause: the engine's verdict passed, the take earns nothing.
  const assistedClean = () => ({ assessmentId: `a${n += 1}`, status: 'completed', score: 1, verdict: { passed: true }, assisted: true,
    diagnostics: { expected_notes: 8, matched_notes: 8, missed_notes: 0, wrong_notes: 0 }, criteria: { completeness: 1, cleanliness: 1, placement: 1 },
    parts: { rh: { diagnostics: { expected_notes: 8, missed_notes: 0, wrong_notes: 0 } } }, spans: {},
    notes: [{ eventId: 'e3', measure: 1, part: 'rh', expected: [62], wrong: [], waitMs: 6100, revealed: true }] });

  it('says it had help, never praise, and keeps its card up', async () => {
    mount(true);
    await take(assistedClean());
    expect(h.lab.resultLabel).toBe('That one had help');
    expect(h.log.warn).not.toHaveBeenCalledWith('piano.learn.coach.verdict-disagrees', expect.anything());
    expect(h.log.info).toHaveBeenCalledWith('piano.learn.coach.take', expect.objectContaining({ reason: 'assisted', passed: false }));
  });
});
