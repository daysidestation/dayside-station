import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ExerciseRun from './ExerciseRun.jsx';
import fourBars from './__fixtures__/fourBars.musicxml?raw';
import { clearSentNotes } from '../../midiEchoLedger.js';
import { comboNotesForKeyboard } from '../../../game-platform/launcher/comboForKeyboard.js';

/**
 * PART A OF THE LEARN TIMING SPEC (2026-11-20), on the real engine path: a cued
 * Learn passage (`surface="learn-lab"`, score material) arms on a key, starts
 * its count-in only once that key is up (or a second later) and a gap after,
 * counts UP with the clicks, and names a steady take shifted by a whole beat.
 * The harness below is ExerciseRun.score.test.jsx's: the engraver is doubled,
 * the expectation and the grading are real.
 *
 * Bars 2–3 of the fixture are E4 F4 G4 A4 in half notes at 80 bpm: the ask's
 * pulse is a half note, so the count-in is four clicks 1500 ms apart (lead-in
 * 6000 ms), each note is judged ±400 ms, and "one beat" is one click (1500 ms).
 *
 * The `score` material kind, end to end through the run surface: a gate hands
 * `ExerciseRun` a passage of real sheet music instead of a bank instance, and
 * everything downstream — the attempt, the cursor, the verdict — comes from the
 * ENGRAVING rather than from an authored event list.
 *
 * Two boundaries are doubled and each for a stated reason:
 *
 *  - `MusicXmlRenderer`, because OpenSheetMusicDisplay cannot engrave under
 *    happy-dom (no SVG text metrics; it lands on its own "Could not read this
 *    score." placeholder and never publishes a layout — verified against the
 *    known-good `maryHadALittleLamb` fixture as well as this suite's). This is
 *    the same double `modes/SheetMusic/ScorePlayer.test.jsx` uses. The
 *    real-engraving assertion belongs to the Chromium scenario.
 *  - `DaysideAPIText`, because the score is a file on the media tree.
 *
 * NOTHING about the grading is doubled: the expectation is compiled by the real
 * `compileScoreExpectation` and graded by the real attempt engine.
 */
const h = vi.hoisted(() => ({
  activeNotes: new Map(),
  record: vi.fn(),
  createAttempt: vi.fn(),
  prepareExercise: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), sampled: vi.fn() },
  /** The demonstration's note-on sender; null = no piano to send to (no notes leave, none echo). */
  sendNoteAt: null,
  /** The epoch due time of each note-on the demonstration sent (`sender()`). */
  dueAt: [],
  text: vi.fn(),
  steps: null,
  /** Reproduce the placeholder state: OSMD threw, no layout is ever published. */
  engraveFails: false,
  /** The engraver's bar map for the shown bars; null = the renderer reported none. */
  measureMap: null,
  /** Quarters added to every shown onset: a passage that opens on a rest. */
  onsetShift: 0,
  /** The metronome hook's latest arguments: where the click grid is anchored. */
  click: null,
  /** Raw MIDI listeners (the pedals arrive here as control-change bytes). */
  raw: new Set(),
  subscribeRaw: (fn) => { h.raw.add(fn); return () => h.raw.delete(fn); },
}));

const notehead = (midi) => {
  const el = document.createElement('span');
  el.className = 'mock-notehead';
  el.dataset.midi = String(midi);
  document.body.appendChild(el);
  return el;
};

/** bar 1: C4 D4 · bar 2: E4 F4 · bar 3: G4 A4 · bar 4: B4 C5 */
const fourBarSteps = () => [60, 62, 64, 65, 67, 69, 71, 72].map((midi, index) => ({
  onsetQuarter: index * 2,
  measure: Math.floor(index / 2),
  number: Math.floor(index / 2) + 1,
  notes: [{ midi, staff: 0, durationQuarters: 2, el: notehead(midi) }],
}));

