// Which address a menu asks for its rows. Seen 2026-12-26: a Plex artist opened from the menu came up empty,
// because its Plex id was looked up among the household's saved lists.
import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({ ...await original(), DaysideAPI: api }));
import { TVMenu } from './Menu.jsx';

beforeEach(() => { api.mockReset(); api.mockResolvedValue({ title: 'T', items: [] }); });

it.each([
  ['what /info says of a Plex artist', { type: 'artist', plex: '177777', contentId: 'plex:177777' }, 'api/v1/list/plex/177777/recent_on_top'],
  ['a bare Plex id', { plex: 177777, shuffle: true }, 'api/v1/list/plex/177777/shuffle+recent_on_top'],
  ['a content id', { contentId: 'readalong:scripture/nt' }, 'api/v1/list/readalong/scripture/nt/recent_on_top'],
  ['a saved list', { menu: 'TVApp', plex: '1' }, 'api/v1/list/watchlist/TVApp/recent_on_top'],
  ['a saved list by name', 'TVApp', 'api/v1/list/watchlist/TVApp/recent_on_top'],
])('%s', async (_name, list, address) => {
  render(<TVMenu list={list} onSelect={() => {}} />);
  await waitFor(() => expect(api).toHaveBeenCalled());
  expect(api.mock.calls.map(([path]) => path).filter((path) => path.startsWith('api/v1/list/'))).toEqual([address]);
});
