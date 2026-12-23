import { expect, it } from 'vitest';
import { toListItem } from '../../../api/list.mjs';
import { RetroArchAdapter } from './RetroArchAdapter.mjs';

it('tells the console list how many games each console has', async () => {
  const adapter = new RetroArchAdapter({
    config: { consoles: { full: { label: 'Full' }, empty: { label: 'Empty' } } },
    catalog: { games: { full: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] } },
  });
  const sent = (await adapter.getList('')).map((item) => toListItem(item));
  expect(sent.map((item) => [item.title, item.childCount ?? 0])).toEqual([['Full', 2], ['Empty', 0]]);
});
