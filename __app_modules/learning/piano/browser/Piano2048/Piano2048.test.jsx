// @vitest-environment dayside-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import MatchGateContext from '../PianoKiosk/modes/Games/MatchGateContext.js';
import GameBudgetContext from '../PianoKiosk/modes/Games/GameBudgetContext.js';
import { addressingPolicyFor } from '../game-platform/addressing/addressingPolicy.js';
import Icon from '../ui/icons/Icon.jsx';

vi.mock('../../../../../frontend/src/lib/logging/singleton.js', () => {
  const stub = { debug() {}, info() {}, warn() {}, error() {}, sampled() {}, log() {}, child: () => stub };
  return { getChildLogger: () => stub, getDaysideLogger: () => stub, default: () => stub };
});
vi.mock('../game-platform/api/createPianoGameClient.js', () => ({
  createPianoGameClient: () => ({ saveGame: vi.fn(async () => null) }),
}));

// The real hook, unless a test supplies the run it wants on screen.
const { run } = vi.hoisted(() => ({ run: { game: null } }));
vi.mock('./use2048Game.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, use2048Game: (args) => { const real = actual.use2048Game(args); return run.game ?? real; } };
});

const { Piano2048, keyboardSpan } = await import('./Piano2048.jsx');

const NO_NOTES = new Map();
// The tablet: its touch keyboard is what makes it a touch host (the office screen passes none).
const TOUCH = { onNoteOn: () => {}, onNoteOff: () => {} };

describe('Piano2048', () => {
  it('puts left and down beside the board on the left, up and right on the right, with score and best tile above', async () => {
    const { container } = render(
      <Piano2048 {...TOUCH} activeNotes={NO_NOTES} addressingPolicy={addressingPolicyFor({ learnerId: 'learner_1' })} />,
    );
    // Opening asks for a saved game first; this client cannot answer, so a new run starts.
    await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });
    const names = (side) => [...container.querySelectorAll(`.piano-2048__tiles--${side} .action-staff__icon`)]
      .map((icon) => icon.getAttribute('aria-label'));
    expect(names('left')).toEqual(['Slide left', 'Slide down']);
    expect(names('right')).toEqual(['Slide up', 'Slide right']);
    expect(container.querySelectorAll('.piano-2048__cell')).toHaveLength(16);
    expect(container.querySelectorAll('.piano-2048__cell .piano-2048__value')).toHaveLength(0);
    expect(container.querySelectorAll('.piano-2048__tile .piano-2048__value').length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('.piano-2048__stats').textContent).toMatch(/Score.*Best tile/);
    expect(container.querySelector('.piano-2048__stats').compareDocumentPosition(
      container.querySelector('.piano-2048__play-area'),
    ) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lays the stats row out as clocks, score, best tile, trail so none can sit on another', async () => {
    const { container } = render(
      <Piano2048 {...TOUCH} activeNotes={NO_NOTES} addressingPolicy={addressingPolicyFor({ learnerId: 'learner_1' })} />,
    );
    await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });
    const order = [...container.querySelector('.piano-2048__stats').children]
      .map((el) => el.className.split(' ')[0].replace('piano-2048__', ''));
    expect(order).toEqual(['clocks', 'stat', 'stat', 'trail']);
  });

  it('lights no target keys on the keyboard', () => {
    const { container } = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} addressingPolicy={null} />);
    expect(container.querySelector('.piano-2048__keyboard')).not.toBeNull();
    expect(container.querySelectorAll('.piano-2048__keyboard [class*="target"]')).toHaveLength(0);
  });
});

describe('the result card', () => {
  it('holds for 1.8 s before a key can start the rematch', () => {
    let now = 1000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const startGame = vi.fn();
    run.game = {
      phase: 'GAME_OVER', board: Array(16).fill(2), score: 0, bestTile: 2,
      prompts: null, matched: null, level: null, moves: [], startGame,
    };
    const view = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    const keys = (notes) => view.rerender(<Piano2048 {...TOUCH} activeNotes={new Map(notes.map((n) => [n, { velocity: 80 }]))} />);
    const press = () => { keys([]); keys([60]); };

    now += 1799;
    press();
    expect(startGame).not.toHaveBeenCalled();

    now += 1;
    press();
    expect(startGame).toHaveBeenCalledTimes(1);

    view.unmount();
    run.game = null;
    clock.mockRestore();
  });
});

