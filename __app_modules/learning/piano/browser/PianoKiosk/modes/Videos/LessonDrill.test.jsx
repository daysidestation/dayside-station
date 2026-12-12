import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const h = vi.hoisted(() => ({ askProps: [] }));
vi.mock('../../../ask/AskSession.jsx', () => ({
  default: function AskSessionDouble(props) {
    h.askProps.push(props);
    return (
      <div data-testid="ask">
        <span data-testid="ask-instance">{props.materialSpec?.instanceId}</span>
        <button type="button" onClick={() => props.onPassed?.({ score: 0.9 })}>pass</button>
        <button type="button" onClick={() => props.onFailed?.({ score: 0.2 })}>fail</button>
      </div>
    );
  },
}));
const listeners = new Set();
vi.mock('../../PianoMidiContext.jsx', () => ({
  usePianoMidi: () => ({ subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } }),
}));
const log = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), sampled: vi.fn(), error: vi.fn() };
vi.mock('../../../../../../../frontend/src/lib/logging/Logger.js', () => ({ default: () => ({ child: () => log }) }));

import LessonDrill from './LessonDrill.jsx';
import { DRILL_TITLE, DRILL_DONE, GENTLE_CLIMB, DRILL_SAVE_FAILED } from './lessonCreditCopy.js';

const scaleDrill = (sets = 1, reps = 2) => ({
  reps: sets * reps,
  spec: { kind: 'exercise', collection: 'scales', roots: ['C', 'G', 'F'].slice(0, sets), mode: 'ionian', direction: 'up-then-down', span_octaves: 1, sets, reps, hands: ['R', 'L', 'RL'].slice(0, sets) },
});
const T0 = 1_762_000_000_000;
const emit = (evt) => act(() => { for (const fn of listeners) fn(evt); });

beforeEach(() => { h.askProps = []; listeners.clear(); vi.useRealTimers(); vi.clearAllMocks(); });

