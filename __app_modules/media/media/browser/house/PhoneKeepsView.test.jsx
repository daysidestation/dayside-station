// What is on a phone: the install in use first, earlier installs after it
// (the ones still holding something listed, the idle ones counted), and the
// states with nothing to list.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const apiMock = vi.fn();
const nav = { pop: vi.fn(), push: vi.fn(), backDestination: 'Devices' };
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...args) => apiMock(...args) }));
vi.mock("../fleet/useDevices.js", () => ({
  useDevices: () => ({ devices: [{ id: 'phone', name: 'Phone', type: 'phone', content_control: { provider: 'phone-inbox' } }], loading: false, error: null, refresh: () => {} }),
}));
vi.mock("../shell/NavProvider.jsx", () => ({ useNav: () => nav }));
vi.mock("../logging/mediaLog.js", () => {
  const log = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: log, mediaLog: log };
});

import { PhoneKeepsProvider } from '../cast/usePhoneKeeps.jsx';
import { DispatchContext } from '../cast/DispatchProvider.jsx';
import { PhoneKeepsView } from './PhoneKeepsView.jsx';

const wrap = () => render(
  <MantineProvider>
    <DispatchContext.Provider value={null}><PhoneKeepsProvider><PhoneKeepsView deviceId="phone" /></PhoneKeepsProvider></DispatchContext.Provider>
  </MantineProvider>,
);
const view = (over = {}) => ({ ok: true, installs: [], waiting: [], received: [], refused: [], kept: {}, ...over });

beforeEach(() => { vi.clearAllMocks(); });

describe('PhoneKeepsView', () => {
  it('leads with the install in use, lists what earlier installs still hold and counts the idle ones', async () => {
    apiMock.mockResolvedValue(view({
      installs: [
        { installId: 'now', model: 'SM-S921U', current: true, live: true, lastPollAt: new Date().toISOString() },
        { installId: 'old', model: 'SM-S921U', lastPollAt: '2026-12-15T20:32:34.000Z' },
        { installId: 'idle1', model: 'SM-S921U', lastPollAt: '2026-12-17T02:30:07.000Z' },
        { installId: 'idle2', model: 'SM-S921U', lastPollAt: '2026-12-17T02:52:09.000Z' },
      ],
      kept: { now: { items: [] }, old: { items: [{ contentId: 'plex:618954', title: 'Songs & Story', state: 'ready', bytes: 47512894 }] } },
    }));
    wrap();
    await waitFor(() => expect(screen.getAllByTestId('phone-keeps-item')).toHaveLength(1));
    expect(screen.getByTestId('phone-keeps-view')).toHaveTextContent('Connected now');
    expect(screen.getByTestId('phone-keeps-view')).toHaveTextContent('Nothing kept.');
    expect(screen.getAllByTestId('phone-keeps-install')).toHaveLength(2);
    expect(screen.getByTestId('phone-keeps-idle')).toHaveTextContent(/^2 more installs, last seen .+, kept nothing\.$/);
    fireEvent.click(within(screen.getByTestId('phone-keeps-item')).getByRole('button', { name: 'Songs & Story' }));
    expect(nav.push).toHaveBeenCalledWith('detail', { contentId: 'plex:618954' });
    fireEvent.click(screen.getByTestId('phone-keeps-remove'));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('api/v1/device/phone/unkeep', expect.objectContaining({ contentId: 'plex:618954', installId: 'old' }), 'POST'));
  });

  it('says a phone has not been seen, with a way to check again', async () => {
    apiMock.mockResolvedValue(view());
    wrap();
    expect(await screen.findByTestId('phone-keeps-none')).toHaveTextContent('Phone has not been seen yet.');
    const before = apiMock.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(apiMock.mock.calls.length).toBeGreaterThan(before));
  });

  it('shows what it is waiting for while the first answer is out', () => {
    apiMock.mockReturnValue(new Promise(() => {}));
    wrap();
    expect(screen.getByTestId('phone-keeps-loading')).toHaveTextContent('Asking home what Phone keeps…');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('says how to keep something and opens the library areas that hold music and books', async () => {
    apiMock.mockImplementation(async (path) => (path === 'api/v1/media/config'
      ? { searchScopes: [
        { key: 'video', label: 'Video', icon: 'video', params: 'source=plex&mediaType=video' },
        { key: 'music', label: 'Music', icon: 'music', params: 'source=plex&plex.libraryId=5' },
      ] }
      : view()));
    wrap();
    expect(await screen.findByTestId('phone-keeps-area-music')).toHaveTextContent('Music');
    expect(screen.queryByTestId('phone-keeps-area-video')).toBeNull();
    expect(screen.getByTestId('phone-keeps-how')).toHaveTextContent('choose Keep on Phone');
    fireEvent.click(screen.getByTestId('phone-keeps-area-music'));
    expect(nav.push).toHaveBeenCalledWith('browse', { path: 'plex/library/sections/5/all', label: 'Music' });
    fireEvent.click(screen.getByTestId('phone-keeps-browse'));
    expect(nav.push).toHaveBeenCalledWith('browse', {});
  });
});