vi.mock('../../../../../../../frontend/src/lib/logging/Logger.js', () => ({ default: () => ({ child: () => h.log }) }));
vi.mock('../../PianoMidiContext.jsx', () => ({
  usePianoMidi: () => ({ connected: true, subscribeRaw: h.subscribeRaw, sendNoteAt: h.sendNoteAt }),
  usePianoMidiNotes: () => ({ activeNotes: h.activeNotes }),
}));
vi.mock('../../PianoUserContext.jsx', () => ({ usePianoUser: () => ({ currentUser: 'learner4' }) }));
vi.mock('../../../components/PianoKeyboard.jsx', () => ({
  PianoKeyboard: ({ startNote, endNote, targetNotes }) => <div data-testid="keyboard"
    data-range={`${startNote}-${endNote}`}
    data-target={[...(targetNotes ?? new Map()).keys()].join(',')} />,
}));
// NO `pianoLearningApi` DOUBLE: this surface no longer reaches the bank for
// anything. `DaysideAPIText` is still doubled, and that one has teeth — the
// media tree is where a score WOULD be fetched from, and `h.text` never being
// called is the assertion that this run fetches nothing (`AskSession` did).
vi.mock('../SheetMusic/useMetronomeClick.js', () => ({ useMetronomeClick: (args) => { h.click = args; } }));
vi.mock('../../../../../../../frontend/src/lib/api.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  DaysideAPIText: h.text,
}));
vi.mock("../../../../../../../__capabilities/music-notation/browser/renderers/MusicXmlRenderer.jsx", async () => {
  const { useEffect } = await import('react');
  return {
    MusicXmlRenderer: ({ musicXml, onLayout, onReady, onFailed, children }) => {
      useEffect(() => {
        if (h.engraveFails) { onFailed?.({ error: 'Could not read this score.' }); return; }
        const shownNumbers = [...new DOMParser().parseFromString(musicXml, 'application/xml')
          .querySelectorAll('part:first-of-type > measure')]
          .map((measure) => Number(measure.getAttribute('number')))
          .filter(Number.isFinite);
        const shown = h.steps.filter((step) => shownNumbers.includes(step.number));
        const firstOnset = shown[0]?.onsetQuarter ?? 0;
        const firstMeasure = shown[0]?.measure ?? 0;
        const localSteps = shown.map((step) => ({
          ...step,
          onsetQuarter: step.onsetQuarter - firstOnset + h.onsetShift,
          measure: step.measure - firstMeasure,
        }));
        onLayout?.({
          width: 800, height: 300, flow: 'wrapped', scale: 1, transpose: 0,
          tempoEntries: [], measures: shownNumbers.map((_, index) => index), events: [], notes: [], steps: localSteps,
          ...(h.measureMap ? { measureMap: h.measureMap } : {}),
        });
        onReady?.();
        // `onFailed` is held in a ref by the real renderer, not a dep — mirrored.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [musicXml, onLayout, onReady]);
      return <div data-testid="engraver" className="musicxml-renderer"><div className="musicxml-renderer__svg" />{children}</div>;
    },
  };
});
vi.mock('../../../performance/attemptEvidence.js', async (importOriginal) => ({
  ...(await importOriginal()),
  pianoAttemptClient: { record: h.record },
}));
// Both spies pass THROUGH to the real engine — what is pinned is which of the
// two the score path calls, not what either of them does.
vi.mock('../../../performance/assessmentSession.js', async (importOriginal) => {
  const actual = await importOriginal();
  h.createAttempt.mockImplementation(actual.createAssessmentAttempt);
  return { ...actual, createAssessmentAttempt: (...args) => h.createAttempt(...args) };
});
vi.mock('./assessment.js', async (importOriginal) => {
  const actual = await importOriginal();
  h.prepareExercise.mockImplementation(actual.prepareExerciseAssessment);
  return { ...actual, prepareExerciseAssessment: (...args) => h.prepareExercise(...args) };
});

const SOURCE = 'files:docs/sheet-music/four-bars.musicxml';
const PASSAGE = [64, 65, 67, 69];
const settledScore = () => Object.freeze({ id: SOURCE, musicXml: fourBars, measures: [2, 3] });
const freeRequirement = { mode: 'free', rubric: { id: 'learn-passage-v1', version: '1', criteria: { completeness: 1, cleanliness: 1 } } };
const props = (over = {}) => ({
  intent: 'practice', instance: null, score: settledScore(), requirement: null,
  practiceMode: 'free', practiceRequirement: freeRequirement, tier: 2,
  surface: 'learn-lab', failurePresentation: 'local', onFailed: vi.fn(), onPassed: vi.fn(),
  revealAfterMs: 6000, ...over,
});

let view;
let current;
const rerender = () => view.rerender(<ExerciseRun {...current} />);
const advance = (ms) => act(() => { vi.advanceTimersByTime(ms); });
const hold = (midis) => act(() => {
  const before = h.activeNotes;
  h.activeNotes = new Map(midis.map((midi) => [midi, before.get(midi) ?? { velocity: 1, timestamp: Date.now() }]));
  rerender();
});
const strike = (midi) => { hold([midi]); advance(80); hold([]); };
const events = (name) => h.log.info.mock.calls.filter(([event]) => event === name).map(([, data]) => data);
const lit = () => (document.querySelector('[data-testid="keyboard"]')?.dataset.target ?? '').split(',').filter(Boolean).map(Number);

async function mount(over = {}) {
  current = props(over);
  // Fake from the start: the reveal timer is armed as the run mounts, so it must be on the fake clock.
  vi.useFakeTimers({ now: Date.now(), shouldAdvanceTime: true });
  view = render(<ExerciseRun {...current} />);
  await screen.findByTestId('keyboard');
  vi.setSystemTime(Date.now());
}

beforeEach(() => {
  document.body.innerHTML = '';
  h.raw.clear();
  h.activeNotes = new Map();
  h.sendNoteAt = null;
  clearSentNotes();
  h.steps = fourBarSteps();
  h.engraveFails = false;
  h.measureMap = null;
  h.onsetShift = 0;
  h.text.mockReset();
  h.text.mockResolvedValue(fourBars);
  h.record.mockReset();
  h.record.mockResolvedValue({ ok: true, status: 201, data: { attempt_id: 'stored' }, durationMs: 4 });
  for (const logger of Object.values(h.log)) logger.mockClear();
});
afterEach(() => { view?.unmount(); view = null; vi.useRealTimers(); });

describe('the hesitation reveal', () => {
  it('does not reveal while the take waits for its first key, even after 20 s', async () => {
    await mount({ keyboardHintPolicy: 'never' });
    advance(20000);
    expect(events('piano.learn.reveal')).toEqual([]);
    expect(lit()).toEqual([]);
  });

  it('a wrong first key, then 6 s: the first note is revealed and the take is assisted', async () => {
    await mount({ keyboardHintPolicy: 'never' });
    strike(50);
    advance(5700);
    expect(events('piano.learn.reveal')).toEqual([]);
    expect(lit()).toEqual([]);
    advance(400);
    expect(events('piano.learn.reveal')).toEqual([expect.objectContaining({ waitMs: 6000 })]);
    expect(lit()).toEqual([64]);
    expect(document.querySelector('.piano-exercise-run')).toHaveAttribute('data-hunting', 'recue');
    strike(64);
    PASSAGE.slice(1).forEach((midi) => strike(midi));
    advance(1000);
    // An assisted take is never a pass: it goes to the host as not passed, and is recorded assisted.
    expect(current.onPassed).not.toHaveBeenCalled();
    const sent = [...current.onFailed.mock.calls, ...h.record.mock.calls].map((call) => JSON.stringify(call)).join('|');
    expect(sent).toContain('"assisted":true');
  });

  it('a hit resets the timer', async () => {
    await mount();
    strike(64);
    advance(5000);
    strike(65);
    advance(5000);
    expect(events('piano.learn.reveal')).toEqual([]);
    advance(1100);
    expect(events('piano.learn.reveal')).toHaveLength(1);
    expect(lit()).toEqual([67]);
  });

  it('a wrong key is not progress and does not reset the timer', async () => {
    await mount();
    strike(64);
    advance(4000);
    strike(50);
    advance(2100);
    expect(events('piano.learn.reveal')).toHaveLength(1);
  });

  it('arms on the check (policy never) where the hunt does not, and lights the note', async () => {
    await mount({ keyboardHintPolicy: 'never' });
    strike(64);
    for (const wrong of [50, 51, 52, 53]) strike(wrong);
    expect(document.querySelector('.piano-exercise-run')).not.toHaveAttribute('data-hunting');
    advance(6100);
    expect(events('piano.learn.reveal')).toHaveLength(1);
    expect(lit()).toEqual([65]);
  });

  it('does nothing without revealAfterMs', async () => {
    await mount({ revealAfterMs: null });
    advance(30000);
    expect(events('piano.learn.reveal')).toEqual([]);
  });

  // The passage is bars 2-3; bar 1 (C4 D4) is its run-up (`prelude`), played or not, never graded.
  it('a slow run-up never starts the timer, and is not closed by a reveal', async () => {
    await mount({ keyboardHintPolicy: 'never' });
    strike(60);
    advance(9000);
    expect(events('piano.learn.reveal')).toEqual([]);
    strike(62);
    // The run-up is played through: the first graded note is current, and the wait starts now.
    advance(5800);
    expect(events('piano.learn.reveal')).toEqual([]);
    PASSAGE.forEach((midi) => strike(midi));
    advance(1000);
    const sent = [...current.onPassed.mock.calls, ...current.onFailed.mock.calls, ...h.record.mock.calls].map((call) => JSON.stringify(call)).join('|');
    expect(sent).not.toContain('"assisted":true');
    expect(current.onPassed).toHaveBeenCalled();
  });

  it('a pause after the run-up reveals the target\'s first note', async () => {
    await mount({ keyboardHintPolicy: 'never' });
    strike(60);
    strike(62);
    advance(6100);
    expect(events('piano.learn.reveal')).toEqual([expect.objectContaining({ waitMs: 6000 })]);
    expect(lit()).toEqual([64]);
  });

  it('a first press on an outer key (a special key) does not arm the reveal', async () => {
    await mount({ keyboardHintPolicy: 'never' });
    const [low, high] = comboNotesForKeyboard(undefined);
    strike(low);
    strike(high);
    advance(20000);
    expect(events('piano.learn.reveal')).toEqual([]);
    strike(50);
    advance(6100);
    expect(events('piano.learn.reveal')).toHaveLength(1);
  });
});

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(50); });

