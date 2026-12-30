/** `days:` goes by the household's own day, not by the server's. */
import { afterEach, describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ContentQueryService } from '../../../../../__capabilities/content-catalog/server/application/ContentQueryService.mjs';
import { ItemSelectionService } from '../../../../../__capabilities/content-catalog/server/domain/services/ItemSelectionService.mjs';
import { createCatalogSources } from '../../../../../__capabilities/content-catalog/server/composition/installation.mjs';
import { ListAdapter } from '../../../../../__capabilities/content-catalog/server/adapters/providers/list/ListAdapter.mjs';
import { QueryAdapter } from '../../../../../__capabilities/content-catalog/server/adapters/providers/query/QueryAdapter.mjs';

// In Kiritimati it is Monday from 10:00 UTC on Sunday; in Honolulu Sunday lasts until 10:00 UTC on Monday.
const now = new Date('2027-01-03T12:00:00Z');
const zones = [['Pacific/Kiritimati', 'Monday', 'Sunday'], ['Pacific/Honolulu', 'Sun', 'M']];

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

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

  it('an entry of a query, as the station puts its reader together', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'days-at-home-'));
    fs.mkdirSync(path.join(dir, 'content/lists/queries'), { recursive: true });
    const card = (day) => `  - { type: titlecard, text: { title: "${day}" }, days: "${day}" }`;
    fs.writeFileSync(path.join(dir, 'content/lists/queries/q.yml'), ['title: Q', 'items:', card(today), card(other)].join('\n'));
    const { registry } = createCatalogSources({ listDataPath: dir }, { configService: { getHouseholdTimezone: () => zone } });
    expect((await registry.get('query').resolvePlayables('query:q')).map(({ title }) => title)).toEqual([today]);
  });

  it('the parts a play chooses among', async () => {
    const service = new ContentQueryService({
      timeZone: () => zone, logger: {},
      contentCatalog: { search: () => {}, resolveSource: (source, localId) => ({ source, localId }), containerType: () => 'watchlist' },
    });
    const { items } = await service.resolve('some', 'x', { now }, { pick: 'all' }, { playables: [{ id: 'a', days: today }, { id: 'b', days: other }] });
    expect(items.map(({ id }) => id)).toEqual(['a']);
  });

  it('a slot with a strategy of its own', async () => {
    const select = vi.spyOn(ItemSelectionService, 'select');
    const adapter = new ListAdapter({ dataPath: '/no/such/folder', registry: null, configService: { getHouseholdTimezone: () => zone } });
    await adapter._pickViaStrategy('watchlist', { adapter: { source: 'some', resolvePlayables: async () => [{ id: 'b', days: other }, { id: 'a', days: today }] }, localId: 'x' }, {});
    expect(select.mock.calls[0][1].timeZone).toBe(zone);
  });
});

it('a day nobody knows in an entry of a query is said once', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const adapter = new QueryAdapter({ savedQueryService: { getQuery: () => ({ title: 'Q', items: [{ type: 'titlecard', text: { title: 'A' }, days: ['Sun', 'Someday'] }] }) }, now: () => now, timeZone: () => 'UTC' });
  for (let i = 0; i < 2; i += 1) expect(await adapter.resolvePlayables('query:q')).toHaveLength(1);
  expect(warn.mock.calls.map(([said]) => said)).toEqual([expect.stringContaining('"Someday"')]);
});