describe('the board in motion', () => {
  const row = (...values) => [...values, ...Array(16 - values.length).fill(0)];
  const BASE = {
    runId: 'run-a', phase: 'PLAYING', score: 0, bestTile: 2, prompts: null, matched: null, level: null,
    moves: [], blocked: { direction: null, count: 0 }, startGame: () => {},
  };
  let view;
  const show = (game) => {
    run.game = { ...BASE, bestTile: Math.max(...game.board), ...game };
    if (view) view.rerender(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    else view = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    return view.container;
  };
  const tiles = (container) => [...container.querySelectorAll('.piano-2048__tile')];
  const live = (container) => tiles(container).filter((el) => !el.classList.contains('piano-2048__tile--absorbed'));

  beforeEach(() => { vi.useFakeTimers(); view = null; });
  afterEach(() => { view?.unmount(); run.game = null; vi.useRealTimers(); });

  it('draws 16 empty cells and one element per tile, each placed on its cell', () => {
    const container = show({ board: row(2, 0, 0, 0, 0, 4) });
    expect(container.querySelectorAll('.piano-2048__cell')).toHaveLength(16);
    expect(tiles(container)).toHaveLength(2);
    expect(tiles(container).map((el) => [el.style.getPropertyValue('--col'), el.style.getPropertyValue('--row'), el.textContent]))
      .toEqual([['0', '0', '2'], ['1', '1', '4']]);
  });

  it('a slide keeps the tile element and moves it; a merge pops a new tile over its two sources', () => {
    let container = show({ board: row(2, 2, 0, 4) });
    const [first] = tiles(container);
    container = show({ board: row(4, 4, 0, 0), moves: ['left'], score: 4 });
    expect(tiles(container)[0]).toBe(first);
    expect(first.style.getPropertyValue('--col')).toBe('0');
    expect(container.querySelectorAll('.piano-2048__tile--absorbed')).toHaveLength(2);
    expect(container.querySelectorAll('.piano-2048__tile--merged')).toHaveLength(1);
    expect(live(container).map((el) => el.textContent)).toEqual(['4', '4']);
  });

  it('a gain rises off the score, and is gone after it has risen', () => {
    show({ board: row(2, 2) });
    const container = show({ board: row(4), moves: ['left'], score: 4 });
    expect(container.querySelector('.piano-2048__gain').textContent).toBe('+4');
    act(() => { vi.advanceTimersByTime(2000); });
    expect(container.querySelector('.piano-2048__gain')).toBeNull();
  });

  it('a merge under 128 throws no sparks; 128 and up shakes the board and bursts, and the burst is cleared', () => {
    show({ board: row(32, 32) });
    let container = show({ board: row(64), moves: ['left'], score: 64 });
    expect(container.querySelectorAll('.piano-2048__spark')).toHaveLength(0);
    container = show({ board: row(64, 64), moves: ['left', 'left'], score: 64 });
    container = show({ board: row(128), moves: ['left', 'left', 'left'], score: 192 });
    expect(container.querySelectorAll('.piano-2048__spark').length).toBeGreaterThan(0);
    expect(container.querySelector('.piano-2048__board').dataset.jolt).toBe('shake');
    act(() => { vi.advanceTimersByTime(2000); });
    expect(container.querySelectorAll('.piano-2048__spark')).toHaveLength(0);
    expect(container.querySelector('.piano-2048__board').dataset.jolt).toBeUndefined();
  });

  it('flashes 128 the first time a run makes it, and only the first', () => {
    show({ board: row(64, 64, 64, 64) });
    let container = show({ board: row(128, 128), moves: ['left'], score: 256 });
    expect([...container.querySelectorAll('.piano-2048__milestone')].map((el) => el.textContent)).toEqual(['128']);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(container.querySelector('.piano-2048__milestone')).toBeNull();
    container = show({ board: row(64, 64, 128, 128), moves: ['left', 'up'], score: 256 });
    container = show({ board: row(128, 256), moves: ['left', 'up', 'left'], score: 640 });
    expect([...container.querySelectorAll('.piano-2048__milestone')].map((el) => el.textContent)).toEqual(['256']);
  });

  it('a blocked try nudges the board toward it, and moves no tile', () => {
    let container = show({ board: row(2, 4) });
    const before = tiles(container);
    container = show({ board: row(2, 4), blocked: { direction: 'left', count: 1 } });
    expect(container.querySelector('.piano-2048__board').dataset.jolt).toBe('nudge-left');
    expect(tiles(container)).toEqual(before);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(container.querySelector('.piano-2048__board').dataset.jolt).toBeUndefined();
  });

  it('a rematch clears every effect and every tile of the old run', () => {
    show({ board: row(64, 64) });
    let container = show({ board: row(128), moves: ['left'], score: 128 });
    expect(container.querySelectorAll('.piano-2048__spark').length).toBeGreaterThan(0);
    container = show({ runId: 'run-b', board: row(0, 0, 2, 0, 2), moves: [], score: 0 });
    expect(container.querySelectorAll('.piano-2048__spark, .piano-2048__milestone, .piano-2048__gain, .piano-2048__ring')).toHaveLength(0);
    expect(container.querySelector('.piano-2048__board').dataset.jolt).toBeUndefined();
    expect(tiles(container).map((el) => el.textContent)).toEqual(['2', '2']);
    expect(container.querySelectorAll('.piano-2048__tile--absorbed, .piano-2048__tile--merged')).toHaveLength(0);
  });

  it('a win bursts behind the result card', () => {
    show({ board: row(1024, 1024) });
    const container = show({ phase: 'COMPLETE', board: row(2048, 0, 2), moves: ['left'], score: 2048 });
    expect(container.querySelectorAll('.piano-2048__spark--win').length).toBeGreaterThan(0);
  });
});

describe('ending a game early', () => {
  const row = (...values) => [...values, ...Array(16 - values.length).fill(0)];
  const game = (overrides = {}) => ({
    runId: 'run-a', phase: 'PLAYING', board: row(128, 4, 2), score: 1240, bestTile: 128, prompts: null, matched: null,
    level: null, moves: ['left', 'up'], blocked: { direction: null, count: 0 }, endAsked: false,
    startGame: vi.fn(), openGame: vi.fn(), askEnd: vi.fn(), keepPlaying: vi.fn(), confirmEnd: vi.fn(), ...overrides,
  });
  afterEach(() => { run.game = null; });

  it('an End game button asks; it is only there while a game is being played', () => {
    run.game = game();
    const view = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    fireEvent.click(view.getByRole('button', { name: 'End game' }));
    expect(run.game.askEnd).toHaveBeenCalledTimes(1);
    run.game = game({ phase: 'GAME_OVER' });
    view.rerender(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    expect(view.queryByRole('button', { name: 'End game' })).toBeNull();
    view.unmount();
  });

  it('asks "End this game?" with Keep playing as the other choice', () => {
    run.game = game({ endAsked: true });
    const view = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    const dialog = view.getByRole('dialog', { name: 'End this game?' });
    expect(dialog.textContent).toMatch(/1,240/);
    expect(dialog.textContent).toMatch(/128/);
    fireEvent.click(view.getByRole('button', { name: 'Keep playing' }));
    expect(run.game.keepPlaying).toHaveBeenCalledTimes(1);
    const confirm = dialog.querySelector('.piano-2048-end__yes');
    fireEvent.click(confirm);
    expect(run.game.confirmEnd).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('an ended game shows its score and best tile and offers a new game — through the match gate', () => {
    const requestRematch = vi.fn();
    run.game = game({ phase: 'ENDED' });
    const view = render(
      <MatchGateContext.Provider value={{ armed: true, requestRematch, registerCompletion: vi.fn() }}>
        <Piano2048 {...TOUCH} activeNotes={NO_NOTES} />
      </MatchGateContext.Provider>,
    );
    const card = view.container.querySelector('.piano-2048-result__card');
    expect(card.textContent).toMatch(/Game ended/);
    expect(card.textContent).toMatch(/1,240.*Score.*128.*Best tile/);
    fireEvent.click(view.getByRole('button', { name: 'New game' }));
    expect(requestRematch).toHaveBeenCalledTimes(1);
    expect(run.game.startGame).not.toHaveBeenCalled();
    view.unmount();
  });

  it('with no gate, New game starts one here', () => {
    run.game = game({ phase: 'ENDED' });
    const view = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    fireEvent.click(view.getByRole('button', { name: 'New game' }));
    expect(run.game.startGame).toHaveBeenCalledTimes(1);
    view.unmount();
  });
});

describe('a resumed run', () => {
  const row = (...values) => [...values, ...Array(16 - values.length).fill(0)];
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { run.game = null; vi.useRealTimers(); });

  it('appears as it was left: no move flash, no score gain, no burst, no milestone, no merge', () => {
    const base = {
      prompts: null, matched: null, level: null, blocked: { direction: null, count: 0 }, startGame: () => {},
    };
    run.game = { ...base, runId: null, phase: 'IDLE', board: row(), score: 0, bestTile: 0, moves: [] };
    const view = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    run.game = {
      ...base, runId: 'saved-run', phase: 'PLAYING', board: row(256, 128, 4, 2), score: 3120, bestTile: 256,
      moves: Array(80).fill('left'),
    };
    view.rerender(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    const c = view.container;
    expect(c.querySelectorAll('.piano-2048__card-flash, .piano-2048__gain, .piano-2048__spark, .piano-2048__milestone, .piano-2048__ring'))
      .toHaveLength(0);
    expect(c.querySelectorAll('.piano-2048__tile--merged, .piano-2048__tile--absorbed, .piano-2048__tile--fresh')).toHaveLength(0);
    expect(c.querySelector('.piano-2048__board').dataset.jolt).toBeUndefined();
    // The next move made here does light up, and 256 is not a "first" again.
    run.game = { ...run.game, board: row(256, 256, 2), moves: [...run.game.moves, 'left'], score: 3376 };
    view.rerender(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    expect(c.querySelectorAll('.piano-2048__card-flash')).toHaveLength(1);
    expect(c.querySelector('.piano-2048__gain').textContent).toBe('+256');
    view.unmount();
  });
});

describe('the three clocks', () => {
  const row = (...values) => [...values, ...Array(16 - values.length).fill(0)];
  const game = (overrides = {}) => ({
    runId: 'run-a', phase: 'PLAYING', board: row(2, 2), score: 0, bestTile: 2, prompts: null, matched: null,
    level: null, moves: ['left'], blocked: { direction: null, count: 0 }, endAsked: false, playSeconds: 252,
    startGame: vi.fn(), openGame: vi.fn(), askEnd: vi.fn(), keepPlaying: vi.fn(), confirmEnd: vi.fn(), ...overrides,
  });
  const clocks = (container) => Object.fromEntries([...container.querySelectorAll('.piano-2048__clock')]
    .map((el) => [el.querySelector('.piano-2048__clock-label').textContent, el.querySelector('.piano-2048__clock-value').textContent]));
  const withBudget = (budget) => render(
    <GameBudgetContext.Provider value={budget}><Piano2048 {...TOUCH} activeNotes={NO_NOTES} /></GameBudgetContext.Provider>,
  );
  afterEach(() => { run.game = null; });

  it('this game, today and time left, when a limit applies', () => {
    run.game = game();
    const view = withBudget({ limited: true, secondsLeft: 754, todaySeconds: 1925, warn: false, idleAfterSeconds: 90 });
    expect(clocks(view.container)).toEqual({ Game: '4:12', Today: '32:05', Left: '12:34' });
    view.unmount();
  });

  it('says "No limit" when none applies, and still shows today\'s total', () => {
    run.game = game({ playSeconds: 3725 });
    const view = withBudget({ limited: false, secondsLeft: Number.MAX_SAFE_INTEGER, todaySeconds: 4000, warn: false });
    expect(clocks(view.container)).toEqual({ Game: '1:02:05', Today: '1:06:40', Left: 'No limit' });
    view.unmount();
  });

  it('marks the low-time window on the time left', () => {
    run.game = game();
    const view = withBudget({ limited: true, secondsLeft: 125, todaySeconds: 2575, warn: true });
    expect(view.container.querySelector('.piano-2048__clock--low')).not.toBeNull();
    expect(clocks(view.container).Left).toBe('2:05');
    view.unmount();
  });

  it('says the low-time warning in its own row, beside End game, where it covers nothing', () => {
    run.game = game();
    const view = withBudget({ limited: true, secondsLeft: 125, todaySeconds: 2575, warn: true });
    const trail = view.container.querySelector('.piano-2048__trail');
    expect(trail.querySelector('.piano-2048__low').textContent).toBe('3 min of game time left');
    expect(trail.querySelector('.piano-2048__end')).not.toBeNull();
    view.unmount();
    run.game = game();
    const calm = withBudget({ limited: true, secondsLeft: 900, todaySeconds: 100, warn: false });
    expect(calm.container.querySelector('.piano-2048__low')).toBeNull();
    calm.unmount();
  });

  it('off the kiosk (no day meter) shows only this game\'s clock; a day total not yet known is not guessed', () => {
    run.game = game();
    let view = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    expect(clocks(view.container)).toEqual({ Game: '4:12' });
    view.unmount();
    view = withBudget({ limited: true, secondsLeft: 600, todaySeconds: null, warn: false });
    expect(clocks(view.container)).toEqual({ Game: '4:12', Left: '10:00' });
    view.unmount();
  });
});

describe('keyboardSpan', () => {
  it('is C3 to C5 for chords', () => {
    expect(keyboardSpan({ vocabulary: 'chords', tier: 0, texture: 'triad', clefs: 'grand' }))
      .toEqual({ startNote: 48, endNote: 72 });
  });

  it('covers every note the level can deal, in the clefs it uses', () => {
    const grand = keyboardSpan({ vocabulary: 'staff', tier: 0, texture: 'single', clefs: 'grand' });
    expect(grand.startNote).toBeLessThanOrEqual(53);
    expect(grand.endNote).toBeGreaterThanOrEqual(67);
    const treble = keyboardSpan({ vocabulary: 'staff', tier: 0, texture: 'triad', clefs: 'treble-only' });
    expect(treble.startNote).toBeLessThanOrEqual(60);
    expect(treble.endNote).toBeGreaterThanOrEqual(71); // G4's triad reaches up to the octave above
  });
});

describe('the 2048 icon', () => {
  it('renders as an inline SVG in currentColor at 1em', () => {
    const { container } = render(<Icon name="game-2048" />);
    const svg = container.querySelector('.piano-icon svg');
    expect(svg).not.toBeNull();
    expect(svg.getAttribute('width')).toBe('1em');
    expect(container.innerHTML).toMatch(/currentColor/);
  });
});

describe('the reading ladder on screen', () => {
  const row = (...values) => [...values, ...Array(16 - values.length).fill(0)];
  const staff = (clef, ...pitches) => ({ kind: 'staff', clef, pitches });
  const PROMPTS = { left: staff('treble', 62), down: staff('treble', 64), up: staff('treble', 65), right: staff('treble', 67) };
  const game = (overrides = {}) => ({
    runId: 'run-a', phase: 'PLAYING', board: row(2, 2), score: 0, bestTile: 2, prompts: PROMPTS, matched: null,
    level: { ladder: true, stepId: 'A', keyHints: true, staves: 'treble', range: { treble: [60, 72], bass: [48, 59] } },
    ladder: { stepId: 'A', label: 'Treble, keys shown', stepMoves: 0, climbedAt: null, climbEveryMoves: 20 },
    moves: [], blocked: { direction: null, count: 0 }, endAsked: false, playSeconds: 0,
    startGame: vi.fn(), openGame: vi.fn(), askEnd: vi.fn(), keepPlaying: vi.fn(), confirmEnd: vi.fn(), ...overrides,
  });
  const hint = (container, note) => container.querySelector(`.piano-key[data-note="${note}"] .piano-key__hint`);
  afterEach(() => { run.game = null; vi.useRealTimers(); });

  it('step A marks each card\'s key on the keyboard with that card\'s arrow', () => {
    run.game = game();
    const { container } = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    expect(hint(container, 62).querySelector('[data-direction="left"]')).not.toBeNull();
    expect(hint(container, 67).querySelector('[data-direction="right"]')).not.toBeNull();
    expect(hint(container, 60)).toBeNull();
  });

  it('a step without key hints marks no keys', () => {
    run.game = game({ level: { ...game().level, keyHints: false, stepId: 'B' } });
    const { container } = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    expect(container.querySelectorAll('.piano-key__hint')).toHaveLength(0);
  });

  it('shows the step at the row\'s end, and says a step up there for a few seconds without covering anything', () => {
    vi.useFakeTimers();
    run.game = game({ moves: ['left'], ladder: { ...game().ladder, stepId: '3', label: 'Two notes' } });
    const view = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    const step = () => view.container.querySelector('.piano-2048__clock--step');
    expect(step().textContent).toBe('3Step');
    run.game = game({ moves: ['left', 'up'], ladder: { ...game().ladder, stepId: '4', label: 'Two notes, sharps and flats', climbedAt: 2 } });
    view.rerender(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    expect(step().classList.contains('piano-2048__clock--announce')).toBe(true);
    expect(step().textContent).toBe('4Up: Two notes, sharps and flats');
    expect(view.container.querySelector('.piano-2048__clocks .piano-2048__clock--step')).toBeNull();
    expect(step().closest('.piano-2048__trail')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(5000); });
    expect(step().classList.contains('piano-2048__clock--announce')).toBe(false);
    expect(step().textContent).toBe('4Step');
  });

  it('a resumed game reached by a climb does not announce it again', () => {
    run.game = game({ moves: ['left', 'up'], ladder: { ...game().ladder, stepId: '4', climbedAt: 2 } });
    const { container } = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    expect(container.querySelector('.piano-2048__clock--announce')).toBeNull();
  });

  it('a two-staff card draws treble over bass', () => {
    const both = { kind: 'staff', clef: 'grand', pitches: [48, 64], staves: [{ clef: 'treble', pitches: [64] }, { clef: 'bass', pitches: [48] }] };
    run.game = game({ prompts: { ...PROMPTS, left: both }, level: { ...game().level, keyHints: false, staves: 'both' } });
    const { container } = render(<Piano2048 {...TOUCH} activeNotes={NO_NOTES} />);
    const card = container.querySelectorAll('.piano-2048__tiles--left .piano-2048__card')[0];
    expect([...card.querySelectorAll('.action-staff__clef')].map((el) => el.getAttribute('data-clef'))).toEqual(['treble', 'bass']);
  });
});

describe('the office screen (no touch): ending by the outer keys', () => {
  const row = (...values) => [...values, ...Array(16 - values.length).fill(0)];
  const held = (...notes) => new Map(notes.map((n) => [n, { velocity: 80 }]));
  const game = (overrides = {}) => ({
    runId: 'run-a', phase: 'PLAYING', board: row(2, 2), score: 8, bestTile: 4, prompts: null, matched: null, level: null, ladder: null,
    moves: ['left'], blocked: { direction: null, count: 0 }, endAsked: false, playSeconds: 30,
    startGame: vi.fn(), openGame: vi.fn(), askEnd: vi.fn(), keepPlaying: vi.fn(), confirmEnd: vi.fn(), ...overrides,
  });
  const office = (notes = NO_NOTES) => <Piano2048 activeNotes={notes} keyboard={{ startNote: 21, endNote: 108 }} />;
  const marked = (container, note, kind) => container.querySelector(`.piano-key[data-note="${note}"] [data-key-control="${kind}"]`);
  afterEach(() => { run.game = null; });

  it('shows the whole board, no End game button, and the exit mark on the lowest key', () => {
    run.game = game();
    const { container } = render(office());
    expect(container.querySelectorAll('.piano-2048__keyboard .piano-key')).toHaveLength(88);
    expect(container.querySelector('.piano-2048__end')).toBeNull();
    expect(marked(container, 21, 'exit')).not.toBeNull();
    expect(marked(container, 108, 'confirm')).toBeNull();
  });

  it('the lowest key alone asks; then the highest key alone, marked with a check, ends it', () => {
    run.game = game();
    const view = render(office());
    view.rerender(office(held(21)));
    view.rerender(office());
    expect(run.game.askEnd).toHaveBeenCalledTimes(1);
    run.game = { ...run.game, endAsked: true };
    view.rerender(office());
    expect(view.container.querySelector('.piano-2048-end').textContent).toMatch(/End this game\?/);
    expect(marked(view.container, 108, 'confirm')).not.toBeNull();
    view.rerender(office(held(108)));
    view.rerender(office());
    expect(run.game.confirmEnd).toHaveBeenCalledTimes(1);
  });

  it('the launcher combo (lowest and highest together) neither asks nor confirms', () => {
    run.game = game();
    const view = render(office());
    view.rerender(office(held(21)));
    view.rerender(office(held(21, 108)));
    view.rerender(office());
    run.game = { ...run.game, endAsked: true };
    view.rerender(office(held(108)));
    view.rerender(office(held(21, 108)));
    view.rerender(office());
    expect(run.game.askEnd).not.toHaveBeenCalled();
    expect(run.game.confirmEnd).not.toHaveBeenCalled();
  });

  it('the tablet keeps its touch button and marks no outer keys', () => {
    run.game = game();
    const { container } = render(<Piano2048 activeNotes={NO_NOTES} onNoteOn={() => {}} onNoteOff={() => {}} />);
    expect(container.querySelector('.piano-2048__end')).not.toBeNull();
    expect(container.querySelector('[data-key-control]')).toBeNull();
  });

  it('while the launcher is open over the game, the outer keys do nothing', () => {
    run.game = game();
    const paused = (notes = NO_NOTES) => <Piano2048 activeNotes={notes} keyboard={{ startNote: 21, endNote: 108 }} inputPaused />;
    const view = render(paused());
    view.rerender(paused(held(21)));
    view.rerender(paused());
    expect(run.game.askEnd).not.toHaveBeenCalled();
    run.game = { ...run.game, endAsked: true };
    view.rerender(paused(held(108)));
    view.rerender(paused());
    expect(run.game.confirmEnd).not.toHaveBeenCalled();
  });
});
