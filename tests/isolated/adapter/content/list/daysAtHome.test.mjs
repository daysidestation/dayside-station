/** `days:` goes by the household's own day, not by the server's. */
import { describe, it, expect, vi } from 'vitest';
import { ListAdapter } from '../../../../../__capabilities/content-catalog/server/adapters/providers/list/ListAdapter.mjs';
import { QueryAdapter } from '../../../../../__capabilities/content-catalog/server/adapters/providers/query/QueryAdapter.mjs';

// In Kiritimati it is Monday from 10:00 UTC on Sunday; in Honolulu Sunday lasts until 10:00 UTC on Monday.
const now = new Date('2027-01-03T12:00:00Z');
const zones = [['Pacific/Kiritimati', 'Monday', 'Sunday'], ['Pacific/Honolulu', 'Sun', 'M']];

describe.each(zones)('in %s', (zone, today, other) => {
  it('a program\'s slot', () => {
    const logger = { warn: vi.fn() };
    const adapter = new ListAdapter({ dataPath: '/no/such/folder', registry: null, configService: { getHouseholdTimezone: () => zone }, logger });
    adapter.now = () => now;
    expect([today, [today, 'Someday'], [today, 'Someday'], other].map((days) => adapter._matchesToday({ days }))).toEqual([true, true, true, false]);
    expect(logger.warn.mock.calls.filter(([event]) => event === 'list.days.unknown')).toEqual([['list.days.unknown', { words: ['Someday'] }]]);
  });

  it('an entry of a query', async () => {
    const card = (days) => ({ type: 'titlecard', text: { title: days }, days });
    const adapter = new QueryAdapter({
      savedQueryService: { getQuery: () => ({ title: 'Q', items: [card(today), card(other)] }) }, now: () => now, timeZone: () => zone,
    });
    expect((await adapter.resolvePlayables('query:q')).map(({ title }) => title)).toEqual([today]);
  });
});
