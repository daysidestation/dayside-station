import { afterEach, describe, expect, it, vi } from 'vitest';
import { FitnessSession } from './FitnessSession.js';

const CATALOG = [
  { id: 'tricycle', type: 'stationary_bike', rider: 'rider_a' },
  { id: 'bike_a', type: 'stationary_bike' },
  { id: 'step_mat', type: 'pressure_mat', pressure_mat: 'mat-1' },
  { id: 'ball', type: 'punching_ball' },
];
const open = (options) => { const s = new FitnessSession(undefined, options); s.setEquipmentCatalog(CATALOG); return s; };
afterEach(() => vi.useRealTimers());

describe('choices made on the touchscreen', () => {
  it('keeps the default rider off after a config refresh', () => {
    const s = open();
    s.setEquipmentUser('tricycle', null);
    s.setEquipmentCatalog(CATALOG);
    expect(s.getEquipmentRider('tricycle')).toBeNull();
    s.destroy();
  });

  it('does not put the default rider on two machines after they move', () => {
    const s = open();
    s.setEquipmentUser('bike_a', 'rider_a');
    s.setEquipmentCatalog(CATALOG);
    expect(s._equipmentRiderMap()).toEqual({ bike_a: 'rider_a' });
    s.destroy();
  });

  it('lets a hardware button and a touch replace each other', () => {
    const s = open();
    s.setEquipmentUser('bike_a', 'rider_b');
    s.ingestData({ topic: 'rider_select', equipmentId: 'bike_a', userId: 'rider_c' });
    expect(s.getEquipmentRider('bike_a')).toBe('rider_c');
    s.setEquipmentUser('bike_a', 'rider_b');
    expect(s.getEquipmentRider('bike_a')).toBe('rider_b');
    s.destroy();
  });

  it('keeps a touch choice through a short break, and not into the next day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 5, 9));
    const s = open();
    s.ensureStarted({ force: true, reason: 'test' });
    s.setEquipmentUser('tricycle', null);
    s.reset();
    expect(s.getEquipmentRider('tricycle')).toBeNull();
    vi.setSystemTime(new Date(2026, 0, 6, 9));
    s.ensureStarted({ force: true, reason: 'test' });
    expect(s.getEquipmentRider('tricycle')).toBe('rider_a');
    s.destroy();
  });

  it('puts a bike back after a break with the person chosen by touch', () => {
    const s = open();
    s.ensureStarted({ force: true, reason: 'test' });
    s.setEquipmentUser('bike_a', 'rider_b');
    s.reset();
    expect(s.getEquipmentRider('bike_a')).toBe('rider_b');
    s.destroy();
  });

  it('does not treat an automatic clear as a choice', () => {
    const s = open();
    s.setEquipmentRider('tricycle', null, { source: 'auto-clear' });
    expect(s.isRiderReleased('tricycle', 'rider_a')).toBe(false);
    s.setEquipmentCatalog(CATALOG);
    expect(s.getEquipmentRider('tricycle')).toBe('rider_a');
    s.destroy();
  });

  it('writes a choice made before the start into the workout events', () => {
    const s = open();
    s.setEquipmentUser('tricycle', null);
    s.ensureStarted({ force: true, reason: 'test' });
    expect(s.timeline.events.filter((e) => e.type === 'equipment_rider').map((e) => e.data))
      .toEqual([expect.objectContaining({ equipmentId: 'tricycle', userId: null, source: 'before-start' })]);
    s.destroy();
  });

  it('keeps a mat or ball pick made just before the workout starts', () => {
    const s = open();
    s.setEquipmentUser('step_mat', 'rider_b');
    expect(s.getEquipmentUser('step_mat')).toBe('rider_b');
    s.ensureStarted({ force: true, reason: 'test' });
    expect(s.getEquipmentUser('step_mat')).toBe('rider_b');
    s.destroy();
  });

  it('forgets yesterday\'s choice when no workout ran', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 5, 20));
    const s = open();
    s.setEquipmentUser('tricycle', null);
    vi.setSystemTime(new Date(2026, 0, 6, 8));
    s.ensureStarted({ force: true, reason: 'test' });
    expect(s.getEquipmentRider('tricycle')).toBe('rider_a');
    s.destroy();
  });

  it('writes each change, and the machine left behind, to the workout events', () => {
    const s = open();
    s.ensureStarted({ force: true, reason: 'test' });
    s.setEquipmentUser('bike_a', 'rider_a');
    const rows = s.timeline.events.filter((e) => e.type === 'equipment_rider').map((e) => e.data);
    expect(rows).toEqual([
      expect.objectContaining({ equipmentId: 'tricycle', userId: null, previousUserId: 'rider_a' }),
      expect.objectContaining({ equipmentId: 'bike_a', userId: 'rider_a', previousUserId: null }),
    ]);
    s.destroy();
  });
});

