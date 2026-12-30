// On a phone the bottom bar's Search is the one way into search, and
// everything that opened or returned to search uses that button.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock("../../../../../__capabilities/playback/browser/player/Player.jsx", () => ({ default: () => null }));
vi.mock('@/lib/ui/useCompactViewport.js', () => ({ useCompactViewport: () => true }));
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({
  daysideApiResponse: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ devices: [], screens: [] }) })),
  DaysideAPI: vi.fn(async (path) => {
    if (path === 'api/v1/media/config') return { browse: [], searchScopes: [{ label: 'All', key: 'all', params: 'take=50' }] };
    if (path === 'api/v1/device/config') return { devices: {} };
    return {};
  }),
}));
import { wsService } from "../../../../../frontend/src/services/WebSocketService.js";
import LibraryApp from "../LibraryApp.jsx";

const searchButton = () => screen.getByTestId('app-tab-search');

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('media-app.first-use-done', 'done');
  wsService.ws = { readyState: WebSocket.OPEN, send: vi.fn() };
  wsService.connected = true;
  // The phone stylesheet hides the header's search box; everything else is laid out.
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function rects() {
    return this.closest('.media-search-bar') ? [] : [{}];
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  wsService.connected = false;
  wsService.ws = null;
});

describe('search on a phone', () => {
  it('has one entry: the Search button in the bottom bar, none in the header', async () => {
    render(<LibraryApp />);
    const entries = screen.getAllByRole('button').filter((button) => /search/i.test(button.textContent));
    expect(entries).toEqual([searchButton()]);
    fireEvent.click(searchButton());
    expect(await screen.findByTestId('search-mode')).toBeInTheDocument();
  });

  it('the / key opens it, and closing gives focus to the Search button', async () => {
    render(<LibraryApp />);
    fireEvent.keyDown(document.body, { key: '/' });
    expect(await screen.findByTestId('search-mode')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Close search' })); });
    await waitFor(() => expect(screen.queryByTestId('search-mode')).toBeNull());
    expect(searchButton()).toHaveFocus();
  });
});
