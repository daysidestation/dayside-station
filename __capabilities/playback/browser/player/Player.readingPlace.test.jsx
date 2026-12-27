import React, { createRef } from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A page reader hands the Player its place in the document; the Player's handle gives it to the session
// bridge, which says the document is open and keeps its row at that page.
const state = vi.hoisted(() => ({ frame: null }));
vi.mock('./components/SinglePlayer.jsx', () => ({ SinglePlayer: props => { state.frame = props; return <div />; } }));
vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn().mockRejectedValue(new Error('offline')) }));
import Player from './Player.jsx';
import { createPlayerSessionBridge } from '../sessions/playerSessionBridge.js';
import { createPlayerSessionRegistry } from '../sessions/playerSessionRegistry.js';
import { createSessionSource } from '../sessions/SessionSource.js';

const article = { contentId: 'komga:book', page: 125, range: [125, 128] };
const place = { page: 125, pages: [125], pageCount: 128, range: [125, 128], zoom: 1, fit: 'page', layout: 'single' };
beforeEach(() => { state.frame = null; });
afterEach(cleanup);

describe('Player: a paged document', () => {
  it('opens the reader with the page and range it was given', async () => {
    render(<Player play={article} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe('komga:book'));
    expect(state.frame.page).toBe(125);
    expect(state.frame.range).toEqual([125, 128]);
  });

  it('publishes the reader\'s place, and the new one after a page turn', async () => {
    const player = createRef();
    render(<Player ref={player} play={article} clear={() => {}} />);
    await waitFor(() => expect(state.frame?.contentId).toBe('komga:book'));
    expect(player.current.getReading()).toBeNull();
    let now = place;
    act(() => state.frame.onRegisterMediaAccess({ getReading: () => now }));
    expect(player.current.getReading()).toEqual(place);

    const bridge = createPlayerSessionBridge({ getPlayerHandle: () => player.current, registry: createPlayerSessionRegistry(), pollMs: 60000 });
    bridge.start();
    const source = createSessionSource({ player: bridge.player, queueController: bridge.queueController, ownerId: 'screen', sessionId: 's-1' });
    expect(source.getSnapshot()).toMatchObject({ state: 'paused', queue: { items: [{ page: 125 }] } });
    now = { ...place, page: 126, pages: [126] };
    expect(source.getSnapshot().queue.items[0].page).toBe(126);

    act(() => state.frame.onRegisterMediaAccess({}));
    expect(source.getSnapshot().state).not.toBe('paused');
    bridge.stop();
  });
});