describe('a page reload in the middle of a workout', () => {
  // The app's own order: start first, then load the saved workout over it.
  // The clock moves between the two, or both get the same id and hide a bug.
  const saveAndResume = (choose, { beforeStart = () => {}, beforeLoad = () => {} } = {}) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 5, 9));
    const first = open();
    first.ensureStarted({ force: true, reason: 'test' });
    choose(first);
    const saved = JSON.parse(JSON.stringify(first.summary));
    vi.setSystemTime(new Date(2026, 0, 5, 9, 2));
    const resumed = open();
    beforeStart(resumed);
    resumed.ensureStarted({ force: true, reason: 'resumed' });
    expect(resumed.sessionId).not.toBe(first.sessionId);
    beforeLoad(resumed);
    resumed._hydrateFromSession(saved);
    expect(resumed.sessionId).toBe(first.sessionId);
    first.destroy();
    return resumed;
  };

  it.each(['beforeStart', 'beforeLoad'])('keeps a ball pick made after the reload (%s)', (when) => {
    const s = saveAndResume((f) => f.setEquipmentUser('ball', 'rider_b'),
      { [when]: (r) => r.setEquipmentUser('ball', 'rider_c') });
    expect(s.getEquipmentUser('ball')).toBe('rider_c');
    s.destroy();
  });

  it('keeps a mat pick made before the first step', () => {
    const s = saveAndResume((f) => f.setEquipmentUser('step_mat', 'rider_b'));
    expect(s.getEquipmentUser('step_mat')).toBe('rider_b');
    s.destroy();
  });

  it('keeps who was put on and who was taken off', () => {
    const s = saveAndResume((f) => {
      f.setEquipmentUser('tricycle', null);
      f.setEquipmentUser('bike_a', 'rider_b');
      f.setEquipmentUser('ball', 'rider_c');
    });
    expect(s._equipmentRiderMap()).toEqual({ bike_a: 'rider_b', ball: 'rider_c' });
    expect(s.isRiderReleased('tricycle', 'rider_a')).toBe(true);
    s.destroy();
  });

  it('lets a choice made since the reload win over the saved one', () => {
    const s = saveAndResume((f) => f.setEquipmentUser('bike_a', 'rider_b'),
      { beforeStart: (r) => r.setEquipmentUser('tricycle', 'rider_b') });
    expect(s._equipmentRiderMap()).toEqual({ tricycle: 'rider_b' });
    s.destroy();
  });

  it('keeps a button press for the workout only, even after a reload', () => {
    const s = saveAndResume((f) => f.setEquipmentRider('bike_a', 'rider_b'));
    expect(s.getEquipmentRider('bike_a')).toBe('rider_b');
    s.reset();
    expect(s.getEquipmentRider('bike_a')).toBeNull();
    s.destroy();
  });

  it('keeps a touch choice when the page reloads between workouts', () => {
    const notes = new Map();
    const riderChoiceStorage = { getItem: (k) => notes.get(k) ?? null, setItem: (k, v) => notes.set(k, v) };
    const first = open({ riderChoiceStorage });
    first.setEquipmentUser('tricycle', null);
    first.setEquipmentUser('bike_a', 'rider_b');
    first.setEquipmentUser('ball', 'rider_c');
    first.destroy(); // closing the page is not clearing a choice
    const reloaded = open({ riderChoiceStorage });
    expect(reloaded._equipmentRiderMap()).toEqual({ bike_a: 'rider_b' });
    reloaded.destroy();
  });
});

