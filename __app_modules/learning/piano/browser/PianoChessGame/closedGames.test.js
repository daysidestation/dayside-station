import { describe, expect, it, vi } from 'vitest';
import { createClosedGames } from './closedGames.js';

function shelf({ quota = Infinity } = {}) {
  const kept = new Map();
  const logger = { warn: vi.fn() };
  const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { if (value.length > quota) throw new Error('quota'); kept.set(key, value); } };
  const games = createClosedGames({ userId: 'player-a', storage, logger });
  const finish = (id) => {
    games.note({ game_id: id, initial_fen: null, moves: [{ ply: 1, from: 'e2', to: 'e4', undone: false }] });
    games.noteResult({ game_id: id, result: 'win' });
  };
  const unsentResults = () => games.unsent().filter((entry) => entry.result).map((entry) => entry.result.game_id);
  return { games, logger, finish, unsentResults };
}
const ids = (from, to) => Array.from({ length: to - from + 1 }, (_, n) => `g${from + n}`);

describe('games that ended on this screen', () => {
  it('a result the ladder has not taken outlasts the twelve newest games, until it is taken', () => {
    const s = shelf();
    s.finish('g1');
    for (const id of ids(2, 30)) { s.finish(id); s.games.received(id); s.games.resultReceived(id); }
    expect(s.unsentResults()).toEqual(['g1']);
    s.games.resultReceived('g1');
    expect(s.games.unsent()).toEqual([]);
    expect(s.games.covers({ game_id: 'g1', moves: [] })).toBe(false);
  });

  it('keeps every result, oldest first, and the archives of the twelve newest only', () => {
    const s = shelf();
    ids(1, 40).forEach(s.finish);
    expect(s.unsentResults()).toEqual(ids(1, 40));
    expect(s.games.unsent().filter((entry) => entry.archive).map((entry) => entry.archive.game_id)).toEqual(ids(29, 40));
    expect(s.logger.warn).not.toHaveBeenCalled();
  });

  it('stops at a far higher number of results, and says which were lost', () => {
    const s = shelf();
    ids(1, 100).forEach((id) => s.games.noteResult({ game_id: id, result: 'win' }));
    expect(s.unsentResults()).toEqual(ids(1, 100));
    expect(s.logger.warn).not.toHaveBeenCalled();
    s.games.noteResult({ game_id: 'g101', result: 'win' });
    expect(s.unsentResults()).toEqual(ids(2, 101));
    expect(s.logger.warn).toHaveBeenCalledWith('chess.closed.results-dropped', { userId: 'player-a', gameIds: ['g1'] });
  });

  it('when the storage is full it lets the archives go and keeps every result, the newest too', () => {
    const s = shelf({ quota: 900 });
    ids(1, 8).forEach(s.finish);
    expect(s.unsentResults()).toEqual(ids(1, 8));
    expect(s.logger.warn).toHaveBeenCalledWith('chess.closed.archives-dropped', { userId: 'player-a', error: 'quota' });
    expect(s.logger.warn).not.toHaveBeenCalledWith('chess.closed.save-failed', expect.anything());
  });

  it('when not even the results fit, it says so and keeps what was there', () => {
    const s = shelf({ quota: 120 });
    s.games.noteResult({ game_id: 'g1', result: 'win' });
    ids(2, 9).forEach((id) => s.games.noteResult({ game_id: id, result: 'win' }));
    expect(s.unsentResults()[0]).toBe('g1');
    expect(s.logger.warn).toHaveBeenCalledWith('chess.closed.save-failed', { userId: 'player-a', error: 'quota' });
  });
});
