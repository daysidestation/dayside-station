import { describe, expect, it, vi } from 'vitest';
import { createClosedGames } from './closedGames.js';

function shelf() {
  const kept = new Map();
  const logger = { warn: vi.fn() };
  const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } };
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
    ids(1, 213).forEach((id) => s.games.noteResult({ game_id: id, result: 'win' }));
    expect(s.unsentResults()).toEqual(ids(2, 213));
    expect(s.logger.warn).toHaveBeenCalledWith('chess.closed.results-dropped', { userId: 'player-a', gameIds: ['g1'] });
  });
});