describe('LessonDrill', () => {
  it.each(['refused', 'rejected'])('advances two rounds and retries a %s final confirmation', async (failure) => {
    vi.useFakeTimers();
    const confirmLastRep = vi.fn().mockImplementationOnce(() => failure === 'rejected' ? Promise.reject(new Error('offline')) : Promise.resolve(false)).mockResolvedValueOnce(true);
    const onRepPassed = vi.fn();
    const onComplete = vi.fn();
    const drill = { reps: 2, spec: { kind: 'gentle', rounds: [{ type: 'climb', count: 3, start: 60 }, { type: 'echo', notes: [64, 62, 60] }] } };
    render(<LessonDrill drill={drill} onRepPassed={onRepPassed} confirmLastRep={confirmLastRep} onComplete={onComplete} />);
    fireEvent.click(screen.getByText('Start'));
    expect(log.info).toHaveBeenCalledWith('piano.lesson-drill.round-started', expect.objectContaining({ roundType: 'climb', roundIndex: 0, suggestedTargets: [60, 62, 64] }));
    [60, 62, 64].forEach((note, i) => emit({ type: 'note_on', note, velocity: 70, time: T0 + i * 400 }));
    expect(onRepPassed).toHaveBeenCalledTimes(1);
    expect(onRepPassed).toHaveBeenCalledWith(1);
    expect(confirmLastRep).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith('piano.lesson-drill.round-started', expect.objectContaining({ roundType: 'echo', roundIndex: 1, suggestedTargets: [64, 62, 60] }));
    [64, 62, 60].forEach((note, i) => emit({ type: 'note_on', note, velocity: 70, time: T0 + (i + 3) * 400 }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(confirmLastRep).toHaveBeenCalledTimes(1);
    expect(confirmLastRep).toHaveBeenCalledWith(2);
    expect(onRepPassed).toHaveBeenCalledTimes(1);
    expect(screen.getByText(DRILL_SAVE_FAILED)).toBeTruthy();
    expect(screen.queryByText(DRILL_DONE)).toBeNull();
    expect(onComplete).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByText('Try again')); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(confirmLastRep).toHaveBeenCalledTimes(2);
    expect(screen.getByText(DRILL_DONE)).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(2500); });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('logs accepted progress and exit reason without per-note events', () => {
    const onLeave = vi.fn();
    const drill = { reps: 2, spec: { kind: 'gentle', rounds: [{ type: 'climb', count: 2, start: 60 }, { type: 'echo', notes: [64, 62, 60] }] } };
    render(<LessonDrill drill={drill} onLeave={onLeave} />);
    fireEvent.click(screen.getByText('Start'));
    [60, 62, 64].forEach((note, i) => emit({ type: 'note_on', note, velocity: 70, time: T0 + i * 400 }));
    fireEvent.click(screen.getByText('Not now'));
    expect(onLeave).toHaveBeenCalledWith(1);
    expect(log.info).toHaveBeenCalledWith('piano.lesson-drill.left', expect.objectContaining({ passed: 1, reason: 'user', roundType: 'echo', roundIndex: 1, acceptedProgress: 1 }));
    expect(log.info.mock.calls.map(([event]) => event)).toEqual(['piano.lesson-drill.started', 'piano.lesson-drill.round-started', 'piano.lesson-drill.rep-passed', 'piano.lesson-drill.round-started', 'piano.lesson-drill.left']);
  });
  it('intro shows the title and the rep count, and no number score', () => {
    render(<LessonDrill drill={scaleDrill(1, 2)} onRepPassed={vi.fn()} onComplete={vi.fn()} onLeave={vi.fn()} />);
    expect(screen.getByText(DRILL_TITLE)).toBeTruthy();
    expect(screen.getByText('2 quick scales — then it counts.')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\/10|score|%/i);
  });

  it('passing 2 of 2 reps reports each rep and completes', async () => {
    vi.useFakeTimers();
    const onRepPassed = vi.fn();
    const onComplete = vi.fn();
    render(<LessonDrill drill={scaleDrill(1, 2)} onRepPassed={onRepPassed} onComplete={onComplete} onLeave={vi.fn()} />);
    fireEvent.click(screen.getByText('Start'));
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByText('pass'));
    expect(onRepPassed).toHaveBeenLastCalledWith(1);
    await act(async () => { vi.advanceTimersByTime(3000); });
    fireEvent.click(screen.getByText('pass'));
    expect(onRepPassed).toHaveBeenLastCalledWith(2);
    await act(async () => { vi.advanceTimersByTime(100); });
    expect(screen.getByText(DRILL_DONE)).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(2500); });
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toMatch(/90%/);
  });

  it('a failed rep is simply played again', async () => {
    const onRepPassed = vi.fn();
    render(<LessonDrill drill={scaleDrill(1, 2)} onRepPassed={onRepPassed} onComplete={vi.fn()} onLeave={vi.fn()} />);
    fireEvent.click(screen.getByText('Start'));
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByText('fail'));
    expect(onRepPassed).not.toHaveBeenCalled();
    expect(screen.getByTestId('ask')).toBeTruthy();
  });

  it('leaving calls onLeave with no credit (RF3)', () => {
    const onLeave = vi.fn();
    const onComplete = vi.fn();
    render(<LessonDrill drill={scaleDrill()} onRepPassed={vi.fn()} onComplete={onComplete} onLeave={onLeave} />);
    fireEvent.click(screen.getByText('Not now'));
    expect(onLeave).toHaveBeenCalledWith(0);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('a gentle (preschool) climb passes on 5 rising human notes', async () => {
    vi.useFakeTimers();
    const onRepPassed = vi.fn();
    const onComplete = vi.fn();
    const drill = { reps: 1, spec: { kind: 'gentle', rounds: [{ type: 'climb', count: 5, start: 60 }] } };
    render(<LessonDrill drill={drill} onRepPassed={onRepPassed} onComplete={onComplete} onLeave={vi.fn()} />);
    expect(screen.getByText('One quick finger game — then it counts.')).toBeTruthy();
    fireEvent.click(screen.getByText('Start'));
    expect(screen.getByText(GENTLE_CLIMB)).toBeTruthy();
    [60, 62, 64, 62, 64, 65, 67, 69].forEach((n, i) => emit({ type: 'note_on', note: n, velocity: 60 + i, time: T0 + i * 400 }));
    expect(onRepPassed).toHaveBeenCalledWith(1);
    await act(async () => { vi.advanceTimersByTime(2600); });
    expect(onComplete).toHaveBeenCalled();
  });

  it('a gentle echo passes when the 3 notes are copied in order', () => {
    const onRepPassed = vi.fn();
    const drill = { reps: 1, spec: { kind: 'gentle', rounds: [{ type: 'echo', notes: [60, 64, 62] }] } };
    render(<LessonDrill drill={drill} onRepPassed={onRepPassed} onComplete={vi.fn()} onLeave={vi.fn()} />);
    fireEvent.click(screen.getByText('Start'));
    [60, 62, 60, 64, 62].forEach((n, i) => emit({ type: 'note_on', note: n, velocity: 70, time: T0 + i * 400 }));
    expect(onRepPassed).toHaveBeenCalledWith(1);
  });
  it('guides a climb while accepting any rising notes and restarting after a repeat', () => {
    const passed = vi.fn();
    render(<LessonDrill drill={{ reps: 1, spec: { kind: 'gentle', rounds: [{ type: 'climb', count: 5, start: 60 }] } }} onRepPassed={passed} />);
    fireEvent.click(screen.getByText('Start'));
    const target = () => document.querySelector('.piano-key.target')?.getAttribute('data-note');
    expect(screen.getByText('Play the lit key, then keep going up')).toBeTruthy();
    expect(target()).toBe('60');
    expect(screen.getByText('0 of 5')).toBeTruthy();
    [60, 62].forEach((note, i) => emit({ type: 'note_on', note, velocity: 70, time: T0 + i * 400 }));
    expect(target()).toBe('64');
    expect(document.querySelectorAll('.piano-key.active')).toHaveLength(0);
    expect(screen.getByText('You played: D')).toBeTruthy();
    expect(screen.getByText('2 of 5')).toBeTruthy();
    emit({ type: 'note_on', note: 62, velocity: 80, time: T0 + 800 });
    expect(screen.getByText('1 of 5')).toBeTruthy();
    [63, 66, 68, 70].forEach((note, i) => emit({ type: 'note_on', note, velocity: 80, time: T0 + (i + 3) * 400 }));
    expect(passed).toHaveBeenCalledTimes(1);
  });

  it('guides exact echo targets and recovers from a wrong note', () => {
    const passed = vi.fn();
    render(<LessonDrill drill={{ reps: 1, spec: { kind: 'gentle', rounds: [{ type: 'echo', notes: [60, 64, 62] }] } }} onRepPassed={passed} />);
    fireEvent.click(screen.getByText('Start'));
    const target = () => document.querySelector('.piano-key.target')?.getAttribute('data-note');
    expect(target()).toBe('60');
    emit({ type: 'note_on', note: 60, velocity: 70, time: T0 });
    expect(target()).toBe('64');
    emit({ type: 'note_on', note: 62, velocity: 70, time: T0 + 400 });
    expect(screen.getByText(/Start the pattern again at the lit key/)).toBeTruthy();
    expect(screen.getByText('Next: C (middle C)')).toBeTruthy();
    expect(target()).toBe('60');
    [60, 64, 62].forEach((note, i) => emit({ type: 'note_on', note, velocity: 70, time: T0 + (i + 2) * 400 }));
    expect(passed).toHaveBeenCalledTimes(1);
  });

  it('keeps a repeated echo target visibly lit and retains a matching prefix after a wrong key', () => {
    const drill = { reps: 1, spec: { kind: 'gentle', rounds: [{ type: 'echo', notes: [60, 60, 64] }] } };
    render(<LessonDrill drill={drill} onRepPassed={vi.fn()} />);
    fireEvent.click(screen.getByText('Start'));
    emit({ type: 'note_on', note: 60, velocity: 70, time: T0 });
    let target = document.querySelector('.piano-key.target');
    expect(target?.getAttribute('data-note')).toBe('60');
    expect(target?.classList.contains('active')).toBe(false);
    emit({ type: 'note_on', note: 60, velocity: 70, time: T0 + 400 });
    emit({ type: 'note_on', note: 60, velocity: 70, time: T0 + 800 });
    expect(screen.getByText(/Keep going from the lit key/)).toBeTruthy();
    expect(screen.getByText('2 of 3')).toBeTruthy();
    target = document.querySelector('.piano-key.target');
    expect(target?.getAttribute('data-note')).toBe('64');
  });

  it('uses saved starts and black-key echo patterns', () => {
    const drill = { reps: 2, spec: { kind: 'gentle', rounds: [{ type: 'climb', count: 2, start: 65 }, { type: 'echo', notes: [61, 66, 63] }] } };
    render(<LessonDrill drill={drill} onRepPassed={vi.fn()} />);
    fireEvent.click(screen.getByText('Start'));
    expect(document.querySelector('.piano-key.target')?.getAttribute('data-note')).toBe('65');
    [65, 67].forEach((note, i) => emit({ type: 'note_on', note, velocity: 70, time: T0 + i * 400 }));
    expect(document.querySelector('.piano-key.target')?.getAttribute('data-note')).toBe('61');
    emit({ type: 'note_on', note: 61, velocity: 70, time: T0 + 800 });
    expect(document.querySelector('.piano-key.target')?.getAttribute('data-note')).toBe('66');
  });
  it('offers a restart at the top of the keyboard and does not count screen taps', () => {
    const passed = vi.fn();
    render(<LessonDrill drill={{ reps: 1, spec: { kind: 'gentle', rounds: [{ type: 'climb', count: 3, start: 60 }] } }} onRepPassed={passed} />);
    fireEvent.click(screen.getByText('Start'));
    fireEvent.pointerDown(document.querySelector('.piano-key.target'));
    expect(screen.getByText('0 of 3')).toBeTruthy();
    emit({ type: 'note_on', note: 108, velocity: 70, time: T0 });
    expect(screen.getByText('Start again on a lower key.')).toBeTruthy();
    [60, 62, 64].forEach((note, i) => emit({ type: 'note_on', note, velocity: 70, time: T0 + (i + 1) * 400 }));
    expect(passed).toHaveBeenCalledTimes(1);
  });
  it('the last rep waits for the server: confirmed → done; refused → retry, never a false "counts" (review I3)', async () => {
    let answer = false;
    const confirmLastRep = vi.fn(async () => answer);
    const onComplete = vi.fn();
    const drill = { reps: 1, spec: { kind: 'gentle', rounds: [{ type: 'echo', notes: [60, 64, 62] }] } };
    render(<LessonDrill drill={drill} onRepPassed={vi.fn()} confirmLastRep={confirmLastRep} onComplete={onComplete} onLeave={vi.fn()} />);
    fireEvent.click(screen.getByText('Start'));
    [60, 64, 62].forEach((n, i) => emit({ type: 'note_on', note: n, velocity: 70, time: T0 + i * 400 }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(confirmLastRep).toHaveBeenCalledWith(1);
    expect(screen.queryByText(DRILL_DONE)).toBe(null);
    expect(screen.getByText(DRILL_SAVE_FAILED)).toBeTruthy();
    answer = true;
    await act(async () => { fireEvent.click(screen.getByText('Try again')); await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByText(DRILL_DONE)).toBeTruthy();
  });
});
