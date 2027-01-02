// A device with two screens (play_on): a send may name the screen, and when that one
// does not come on the station's otherScreens are kept so the tray can offer them.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { DispatchProvider, screenChoices } from './DispatchProvider.jsx';
import { useDispatch } from './useDispatch.js';
import { PlaybackQualityProvider } from '../quality/PlaybackQualityProvider.jsx';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';

const NOT_ON = {
  ok: false, failedStep: 'power', code: 'SCREEN_NOT_ON', error: 'Wall did not turn on',
  screen: { id: 'wall', name: 'Wall' }, otherScreens: [{ id: 'desk', name: 'Desk' }],
};
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn(async () => NOT_ON) }));
vi.mock('../net/ws.js', () => ({ subscribeTopic: () => () => {} }));
const wrapper = ({ children }) => <PlaybackQualityProvider><DispatchProvider>{children}</DispatchProvider></PlaybackQualityProvider>;
beforeEach(() => { vi.clearAllMocks(); sessionStorage.clear(); });
afterEach(cleanup);
const url = (call) => new URL(String(call[0]), 'http://localhost');

describe('screenChoices', () => {
  it("keeps the screen the send meant and the station's other screens, named", () => {
    expect(screenChoices(NOT_ON)).toEqual({ screen: { id: 'wall', name: 'Wall' }, otherScreens: [{ id: 'desk', name: 'Desk' }] });
  });
  it('keeps nothing from an answer without screens, and drops rows without an id', () => {
    expect(screenChoices({ ok: false })).toEqual({});
    expect(screenChoices({ otherScreens: [{ name: 'x' }, { id: 'desk' }] })).toEqual({ otherScreens: [{ id: 'desk', name: 'desk' }] });
  });
});

describe('a send to one screen of a device', () => {
  it('names the screen on the load, keeps the choices when it does not come on, and sends again to the one picked', async () => {
    const { result } = renderHook(() => useDispatch(), { wrapper });
    let ids;
    await act(async () => { ids = await result.current.dispatchToTarget({ targetIds: ['office'], mode: 'fork', play: 'plex:1', title: 'A film', screen: 'wall' }); });
    expect(url(DaysideAPI.mock.calls[0]).searchParams.get('screen')).toBe('wall');
    await waitFor(() => expect(result.current.dispatches.get(ids[0])).toMatchObject({
      status: 'failed', failedStep: 'power', screen: { id: 'wall', name: 'Wall' }, otherScreens: [{ id: 'desk', name: 'Desk' }],
    }));
    await act(async () => { await result.current.sendToScreen(ids[0], 'desk'); });
    const again = url(DaysideAPI.mock.calls.at(-1));
    expect(again.pathname).toBe('/api/v1/device/office/load');
    expect(again.searchParams.get('screen')).toBe('desk');
    expect(again.searchParams.get('play')).toBe('plex:1');
  });

  it('names no screen when none was picked', async () => {
    const { result } = renderHook(() => useDispatch(), { wrapper });
    await act(async () => { await result.current.dispatchToTarget({ targetIds: ['office'], mode: 'fork', play: 'plex:1' }); });
    expect(url(DaysideAPI.mock.calls[0]).searchParams.get('screen')).toBeNull();
  });
});
