import { describe, expect, it, vi } from 'vitest';
import { createLiveChessApi, newerSnapshot } from './liveChessApi.js';

const reply = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

describe('live chess api', () => {
  it('posts JSON and answers the game; a refusal still carries the board', async () => {
    const fetchImpl = vi.fn()
      .mockReturnValueOnce(reply(200, { game: { id: 'live-1' } }))
      .mockReturnValueOnce(reply(409, { error: 'not_your_turn', game: { id: 'live-1', revision: 3 } }));
    const api = createLiveChessApi(fetchImpl);
    expect(await api.move('live-1', { by: 'a', ply: 0, from: 'e2', to: 'e4' })).toMatchObject({ game: { id: 'live-1' }, error: null });
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/v1/piano-games/chess/live/live-1/move');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({ from: 'e2' });
    expect(await api.move('live-1', {})).toMatchObject({ error: 'not_your_turn', status: 409, game: { revision: 3 } });
  });

  it('never throws on a network failure', async () => {
    const api = createLiveChessApi(() => Promise.reject(new Error('offline')));
    expect(await api.list()).toMatchObject({ error: 'network', game: null });
  });

  it('keeps the newer snapshot of a game; a re-hosted game wins on its creation time', () => {
    const a = { id: 'x', createdAt: '1', revision: 5 };
    expect(newerSnapshot(a, { id: 'x', createdAt: '1', revision: 4 })).toBe(a);
    expect(newerSnapshot(a, { id: 'x', createdAt: '1', revision: 6 }).revision).toBe(6);
    expect(newerSnapshot(a, { id: 'x', createdAt: '2', revision: 1 }).revision).toBe(1);
  });
});
