// SD07.5: the same activity groups the same way whichever provider field carried
// its sport. Stored records go through the real store and grouping service.
import { afterEach, describe, expect, it } from 'vitest';
import { makeHarness, HH } from '../../../../../../tests/_lib/fitness/sessionMergeFixtures.mjs';
import { SessionGroupingService } from '../../application/services/SessionGroupingService.mjs';
import { activityLinkOf, sportOf } from './activityFacts.mjs';

const DATE = '2026-10-10';
const harnesses = [];
afterEach(() => { while (harnesses.length) harnesses.pop().cleanup(); });

const record = (id, clock, over = {}) => ({
  version: 3, sessionId: id, timezone: 'UTC',
  session: { id, date: DATE, start: `${DATE} ${clock}:00`, end: `${DATE} ${clock}:59`, duration_seconds: 59 },
  participants: { 'test-rider': { display_name: 'Test Rider' } },
  timeline: { interval_seconds: 5, tick_count: 10, encoding: 'rle', series: { 'test-rider:hr': '[[120,20]]' }, events: [] },
  ...over,
});

async function boundaries(middle) {
  const h = makeHarness();
  harnesses.push(h);
  for (const value of [
    record('20261010100000', '10:00'), record('20261010100200', '10:02', middle), record('20261010100400', '10:04'),
  ]) h.seed(value);
  const rows = await h.store.findByDate(DATE, HH);
  const groups = await new SessionGroupingService({}).group(rows, HH);
  return { rows, groups, ids: groups.map((g) => g.segments.map((s) => s.sessionId.slice(8, 12))) };
}

const run = { activityId: 77, name: 'Morning Run', sportType: 'Run', type: 'Run' };
const ALONE = [['1000'], ['1002'], ['1004']];
const TOGETHER = [['1000', '1002', '1004']];

describe('one sport fact from either provider shape (SD07.5)', () => {
  it.each([
    ['strava.sportType', { strava: run }],
    ['strava.type only', { strava: { activityId: 77, name: 'Morning Run', type: 'Run' } }],
    ['strava.sportType with no name', { strava: { activityId: 77, sportType: 'Run' } }],
    ['activity.sportType', { activity: run }],
    ['activity.sport_type', { activity: { id: 77, sport_type: 'Run' } }],
  ])('a run stands alone: %s', async (_, middle) => {
    expect((await boundaries(middle)).ids).toEqual(ALONE);
  });

  it.each([['strava'], ['activity']])('a ride joins its neighbours: %s', async (field) => {
    expect((await boundaries({ [field]: { ...run, sportType: 'VirtualRide', type: 'Ride' } })).ids).toEqual(TOGETHER);
  });

  it('the sport of a linked participant does not make a garage session foreign', async () => {
    const participants = { 'test-rider': { display_name: 'Test Rider', strava: { activityId: 5, type: 'Workout' } } };
    expect((await boundaries({ participants })).ids).toEqual(TOGETHER);
  });

  it('keeps the stored notes and the provider display block on the row', async () => {
    const notes = { text: 'felt strong', pulled_at: '2026-10-10T12:00:00Z', source: 'strava_description' };
    const { rows, groups } = await boundaries({ strava: run, strava_notes: notes });
    const row = rows.find((r) => r.sessionId === '20261010100200');
    expect(row).toMatchObject({ sport: 'Run', stravaNotes: 'felt strong', strava: { name: 'Morning Run', sportType: 'Run' } });
    expect(groups[1]).toMatchObject({ stravaNotes: 'felt strong', strava: { name: 'Morning Run' } });
  });

  it('the link shown for a rider stays the one with the highest effort score', async () => {
    const participants = {
      'test-rider': { strava: { activityId: 5, sufferScore: 3 } }, 'rider-b': { strava: { activityId: 6, sufferScore: 9 } },
    };
    const { rows, groups } = await boundaries({ strava: run, participants });
    expect(rows.find((r) => r.sessionId === '20261010100200').stravaActivityId).toBe(6);
    expect(groups[1].stravaActivityId).toBe(6);
  });
});

describe('activityFacts', () => {
  it('names nothing for a record with no provider block', () => {
    expect([sportOf({}), activityLinkOf({}), sportOf(null), activityLinkOf({ strava: 'x' })]).toEqual([null, null, null, null]);
  });
  it('a link with no ID is still a link', () => {
    expect(activityLinkOf({ strava: { type: 'Run' } })).toBe(true);
    expect(activityLinkOf({ activity: { id: 9 } })).toBe(9);
  });
});
