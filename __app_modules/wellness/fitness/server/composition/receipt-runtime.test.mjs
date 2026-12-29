import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFitnessReceiptRuntime } from './receipt-runtime.mjs';
import { serializeSession } from '../application/sessionRecords.mjs';
import { prepareFitnessReceiptPresentation } from '../application/FitnessReceiptPresentation.mjs';
import { HH, SRC, makeHarness, sessionRecord } from '../../../../../tests/_lib/fitness/sessionMergeFixtures.mjs';

// The print and preview endpoints call `createFitnessReceiptCanvas(sessionId)`.
// The session comes from the real store and service, so a receipt that works
// only for a hand-made object cannot pass (IF10.1).
let h;
beforeEach(() => { h = makeHarness(); });
afterEach(() => h.cleanup());

const RIDER = 'test-rider';
const record = (over = {}) => ({
  ...sessionRecord(SRC, '02:00:00', '02:00:15'),
  participants: { [RIDER]: { display_name: 'Test Rider' } },
  timeline: {
    interval_seconds: 5, tick_count: 3, encoding: 'rle',
    series: { [`${RIDER}:hr`]: '[100,120,140]', [`${RIDER}:zone`]: '["c","a","w"]' }, events: [],
  },
  ...over,
});

async function runtime() {
  const warn = vi.fn();
  const { createFitnessReceiptCanvas } = await createFitnessReceiptRuntime({
    fitnessServices: { sessionService: h.service },
    householdId: HH,
    userService: { resolveDisplayName: (slug) => slug },
    configService: { getPath: () => null },
    mediaBasePath: '/nonexistent',
    rootLogger: { warn },
  });
  return { createFitnessReceiptCanvas, warn };
}

const present = async (over = {}, options = {}) => {
  h.seed(record(over));
  const session = await h.service.getSession(SRC, HH, { decodeTimeline: false });
  return prepareFitnessReceiptPresentation(serializeSession(session), {
    targetRows: 50, zoneSymbolMap: { c: 'cool', a: 'active', w: 'warm' }, eventSymbols: {}, histogramBuckets: 10, ...options,
  });
};

describe('fitness receipt runtime (IF10.1)', () => {
  it.each([
    ['the current totals', { treasureBox: { totalRings: 12, buckets: { green: 12 } } }],
    ['the older totals block', { totals: { rings: 12, buckets: { green: 12 } } }],
    ['no recorded interval', { timeline: { ...record().timeline, interval_seconds: undefined } }],
  ])('renders a stored session with %s', async (_, over) => {
    h.seed(record(over));
    const { createFitnessReceiptCanvas, warn } = await runtime();
    const result = await createFitnessReceiptCanvas(`fs_${SRC}`);
    expect(warn).not.toHaveBeenCalled();
    expect(result.width).toBe(580);
    expect(result.canvas.toBuffer('image/png').length).toBeGreaterThan(0);
  });

  it('returns null for a session that does not exist', async () => {
    const { createFitnessReceiptCanvas } = await runtime();
    await expect(createFitnessReceiptCanvas(SRC)).resolves.toBeNull();
  });
});

describe('what a receipt says about a stored session (IF10.2)', () => {
  it.each([
    ['treasureBox', { treasureBox: { totalRings: 12, buckets: { green: 12 } } }],
    ['totals', { totals: { rings: 12, buckets: { green: 12 } } }],
  ])('reads the total from %s', async (_, over) => {
    expect(await present(over)).toMatchObject({ tbRings: 12, tbBuckets: { green: 12 }, hasTreasureBox: true });
  });

  it('keeps recorded zeros as zeros', async () => {
    const model = await present({
      treasureBox: { totalRings: 0 }, totals: { rings: 99 },
      participants: { [RIDER]: { display_name: 'Test Rider', rings_earned: 0, active_seconds: 0 } },
    });
    expect(model).toMatchObject({ tbRings: 0, hasTreasureBox: false });
    expect(model.stats[RIDER]).toMatchObject({ totalRings: 0, activeSeconds: 0 });
  });

  it.each([1, 2, 50])('gives the same statistics and participants at %i chart rows', async (targetRows) => {
    const model = await present({}, { targetRows });
    expect(model.participantSlugs).toEqual([RIDER]);
    expect(model.stats[RIDER]).toMatchObject({
      peakHr: 140, avgHr: 120, activeSeconds: 15, zoneSeconds: { cool: 5, active: 5, warm: 5 },
    });
  });

  it('uses the recorded interval, also under its older name', async () => {
    expect((await present({ timeline: { ...record().timeline, interval_seconds: 1 } })).stats[RIDER].activeSeconds).toBe(3);
    const older = await present({ timeline: { ...record().timeline, interval_seconds: undefined, tick_count: undefined, timebase: { intervalMs: 2000, tickCount: 3 } } });
    expect(older).toMatchObject({ intervalSeconds: 2, ticksPerRow: 1 });
    expect(older.stats[RIDER].activeSeconds).toBe(6);
  });

  it.each([[undefined], [0], [null], ['soon']])('does not assume a length for an interval of %s', async (interval_seconds) => {
    const events = [{ at: '2026-10-10 02:00:10', type: 'media_start', data: { title: 'Halfway' } }];
    const model = await present({ timeline: { ...record().timeline, interval_seconds, events: [] }, events });
    expect(model.intervalSeconds).toBeNull();
    expect(model.stats[RIDER]).toMatchObject({ activeSeconds: null, zoneSeconds: {}, ringsPerMinute: null, peakHr: 140 });
    // Placed by its share of the session, because rows have no length in seconds.
    expect(model.chartEvents.map((event) => event.rowIndex)).toEqual([2]);
  });

  it('prints a recorded active time when the interval is missing', async () => {
    const model = await present({
      timeline: { ...record().timeline, interval_seconds: undefined },
      participants: { [RIDER]: { display_name: 'Test Rider', active_seconds: 15 } },
    });
    expect(model.stats[RIDER].activeSeconds).toBe(15);
  });
});