// The unstarted ending (a check that never armed) counts from the last press that moved the run-up on, never only from the
// first stray press: a run-up played slower than `incompleteAfterMs` in all is still a child playing.
describe('the unstarted timeout and a slow run-up', () => {
  it('each run-up press that moves it on restarts the wait', async () => {
    await mount({ keyboardHintPolicy: 'never', revealAfterMs: null, incompleteAfterMs: 10000 });
    strike(60);
    advance(8000);
    strike(62);
    advance(8000);
    await settle();
    expect(events('piano.exercise-complete')).toEqual([]);
    PASSAGE.forEach((midi) => strike(midi));
    advance(1000);
    await settle();
    expect(current.onPassed).toHaveBeenCalled();
  });

  it('a press that is no progress does not restart it', async () => {
    await mount({ keyboardHintPolicy: 'never', revealAfterMs: null, incompleteAfterMs: 10000 });
    strike(60);
    advance(8000);
    strike(50);
    advance(2500);
    await settle();
    expect(events('piano.exercise-complete')).toHaveLength(1);
  });

  it('after the last progress, the full wait still ends it', async () => {
    await mount({ keyboardHintPolicy: 'never', revealAfterMs: null, incompleteAfterMs: 10000 });
    strike(60);
    advance(8000);
    strike(62);
    advance(10500);
    await settle();
    expect(events('piano.exercise-complete')).toHaveLength(1);
  });
});

