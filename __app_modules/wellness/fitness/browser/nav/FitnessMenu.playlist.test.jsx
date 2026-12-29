import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const { items } = vi.hoisted(() => ({ items: [
  { id: 'plex:20', label: 'Top rated show', type: 'show', itemType: 'container', rating: 9, list: { plex: '20' } },
  { id: 'plex:21', label: 'Season tile', type: 'show', sourceType: 'season', itemType: 'container', rating: 5, list: { plex: '21' } },
  // The card a playlist is answered as (content-navigation.md, "A playlist or a season is one card").
  { id: 'plex:450234', label: 'Sample Playlist', type: 'show', sourceType: 'playlist', itemType: 'container', childCount: 3,
    list: { contentId: 'plex:450234', plex: '450234' } },
] }));

vi.mock('@/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async (path) => (path.startsWith('/api/v1/fitness/menu/') ? { items }
    : { fitness: { plex: { nav_items: [{ type: 'collection', name: 'Workouts', target: { collection_id: 5 } }] } } })),
  normalizeImageUrl: (url) => url,
}));
vi.mock('./FitnessModuleMenu.jsx', () => ({ default: () => null }));

import FitnessMenu from './FitnessMenu.jsx';

afterEach(cleanup);

describe('FitnessMenu, a playlist card (J17-A)', () => {
  it('has a tile, before the shows however they are rated', async () => {
    render(<FitnessMenu onContentSelect={() => {}} />);
    const cards = await screen.findAllByTestId('show-card');
    expect(cards.map(card => card.getAttribute('data-show-title'))).toEqual(['Sample Playlist', 'Top rated show', 'Season tile']);
  });

  it('opens as a show under the id of the playlist', async () => {
    const onContentSelect = vi.fn();
    render(<FitnessMenu onContentSelect={onContentSelect} />);
    fireEvent.pointerDown((await screen.findAllByTestId('show-card'))[0]);
    expect(onContentSelect).toHaveBeenCalledWith('show', expect.objectContaining({ id: 'plex:450234', list: { contentId: 'plex:450234', plex: '450234' } }));
  });
});
