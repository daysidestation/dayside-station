// A search opened for one device lasts through a page opened from its results, and ends anywhere else.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock("../../../../../__capabilities/playback/browser/player/Player.jsx", () => ({ default: () => null }));
vi.mock('@/lib/ui/useCompactViewport.js', () => ({ useCompactViewport: () => true }));
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({
  normalizeImageUrl: (url) => url,
  daysideApiResponse: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ devices: [], screens: [] }) })),
  DaysideAPI: vi.fn(async (path) => {
    if (path === 'api/v1/media/config') return { browse: [], searchScopes: [{ label: 'All', key: 'all', params: 'take=50' }] };
    if (path.includes('carry-on')) return { items: [{ contentId: 'plex:1', title: 'Arrival', type: 'movie', kind: 'item' }] };
    return path === 'api/v1/device/config' ? { devices: {} } : {};
  }),
}));
let launcher; let nav; let pick;
vi.mock('./Canvas.jsx', async () => {
  const { useSearchLauncher } = await import('./SearchLauncherContext.js');
  const { useNav } = await import('./NavProvider.jsx');
  const { usePickFor } = await import('../search/pickFor.js');
  return { Canvas: () => { launcher = useSearchLauncher(); nav = useNav(); pick = usePickFor(); return <button type="button" data-testid="magnifier">find</button>; } };
});
import { wsService } from "../../../../../frontend/src/services/WebSocketService.js";
import LibraryApp from "../LibraryApp.jsx";

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('media-app.first-use-done', 'done');
  window.history.replaceState(null, '', '/media?view=fleet');
  wsService.ws = { readyState: WebSocket.OPEN, send: vi.fn() };
  wsService.connected = true;
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function rects() {
    return this.closest('.media-search-bar') ? [] : [{}];
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); wsService.connected = false; wsService.ws = null; });

const once = () => screen.queryByTestId('search-destination-once');
async function openForDen() {
  render(<LibraryApp />);
  await act(async () => { launcher.openSearchFor({ deviceId: 'den-tv', name: 'Den TV', returnFocusRef: { get current() { return screen.queryByTestId('magnifier'); } } }); });
  expect(within(await screen.findByTestId('search-mode')).getByTestId('search-pick-for')).toHaveTextContent('Pick for Den TV');
}

async function openArrival() {
  const row = await screen.findByTestId('search-mode-continue-plex:1');
  await act(async () => { fireEvent.click(row); });
  expect(nav.view).toBe('detail');
  expect(screen.queryByTestId('search-mode')).toBeNull();
}

describe('a search opened for one device', () => {
  it('closing it ends the pick, gives focus back, and changes no lasting choice', async () => {
    await openForDen();
    expect(once()).toHaveTextContent('Den TV');
    await act(async () => { fireEvent.click(screen.getByTestId('search-mode-close')); });
    expect(once()).toBeNull();
    expect(screen.getByTestId('magnifier')).toHaveFocus();
    expect(localStorage.getItem('media-app.cast-target')).not.toContain('den-tv');
  });

  it('a film page opened from it still plays there, and Back comes back to the same search', async () => {
    await openForDen();
    await openArrival();
    expect(once()).toHaveTextContent('Den TV');
    await act(async () => { nav.pop(); });
    await waitFor(() => expect(nav.view).toBe('fleet'));
    expect(within(await screen.findByTestId('search-mode')).getByTestId('search-pick-for')).toBeInTheDocument();
  });

  it('an answer that comes late ends its own pick, never a newer one', async () => {
    await openForDen();
    const first = pick;
    await act(async () => { launcher.openSearchFor({ deviceId: 'hall-tv', name: 'Hall TV' }); });
    await act(async () => { first.clear(); });
    expect(once()).toHaveTextContent('Hall TV');
    await act(async () => { pick.clear(); });
    expect(once()).toBeNull();
  });

  it('going to another page ends it', async () => {
    await openForDen();
    await openArrival();
    await act(async () => { nav.goToArea('history'); });
    expect(once()).toBeNull();
  });
});
