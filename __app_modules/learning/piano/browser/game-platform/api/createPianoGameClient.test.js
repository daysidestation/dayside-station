// @vitest-environment dayside-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...args) => api(...args) }));

const { createPianoGameClient } = await import('./createPianoGameClient.js');

afterEach(() => { api.mockReset(); vi.unstubAllGlobals(); });

describe('createPianoGameClient: the resume contract', () => {
  const client = createPianoGameClient('tiles-2048', { logger: { warn: vi.fn() } });

  it('reads the resumable game, and tells "none" from "could not ask"', async () => {
    api.mockResolvedValueOnce({ window_days: 3, game: null });
    expect(await client.fetchResumable('kid one')).toEqual({ window_days: 3, game: null });
    expect(api).toHaveBeenLastCalledWith('api/v1/piano-games/tiles-2048/users/kid%20one/resumable');
    api.mockRejectedValueOnce(new Error('offline'));
    expect(await client.fetchResumable('kid')).toBeNull();
    api.mockResolvedValueOnce({ unexpected: true });
    expect(await client.fetchResumable('kid')).toBeNull();
  });

  it('posts progress, and beacons it on the way out of the page', async () => {
    api.mockResolvedValueOnce({ saved: true });
    await client.saveProgress({ game_id: 'g' });
    expect(api).toHaveBeenLastCalledWith('api/v1/piano-games/tiles-2048/progress', { game_id: 'g' }, 'POST');
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal('navigator', { sendBeacon });
    expect(client.beaconProgress({ game_id: 'g' })).toBe(true);
    expect(sendBeacon.mock.calls[0][0]).toBe('/api/v1/piano-games/tiles-2048/progress');
    vi.stubGlobal('navigator', {});
    expect(client.beaconProgress({ game_id: 'g' })).toBe(false);
  });
});