// A child who stops partway through the run-up (bar 1, C4 D4) is shown its next note after the same wait. The run-up is
// ungraded: the hint does not make the take assisted, and does not close the run-up.
describe('the run-up hint', () => {
  it('a pause mid run-up lights its next note, never a reveal; the take stays unassisted and passes', async () => {
    await mount({ keyboardHintPolicy: 'never' });
    strike(60);
    advance(5700);
    expect(lit()).toEqual([]);
    advance(400);
    expect(lit()).toEqual([62]);
    expect(document.querySelector('.piano-exercise-run')).toHaveAttribute('data-run-up-hint', '62');
    expect(events('piano.learn.reveal')).toEqual([]);
    strike(62);
    expect(lit()).toEqual([]);
    PASSAGE.forEach((midi) => strike(midi));
    advance(1000);
    await settle();
    const sent = [...current.onPassed.mock.calls, ...current.onFailed.mock.calls, ...h.record.mock.calls].map((call) => JSON.stringify(call)).join('|');
    expect(sent).not.toContain('"assisted":true');
    expect(current.onPassed).toHaveBeenCalled();
  });

  it('a wrong key mid run-up is no progress and does not restart the wait', async () => {
    await mount({ keyboardHintPolicy: 'never' });
    strike(60);
    advance(4000);
    strike(50);
    advance(2100);
    expect(lit()).toEqual([62]);
  });

  it('is off when the reveal is off for this step', async () => {
    await mount({ keyboardHintPolicy: 'never', revealAfterMs: null });
    strike(60);
    advance(20000);
    expect(lit()).toEqual([]);
  });

  it('an outer (special) key is no progress', async () => {
    await mount({ keyboardHintPolicy: 'never' });
    const [low, high] = comboNotesForKeyboard(undefined);
    strike(low);
    strike(high);
    advance(20000);
    expect(lit()).toEqual([]);
  });
});
