import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';

vi.mock("../../../../__capabilities/playback/browser/player/Player.jsx", () => ({
  default: ({ play }) => <div data-testid="player-stub">Player: {play?.contentId ?? 'none'}</div>,
}));
import { wsService } from "../../../../frontend/src/services/WebSocketService.js";
vi.mock("../../../../frontend/src/lib/api.mjs", () => ({
  daysideApiResponse: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ devices: [], screens: [] }) })),
  DaysideAPI: vi.fn(async (path) => {
    if (path === 'api/v1/media/config') {
      return { browse: [], searchScopes: [{ label: 'All', key: 'all', params: 'take=50' }] };
    }
    if (path === 'api/v1/device/config') {
      return { devices: {} };
    }
    return {};
  }),
}));

import LibraryApp from "./LibraryApp.jsx";
import { createLocalSessionController } from "./session/LocalSessionController.js";
import { readPersistedSession, writePersistedSession } from "./session/persistence.js";

describe('LibraryApp', () => {
  beforeEach(() => {
    localStorage.clear();
    // Exercise real subscription synchronization against a socket that never leaves this test.
    wsService.ws = { readyState: WebSocket.OPEN, send: vi.fn() };
    wsService.connected = true;
  });
  afterEach(() => {
    cleanup();
    wsService.connected = false;
    wsService.ws = null;
  });

  it('subscribes to exact topics through identification, reconnection and unmount', async () => {
    const frames = () => wsService.ws.send.mock.calls.map(([raw]) => JSON.parse(raw));
    const subscriptions = () => frames().filter(frame => frame.action === 'subscribe').flatMap(frame => frame.topics);
    const view = render(<LibraryApp />);
    const identify = frames().find(frame => frame.type === 'identify');
    expect(identify?.clientId).toBeTruthy();
    await act(async () => wsService._dispatch({ ...identify, type: 'identify_ack', ok: true }));
    const expected = ['playback_state', 'client-ack:' + identify.clientId, 'client-control:' + identify.clientId];
    expect(subscriptions()).toEqual(expect.arrayContaining(expected));
    expect(subscriptions()).not.toContain('*');
    wsService.ws.send.mockClear();
    wsService._syncSubscriptions({ reassert: true });
    expect(subscriptions()).toEqual(expect.arrayContaining(expected));
    expect(subscriptions()).not.toContain('*');
    view.unmount();
    expect(wsService.getStatus().subscriberCount).toBe(0);
  });

  it('reports a queue edit through the one outcome tray, with Undo outside the mini-player controls', async () => {
    const controller = createLocalSessionController({ clientId: 'notice-layout' });
    controller.queue.playNow({ contentId: 'plex:movie', title: 'Movie', format: 'video' });
    controller.queue.add({ contentId: 'plex:next', title: 'Next', format: 'video' });
    writePersistedSession(controller.getSnapshot());
    render(<LibraryApp />);
    fireEvent.click(screen.getByTestId('mini-player-open-nowplaying'));
    expect(screen.getByTestId('now-playing-view')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('queue-clear'));
    const tray = await screen.findByTestId('dispatch-tray');
    expect(tray).toHaveTextContent('Cleared the queue here');
    const undo = screen.getByTestId('item-action-undo');
    expect(tray.contains(undo)).toBe(true);
    expect(screen.queryByTestId('media-mini-player')?.contains(undo) ?? false).toBe(false);
    expect(undo).toBeEnabled();
    expect(screen.getByTestId('media-outcome-announcer')).toHaveTextContent('Cleared the queue here');
  });

  it('opening something to read leaves what plays here playing, and its bar is there after Back', async () => {
    window.history.replaceState(null, '', '/library');
    const controller = createLocalSessionController({ clientId: 'reading' });
    controller.queue.playNow({ contentId: 'plex:song', title: 'Song', format: 'audio' });
    writePersistedSession(controller.getSnapshot());
    render(<LibraryApp />);
    const go = async (move) => act(async () => { move(); window.dispatchEvent(new PopStateEvent('popstate')); });
    const button = () => screen.getByTestId('media-mini-player').querySelector('[aria-label^="Pause"], [aria-label^="Play"], [aria-label^="Resume"]');
    const bar = () => button().getAttribute('aria-label');
    if (!screen.queryByTestId('player-stub')) await act(async () => { fireEvent.click(button()); });
    const player = screen.getByTestId('player-stub');
    const before = bar();
    await go(() => window.history.pushState(null, '', '/library/read/komga/1'));
    // The same player goes on: neither stopped nor started again.
    expect(screen.getByTestId('player-stub')).toBe(player);
    expect(readPersistedSession().snapshot.currentItem.contentId).toBe('plex:song');
    await go(() => window.history.replaceState(null, '', '/library'));
    expect(screen.getByTestId('home-view')).toBeInTheDocument();
    expect(screen.getByTestId('player-stub')).toBe(player);
    expect(bar()).toBe(before);
  });

  it('renders the shell inside the provider stack', () => {
    render(<LibraryApp />);
    expect(screen.getByTestId('media-dock')).toBeInTheDocument();
    expect(screen.getByTestId('media-canvas')).toBeInTheDocument();
  });

  it('mounts no Mantine notification root: feedback goes through the outcome tray', () => {
    render(<LibraryApp />);
    expect(document.querySelector('[class*="mantine-Notification"]')).toBeNull();
    expect(screen.getByTestId('media-outcome-anchor')).toBeInTheDocument();
  });

  it('removes the legacy local recents key on mount', () => {
    localStorage.setItem('media-app.recents', '["plex:legacy-only"]');
    localStorage.setItem('media-app.test-unrelated', 'preserve');

    render(<LibraryApp />);

    expect(localStorage.getItem('media-app.recents')).toBeNull();
    expect(localStorage.getItem('media-app.test-unrelated')).toBe('preserve');
  });
});
