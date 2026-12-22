import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataServicePianoGameRepository } from './DataServicePianoGameRepository.mjs';

const scratch = [];
afterEach(() => { for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

function setup(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-games-'));
  scratch.push(root);
  const dataService = {
    user: { resolveDir: (rel, user) => path.join(root, 'users', user, rel), read: () => null, write: () => true },
    household: { resolveDir: (rel) => path.join(root, 'household', rel), write: () => true },
  };
  const put = (rel, text) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  return { repository: new DataServicePianoGameRepository({ dataService, configService: {}, ...extra }), put, root };
}

const WEEK = { fromMs: Date.parse('2026-11-02T12:00:00Z'), toMs: Date.parse('2026-11-09T12:00:00Z') };
const listed = async (repository, game, ids) => (await repository.readGames(game, ids, WEEK)).games;
const unread = async (repository, game, ids, window = WEEK) => (await repository.readGames(game, ids, window)).unread;

describe('DataServicePianoGameRepository.readGames: games', () => {
  it('reads per-user records and the household archive, filtered to the asked players', async () => {
    const { repository, put } = setup();
    put('users/kidB/apps/checkers/games/1.yml', 'result: win\nlevel: 4\ncompleted: true\nplayed_on: "2026-11-03"\ncreated_at: "2026-11-03T18:00:00Z"\nmoves: [1, 2]\n');
    put('household/gaming/log/checkers/2026-11-04/kidB-2.yml', 'result: loss\nlevel: 5\ncompleted: true\nuser_id: kidB\narchived_at: "2026-11-04T18:00:00Z"\n');
    put('household/gaming/log/checkers/2026-11-04/kidC-3.yml', 'result: win\nlevel: 1\ncompleted: true\nuser_id: kidC\n');
    put('household/gaming/log/checkers/2026-11-04/torn.yml', 'result: [unclosed\n');
    const out = await listed(repository, 'checkers', ['kidB']);
    expect(out).toHaveLength(2);
    expect(out).toContainEqual({
      gameId: 'checkers', userId: 'kidB', result: 'win', completed: true, endedBy: null, level: 4, score: null, ranked: true, help: null, hints: 0,
      atMs: Date.parse('2026-11-03T18:00:00Z'), playedOn: '2026-11-03',
    });
    expect(out).toContainEqual(expect.objectContaining({ result: 'loss', level: 5, playedOn: '2026-11-04' }));
  });

  it('takes the chess opponent level from opponent.level and reads the pianochess archive too', async () => {
    const { repository, put } = setup();
    put('household/gaming/log/chess/2026-11-03/kidB_level5.yml', 'user_id: kidB\nresult: win\ncompleted: true\nended_by: game_over\nended_at: "2026-11-03T21:43:14Z"\nopponent:\n  level: 5\n  position: 6\n');
    put('household/gaming/log/pianochess/2026-08-24/kidB_level0.yml', 'user_id: kidB\nresult: null\ncompleted: false\nended_by: left\nopponent:\n  level: 0\n');
    const out = await listed(repository, 'chess', ['kidB']);
    expect(out.map((g) => [g.level, g.result, g.endedBy])).toEqual(expect.arrayContaining([[5, 'win', 'game_over'], [0, null, 'left']]));
  });

  it('carries the hints of a game; none said, or no whole number, is none', async () => {
    const { repository, put } = setup();
    ['hints: 4\n', '', 'hints: -1\n', 'hints: some\n'].forEach((line, i) => put(`users/kid-a/apps/checkers/games/${i}.yml`, `result: win\ncompleted: true\n${line}created_at: "2026-11-04T18:00:00Z"\n`));
    expect((await listed(repository, 'checkers', ['kid-a'])).map((g) => g.hints)).toEqual([4, 0, 0, 0]);
  });

  it('carries the score of a finished 2048 game', async () => {
    const { repository, put } = setup();
    put('users/kid-a/apps/tiles-2048/games/1762279200000.yml', 'game_id: g1\nresult: loss\nlevel: beginner\ncompleted: true\nscore: 3400\nuser_id: kid-a\ncreated_at: "2025-11-04T18:00:00Z"\n');
    put('users/kid-a/apps/tiles-2048/games/1762279300000.yml', 'result: loss\ncompleted: true\nscore: many\n');
    put('users/kid-a/apps/tiles-2048/resume.yml', 'games:\n  - score: 9999\n');
    expect((await listed(repository, 'tiles-2048', ['kid-a'])).map((g) => [g.completed, g.score, g.level])).toEqual([[true, 3400, null], [true, null, null]]);
  });
});

describe('DataServicePianoGameRepository.readGames: unread', () => {
  it('says for an hour that it has only just started to read one of the folders', async () => {
    let at = Date.parse('2026-11-09T13:00:00Z');
    const { repository } = setup({ now: () => at });
    const fresh = async (...ids) => (await repository.readGames('checkers', ids, WEEK)).fresh;
    expect(await fresh('kid-a')).toBe(true);
    at += 3_600_000;
    expect(await fresh('kid-a')).toBe(false);
    expect(await fresh('kid-a', 'kid-b')).toBe(true);
  });

  const TORN = 'result: [unclosed\n';

  it('names the game files that may belong to the window and are not a readable game', async () => {
    const { repository, put } = setup();
    const inside = Date.parse('2026-11-04T18:00:00Z');
    const before = Date.parse('2026-10-20T18:00:00Z');
    put(`users/kid-a/apps/checkers/games/${inside}.yml`, TORN);
    put(`users/kid-a/apps/checkers/games/${before}.yml`, TORN);
    put('users/kid-a/apps/checkers/games/by-hand.yml', TORN); // no time in its name: it may be this week's
    put(`users/kid-a/apps/checkers/games/${inside + 1}.yml`, 'result: win\ncompleted: true\ncreated_at: "2026-11-04T18:00:00Z"\n');
    put('household/gaming/log/checkers/2026-11-09/kid-b-1.yml', ''); // cut to nothing
    put('household/gaming/log/checkers/2026-10-20/kid-b-2.yml', TORN);
    put('household/gaming/log/chess/2026-11-04/kid-b-3.yml', TORN);
    expect((await unread(repository, 'checkers', ['kid-a'])).sort()).toEqual([`${inside}.yml`, 'by-hand.yml', 'kid-b-1.yml'].sort());
    expect(await listed(repository, 'checkers', ['kid-a'])).toHaveLength(1);
  });

  it('a mended file is read again, and a failed read is never kept', async () => {
    const { repository, put } = setup();
    const rel = `users/kid-a/apps/checkers/games/${Date.parse('2026-11-04T18:00:00Z')}.yml`;
    put(rel, TORN);
    expect(await unread(repository, 'checkers', ['kid-a'])).toHaveLength(1);
    put(rel, 'result: win\ncompleted: true\nlevel: 2\ncreated_at: "2026-11-04T18:00:00Z"\n');
    expect(await unread(repository, 'checkers', ['kid-a'])).toEqual([]);
    expect(await listed(repository, 'checkers', ['kid-a'])).toHaveLength(1);

    const read = vi.spyOn(fs.promises, 'readFile').mockRejectedValue(Object.assign(new Error('EIO'), { code: 'EIO' }));
    const cold = new DataServicePianoGameRepository({ dataService: repository.dataService, configService: {} });
    expect(await unread(cold, 'checkers', ['kid-a'])).toHaveLength(1);
    read.mockRestore();
    expect(await unread(cold, 'checkers', ['kid-a'])).toEqual([]);
  });

  it('a game of the week cut off before the stamp its writer puts last is unread, however much of it reads', async () => {
    const { repository, put } = setup();
    const name = Date.parse('2026-11-04T18:00:00Z');
    const full = 'completed: true\nresult: win\nended_at: "2026-11-04T17:59:00Z"\nlevel: 5\nuser_id: kid-a\n';
    put(`users/kid-a/apps/checkers/games/${name}.yml`, full);
    put('household/gaming/log/checkers/2026-11-04/kid-a-1.yml', 'completed: true\nresult: win\n');
    put('household/gaming/log/checkers/2026-10-04/kid-a-2.yml', 'completed: true\nresult: win\n');
    expect((await unread(repository, 'checkers', ['kid-a'])).sort()).toEqual([`${name}.yml`, 'kid-a-1.yml']);
    put(`users/kid-a/apps/checkers/games/${name}.yml`, `${full}created_at: "2026-11-04T18:00:00Z"\n`);
    expect(await unread(repository, 'checkers', ['kid-a'])).toEqual(['kid-a-1.yml']);
  });

  it('names games of the week, or of the one before, that were there and have gone', async () => {
    const { repository, put, root } = setup();
    const game = (iso) => `completed: true\nresult: win\nlevel: 5\nuser_id: kid-a\ncreated_at: "${iso}"\n`;
    const own = `${Date.parse('2026-11-04T18:00:00Z')}.yml`;
    put(`users/kid-a/apps/checkers/games/${own}`, game('2026-11-04T18:00:00Z'));
    put(`users/kid-b/apps/checkers/games/${own}`, game('2026-11-04T18:00:00Z'));
    put('household/gaming/log/checkers/2026-11-04/kid-a-1.yml', game('2026-11-04T18:00:00Z'));
    put('household/gaming/log/checkers/2026-09-04/kid-a-0.yml', game('2026-09-04T18:00:00Z'));
    expect(await unread(repository, 'checkers', ['kid-a', 'kid-b'])).toEqual([]);
    // Asking about one player says nothing about another's folder.
    expect(await unread(repository, 'checkers', ['kid-a'])).toEqual([]);
    const next = { fromMs: WEEK.fromMs + 7 * 86_400_000, toMs: WEEK.toMs + 7 * 86_400_000 };
    expect(await unread(repository, 'checkers', ['kid-a'], next)).toEqual([]);
    fs.renameSync(path.join(root, 'users/kid-a/apps/checkers/games'), path.join(root, 'away-own'));
    expect(await unread(repository, 'checkers', ['kid-a'])).toEqual([own]);
    fs.renameSync(path.join(root, 'household/gaming/log/checkers'), path.join(root, 'away-archive'));
    expect((await unread(repository, 'checkers', ['kid-a'])).sort()).toEqual([own, 'kid-a-1.yml'].sort());
  });

  it('carries whether a game was ranked and the help it took; a record that says neither is ranked', async () => {
    const { repository, put } = setup();
    put('household/gaming/log/chess/2026-11-03/a.yml', 'user_id: kid-a\nranked: false\nhelp:\n  hints: 2\n  best_moves: 0\n');
    put('household/gaming/log/chess/2026-11-03/b.yml', 'user_id: kid-a\n');
    expect((await listed(repository, 'chess', ['kid-a'])).map((g) => [g.ranked, g.help])).toEqual([[false, { hints: 2, best_moves: 0 }], [true, null]]);
  });
});
