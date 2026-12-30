// @vitest-environment dayside-dom
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn(), DaysideMediaPath: (p) => p }));
vi.mock('../../../../../frontend/src/lib/logging/Logger.js', () => ({ default: () => ({ child: () => ({ info() {}, debug() {}, warn() {}, error() {} }) }) }));

import { screenGameHost, closeCheck } from './screenGameHost.js';

const game = { system: 'gb', id: 'sample-game', savesHere: true };
const sent = { sendId: 'send-1', system: 'gb', gameId: 'sample-game', player: 'child-a', startedBy: 'adult-a', start: 'resume' };
const ask = (viewer, opened = game) => screenGameHost({ pageId: 'fleet:office-tv' }).identity.current({ viewer, game: opened });

describe('screenGameHost', () => {
  it('plays as the player the game was sent for, and only in the game that was sent', () => {
    expect(ask({ sent })).toBe('child-a');
    expect(ask({ sent }, { ...game, id: 'other-game' })).toBeNull();
    expect(ask({ sent }, { ...game, system: 'gbc' })).toBeNull();
    expect(ask({ sent: { ...sent, player: null } })).toBeNull();
    expect(ask({ sent: null })).toBeNull();
    expect(ask(null)).toBeNull();
  });

  it('never plays as the person signed in here, nor as a name in the address', () => {
    globalThis.history.replaceState(null, '', '/app/game/gb/sample-game-usa?player=child-b&user=child-b&device=den-tv');
    try {
      expect(ask({ userId: 'adult-a', sent: null })).toBeNull();
      expect(screenGameHost({ pageId: 'fleet:office-tv' }).deviceId).toBe('office-tv');
    } finally { globalThis.history.replaceState(null, '', '/'); }
  });

  it('plays as nobody a game that cannot be saved here', () => {
    expect(ask({ sent }, { ...game, savesHere: false })).toBeNull();
  });

  it('names the send only for the game that was sent', () => {
    const host = screenGameHost({ pageId: 'fleet:office-tv' });
    expect(host.sent({ viewer: { sent }, game })).toMatchObject({ sendId: 'send-1', start: 'resume' });
    expect(host.sent({ viewer: { sent }, game: { ...game, id: 'other-game' } })).toBeNull();
  });

  it('is this screen to the meter and to the server; a browser that is no named screen keeps its own id', () => {
    expect(screenGameHost({ pageId: 'fleet:office-tv' })).toMatchObject({ deviceId: 'office-tv', requestDevice: 'fleet:office-tv', surface: 'browser-emulator' });
    expect(screenGameHost({ pageId: 'browser:abc123' })).toMatchObject({ deviceId: 'browser-abc123', requestDevice: null });
  });

  it('leaves when the game has ended, not when the page is taken away', () => {
    const leave = vi.fn();
    const host = screenGameHost({ pageId: 'fleet:office-tv', leave });
    host.onLaunchEnded('unmounted');
    expect(leave).not.toHaveBeenCalled();
    host.onLaunchEnded('ended');
    expect(leave).toHaveBeenCalledTimes(1);
  });
});

describe('closeCheck', () => {
  it.each([['ok', true], ['skipped', true], ['deferred', true], ['error', false], [undefined, false]])('a save that ends as %s lets the screen go: %s', async (status, allow) => {
    expect(await closeCheck(() => async () => ({ status }))()).toEqual({ allow });
  });
  it('has nothing to wait for before a game runs, and stays when the save breaks', async () => {
    expect(await closeCheck(() => null)()).toEqual({ allow: true });
    await expect(closeCheck(() => async () => { throw new Error('broken'); })()).rejects.toThrow('broken');
  });
});
