// @vitest-environment node
// A chess game archived tells the economy's Rewards Board (a win can be a gem).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { saveYaml } from '#system/utils/FileIO.mjs';
import { createChessArchiveStore } from './ChessArchiveStore.mjs';

describe('createChessArchiveStore', () => {
  it('writes the game under its day and tells the economy', () => {
    const writes = [];
    const dataService = { household: { write: (p, v) => { writes.push([p, v]); return true; } } };
    const onEvidenceChanged = vi.fn();
    const store = createChessArchiveStore({ dataService, onEvidenceChanged });
    expect(store.save({ played_on: '2026-11-04', result: 'win', completed: true, user_id: 'kid1' }, 'kid1')).toBe(true);
    expect(writes[0][0]).toContain('2026-11-04');
    expect(onEvidenceChanged).toHaveBeenCalledWith('chess.archive');
  });

  it('a hook that throws never fails the save', () => {
    const dataService = { household: { write: () => true } };
    const store = createChessArchiveStore({ dataService, onEvidenceChanged: () => { throw new Error('boom'); } });
    expect(store.save({ played_on: '2026-11-04' }, 'kid1')).toBe(true);
  });

  it('a finished game sent again is filed once; another game of the day, or the same one left before it ended, is not in the way', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-archive-'));
    try {
      const dataService = { household: {
        resolveDir: (rel) => path.join(root, rel),
        write: (rel, data) => { const file = path.join(root, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); saveYaml(file, data); return true; },
      } };
      const store = createChessArchiveStore({ dataService });
      const game = (id, at, more = {}) => ({ game_id: id, user_id: 'kid-a', played_on: '2026-11-04', started_at: at, ended_at: at, completed: true, ended_by: 'game_over', result: 'win', ...more });
      const files = () => fs.readdirSync(path.join(root, 'gaming/log/chess/2026-11-04'));
      expect(store.save(game('g1', '2026-11-04T18:00:00.000Z', { completed: false, ended_by: 'left', result: null }), 'kid-a')).toBe(true);
      expect(store.save(game('g1', '2026-11-04T18:20:00.000Z'), 'kid-a')).toBe(true);
      expect(files()).toHaveLength(2);
      expect(store.save(game('g1', '2026-11-04T18:20:00.000Z'), 'kid-a')).toBe(true);
      expect(files()).toHaveLength(2);
      expect(store.save(game('g2', '2026-11-04T19:00:00.000Z'), 'kid-a')).toBe(true);
      expect(files()).toHaveLength(3);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