describe('how long each choice lasts', () => {
  const start = (s) => s.ensureStarted({ force: true, reason: 'test' });
  const clock = (...at) => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 0, ...at)); };
  const storage = () => { const notes = new Map(); return { getItem: (k) => notes.get(k) ?? null, setItem: (k, v) => notes.set(k, v) }; };
  const saveOf = (s) => ({ sessionId: s.sessionId, startTime: s.startTime, endTime: Date.now(),
    timeline: { series: {}, events: [] }, metadata: { equipment_riders: s.summary.metadata.equipment_riders } });

  it('an idle lobby does not undo a touch choice, and gives a borrowed machine back', () => {
    const s = open();
    s.setEquipmentUser('tricycle', 'rider_b');
    expect(s.isRiderForToday('tricycle')).toBe(true);
    s.setEquipmentRider('tricycle', null, { source: 'auto-clear' });
    start(s);
    expect(s.getEquipmentRider('tricycle')).toBe('rider_b');
    s.setEquipmentRider('tricycle', 'rider_c', { source: 'selector' });
    expect(s.isRiderForToday('tricycle')).toBe(false);
    s.setEquipmentRider('tricycle', null, { source: 'auto-clear' });
    expect(s.getEquipmentRider('tricycle')).toBe('rider_b');
    s.destroy();
  });

  it.each([
    ['a mat pick', (s) => s.setEquipmentUser('step_mat', 'rider_b')],
    ['a button', (s) => s.ingestData({ topic: 'rider_select', equipmentId: 'bike_a', userId: 'rider_b' })],
    ['a game', (s) => s.setEquipmentRider('bike_a', 'rider_b', { source: 'game' })],
  ])('%s borrows somebody for the workout, then they are back where they were put', (_name, borrow) => {
    const s = open();
    start(s);
    s.setEquipmentUser('tricycle', 'rider_b');
    borrow(s);
    expect(s.getEquipmentRider('tricycle')).toBeNull();
    s.reset();
    expect(s._equipmentRiderMap()).toEqual({ tricycle: 'rider_b' });
    s.destroy();
  });

  it('never returns one person to two machines', () => {
    const s = open();
    start(s);
    s.setEquipmentUser('tricycle', 'rider_b');
    s.setEquipmentUser('step_mat', 'rider_b');
    s.setEquipmentUser('bike_a', 'rider_b');
    s.reset();
    expect(s._equipmentRiderMap()).toEqual({ bike_a: 'rider_b' });
    s.destroy();
  });

  it('keeps a borrowed person borrowed when the page reloads mid-workout', () => {
    clock(5, 9);
    const notes = storage();
    const s = open({ riderChoiceStorage: notes });
    start(s);
    s.setEquipmentUser('tricycle', 'rider_b');
    vi.advanceTimersByTime(1000);
    s.ingestData({ topic: 'rider_select', equipmentId: 'bike_a', userId: 'rider_b' });
    const saved = saveOf(s);
    const t = open({ riderChoiceStorage: notes });
    start(t);
    t._hydrateFromSession(saved);
    expect(t._equipmentRiderMap()).toEqual({ bike_a: 'rider_b' });
    t.reset();
    expect(t._equipmentRiderMap()).toEqual({ tricycle: 'rider_b' });
    s.destroy(); t.destroy();
  });

  it('brings the usual riders back in the morning on a page left open, but not during a workout', () => {
    clock(5, 23, 50);
    const s = open();
    s.setEquipmentUser('tricycle', 'rider_b');
    start(s);
    vi.setSystemTime(new Date(2026, 0, 6, 0, 5));
    expect(s.getEquipmentRider('tricycle')).toBe('rider_b');
    s.reset();
    s.setEquipmentUser('tricycle', 'rider_b');
    vi.setSystemTime(new Date(2026, 0, 7, 8));
    expect(s._equipmentRiderMap()).toEqual({ tricycle: 'rider_a' });
    s.destroy();
  });

  it('does not carry yesterday into today through a workout resumed after midnight', () => {
    clock(5, 23, 55);
    const notes = storage();
    const s = open({ riderChoiceStorage: notes });
    start(s);
    s.setEquipmentUser('tricycle', 'rider_b');
    const saved = saveOf(s);
    vi.setSystemTime(new Date(2026, 0, 6, 0, 5));
    const t = open({ riderChoiceStorage: notes });
    start(t);
    t._hydrateFromSession(saved);
    expect(t.getEquipmentRider('tricycle')).toBe('rider_b');
    t.reset();
    expect(t.getEquipmentRider('tricycle')).toBe('rider_a');
    s.destroy(); t.destroy();
  });

  it('keeps an unnamed guest for the workout only', () => {
    const s = open();
    start(s);
    s.setEquipmentUser('bike_a', 'guest_12345');
    expect(s.getEquipmentRider('bike_a')).toBe('guest_12345');
    s.reset();
    expect(s.getEquipmentRider('bike_a')).toBeNull();
    s.destroy();
  });
});
