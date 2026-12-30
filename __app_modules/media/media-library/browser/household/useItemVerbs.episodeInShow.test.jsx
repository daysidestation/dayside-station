// A Carry on / History ▶ on a TV episode names the episode's show, so the play
// is the show begun at the episode (useContentDispatch `showId`).
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const dispatchLeafVerb = vi.fn(() => 'cast');
vi.mock('../search/useContentDispatch.js', () => ({
  useContentDispatch: () => ({ dispatch: vi.fn(), dispatchLeafVerb, playContainerAsQueue: vi.fn(), playItemsAsQueue: vi.fn(), addContainerToQueue: vi.fn() }),
}));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => ({ push: vi.fn() }) }));
vi.mock('./useHousehold.js', () => ({ useHouseholdActions: () => ({}), useScreenNamer: () => () => null }));
vi.mock('../cast/usePhoneKeeps.jsx', () => ({ usePhoneKeeps: () => ({ run: () => false }) }));
vi.mock('../../../../../frontend/src/lib/hooks/useApiResource.js', () => ({ peekApiResource: () => null }));

import { useItemVerbs } from './useItemVerbs.jsx';

const carryOnEntry = {
  contentId: 'plex:266151', title: 'Hospital', type: 'episode', playhead: 245, duration: 437, finished: false,
  parentId: '59494', grandparentId: '59493', parentTitle: 'Season 1', grandparentTitle: 'Bluey (2018)', spots: [],
};

/** What the list of devices was opened with. */
const picker = (result) => React.Children.toArray(result.current.overlays.props.children).find((child) => child.props.action !== undefined)?.props.action;

beforeEach(() => dispatchLeafVerb.mockClear());

describe('useItemVerbs: an episode plays in its show', () => {
  it('passes the show from the household entry', () => {
    const { result } = renderHook(() => useItemVerbs());
    act(() => { result.current.run('playNow', { id: 'plex:266151', title: 'Hospital', type: 'episode' }, { entry: carryOnEntry }); });
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:266151', expect.anything(), expect.objectContaining({ showId: 'plex:59493' }));
  });

  it('a caller that knows the place starts there and asks nothing, whatever places are saved', () => {
    const { result } = renderHook(() => useItemVerbs());
    const place = (deviceId, playhead) => ({ deviceId, playhead, duration: 6000, open: true, lastPlayed: '2026-12-01 09:00:00' });
    const entry = { contentId: 'plex:5', type: 'movie', playhead: 600, duration: 6000, playedOn: { deviceId: 'fleet:a' }, lastPlayed: '2026-12-01 09:00:00', spots: [place('fleet:a', 600), place('fleet:b', 2400)] };
    const film = { id: 'plex:5', title: 'A film', type: 'movie' };
    act(() => { result.current.run('playNow', film, { entry, start: { startAt: 2400 } }); });
    expect(dispatchLeafVerb.mock.calls.at(-1)[3]).toMatchObject({ startAt: 2400 });
    dispatchLeafVerb.mockClear();
    act(() => { result.current.run('playNow', film, { entry }); });
    expect(dispatchLeafVerb).not.toHaveBeenCalled();
  });

  it('a next episode starts at its beginning, whatever place it once had, also where the device is asked for', () => {
    const { result } = renderHook(() => useItemVerbs());
    const next = { ...carryOnEntry, reason: 'next-episode', playhead: 0, earlierSpots: [{ deviceId: 'fleet:den-tv', playhead: 200, duration: 437 }] };
    const item = { id: 'plex:266151', title: 'Hospital', type: 'episode' };
    for (const kind of ['playNow', 'playHere']) {
      act(() => { result.current.run(kind, item, { entry: next }); });
      expect(dispatchLeafVerb.mock.calls.at(-1)[3]).toMatchObject({ startAt: 0 });
    }
    dispatchLeafVerb.mockReturnValueOnce('ask');
    act(() => { result.current.run('playNow', item, { entry: next }); });
    expect(picker(result)).toMatchObject({ kind: 'playOn', startAt: 0 });
    act(() => { result.current.run('playOn', item, { entry: next }); });
    expect(picker(result)).toMatchObject({ kind: 'playOn', startAt: 0 });
  });

  it('asking for the device keeps the place', () => {
    const { result } = renderHook(() => useItemVerbs());
    dispatchLeafVerb.mockReturnValueOnce('ask');
    act(() => { result.current.run('playNow', { id: 'plex:266151', title: 'Hospital', type: 'episode' }, { entry: carryOnEntry }); });
    expect(picker(result)).toMatchObject({ kind: 'playOn', startAt: 245 });
  });

  it('a film names no show', () => {
    const { result } = renderHook(() => useItemVerbs());
    act(() => { result.current.run('playNow', { id: 'plex:5', title: 'A film', type: 'movie' }, { entry: { contentId: 'plex:5', type: 'movie', spots: [] } }); });
    expect(dispatchLeafVerb.mock.calls.at(-1)[3]).not.toHaveProperty('showId');
  });
});
