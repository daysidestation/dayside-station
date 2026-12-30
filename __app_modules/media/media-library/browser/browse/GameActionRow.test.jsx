// A game's page: one button that sends it to a screen. Nothing on it opens the video player or a queue.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const run = vi.fn();
vi.mock('../household/useItemVerbs.jsx', () => ({ useItemVerbs: () => ({ run, overlays: null }) }));
vi.mock('../household/useHousehold.js', async (real) => ({ ...await real(), useFavourites: () => new Set() }));
vi.mock('../habits/useReadDestination.js', () => ({ useReadDestination: () => ({ label: 'Read' }) }));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => ({ push: vi.fn() }) }));

import { FleetContext } from '../fleet/FleetProvider.jsx';
import { CastTargetContext } from '../cast/CastTargetProvider.jsx';
import { ItemActionRow } from './ItemActionRow.jsx';

const GAME = { id: 'retroarch:gb/sample-game', title: 'Sample Game', type: 'game' };
const byId = new Map([['fleet:den-tv', { capabilities: { games: ['gb:web'] } }]]);
const draw = (item, targetIds = []) => render(<MantineProvider><FleetContext.Provider value={{ devices: [{ id: 'den-tv', name: 'Den TV', content_control: {} }], registry: { byId } }}>
  <CastTargetContext.Provider value={{ targetIds }}><ItemActionRow item={item} contentId={item.id} /></CastTargetContext.Provider></FleetContext.Provider></MantineProvider>);
beforeEach(() => { run.mockClear(); localStorage.clear(); });

describe('the row of a game', () => {
  it('sends it: where it says, or asks', () => {
    draw(GAME, ['den-tv']);
    fireEvent.click(screen.getByRole('button', { name: 'Play on Den TV' }));
    expect(run).toHaveBeenCalledWith('playNow', expect.objectContaining({ id: GAME.id }));
  });
  it('names no screen when none is chosen, and has a favourite, a window of its own and nothing else', () => {
    draw(GAME);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Play on…', 'Add to favourites', 'Open in a new window']);
  });
  it('a console opens as a list: nothing plays it whole', () => {
    draw({ id: 'retroarch:gb', type: 'console', title: 'Sample Console', itemType: 'container' });
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Add to favourites', 'Open in a new window']);
  });
});
