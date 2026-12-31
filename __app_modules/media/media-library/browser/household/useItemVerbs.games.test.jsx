// A sitting that holds a game plays the rest of it; a game alone asks where it goes.
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';

const verbs = { playItemsAsQueue: vi.fn(() => 'cast'), dispatchLeafVerb: vi.fn(() => 'ask'), dispatch: vi.fn(), playContainerAsQueue: vi.fn(), addContainerToQueue: vi.fn() };
const opened = [];
vi.mock('../search/useContentDispatch.js', () => ({ useContentDispatch: () => verbs, askKind: () => 'playOn' }));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => ({ push: vi.fn() }) }));
vi.mock('./useHousehold.js', () => ({ useHouseholdActions: () => ({}), useScreenNamer: () => (id) => id, useFavourites: () => new Set() }));
vi.mock('../cast/usePhoneKeeps.jsx', () => ({ usePhoneKeeps: () => ({ run: () => false }) }));
vi.mock('../actions/ItemDestinationPicker.jsx', () => ({ ItemDestinationPicker: ({ action }) => { if (action) opened.push(action); return null; } }));

import { MantineProvider } from '@mantine/core';
import { useItemVerbs } from './useItemVerbs.jsx';

const GAME = { id: 'arcade:gb/sample-game', title: 'Sample Game', itemType: 'leaf' };
const FILM = { id: 'plex:1', title: 'A film', type: 'movie', itemType: 'leaf' };
let run;
function Probe() { const all = useItemVerbs(); run = all.run; return all.overlays; }
beforeEach(() => { vi.clearAllMocks(); opened.length = 0; render(<Probe />, { wrapper: MantineProvider }); });

describe('games among what was played', () => {
  it('a sitting plays without its game', () => {
    act(() => { run('playItems', GAME, { items: [GAME, FILM] }); });
    expect(verbs.playItemsAsQueue).toHaveBeenCalledWith([FILM], {});
    verbs.playItemsAsQueue.mockReturnValueOnce('ask');
    act(() => { run('playItems', GAME, { items: [GAME, FILM] }); });
    expect(opened.at(-1)).toMatchObject({ item: FILM, items: [FILM] });
  });
  it('a game asks, from its ▶ too, and is never taken up at a spot', () => {
    act(() => { run('playItems', GAME, { items: [GAME] }); });
    expect(opened.at(-1)).toMatchObject({ kind: 'playOn', item: GAME });
    act(() => { expect(run('playNow', GAME, { entry: { spots: [{ deviceId: 'tv', playhead: 90 }], playhead: 90, duration: 900 } })).toBe('picker'); });
    expect(verbs.playItemsAsQueue).not.toHaveBeenCalled();
    expect(verbs.dispatchLeafVerb).not.toHaveBeenCalled();
  });
});

it('Read goes the one way every verb goes, and asks where when that does', () => {
  const magazine = { id: 'komga:1', title: 'Sample Issue', type: 'magazine', itemType: 'leaf' };
  act(() => { run('read', magazine); });
  expect(verbs.dispatchLeafVerb).toHaveBeenCalledWith('read', 'komga:1', magazine, {});
  expect(opened.at(-1)).toMatchObject({ kind: 'playOn', item: magazine });
});
