import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { expect, it, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { PianoBoardGameDayService, emptyBoardGameDay } from '../../application/game-platform/PianoBoardGameDayService.mjs';
import { PianoGamesContainer } from '../../application/game-platform/PianoGamesContainer.mjs';
import { DataServicePianoGameRepository } from './DataServicePianoGameRepository.mjs';

function fixture(onTestFinished) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-game-records-'));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const configService = {
    getDataDir: () => root,
    getHouseholdAppConfig: () => ({}),
    getHouseholdPath: relative => path.join(root, 'household', relative),
  };
  const dataService = new DataService({ configService });
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1700000000000);
  onTestFinished(() => clock.mockRestore());
  return { dataService, configService, clock };
}

it('keeps the first filenames and all fields when games share a millisecond', async ({ onTestFinished }) => {
  const { dataService, configService } = fixture(onTestFinished);
  const repo = new DataServicePianoGameRepository({ dataService, configService });
  const user = 'sample-player';
  const day = '2026-11-04';
  const first = { game_id: 'one', user_id: user, played_on: day, result: 'win', extra: { retained: true } };
  const second = { ...first, game_id: 'two', result: 'loss' };
  const own = dataService.user.resolveDir('apps/checkers/games', user);
  const archive = dataService.household.resolveDir('gaming/log/checkers/' + day);
  expect(await repo.saveRecord('checkers', user, first)).toBe(true);
  expect(await repo.saveArchive('checkers', user, first)).toBe(true);
  expect(await repo.saveRecord('checkers', user, second)).toBe(true);
  expect(await repo.saveArchive('checkers', user, second)).toBe(true);
  for (const [dir, name, stamp] of [[own, '1700000000000.yml', 'created_at'],
    [archive, user + '-1700000000000.yml', 'archived_at']]) {
    const files = fs.readdirSync(dir);
    expect(files.sort()).toEqual([name.replace('.yml', '.1.yml'), name]);
    const read = file => yaml.load(fs.readFileSync(path.join(dir, file), 'utf8'));
    expect(read(name)).toMatchObject({ ...first, [stamp]: expect.any(String) });
    expect(read(files.find(file => file !== name))).toMatchObject({ ...second, [stamp]: expect.any(String) });
  }
  const { games, unread } = await repo.readGames('checkers', [user], {
    fromMs: Date.parse(day), toMs: Date.parse('2026-11-05'),
  });
  expect(games.map(game => game.result).sort()).toEqual(['loss', 'loss', 'win', 'win']);
  expect(unread).toEqual([]);
});

it('never replaces an occupied game filename even when its YAML cannot be read', async ({ onTestFinished }) => {
  const { dataService, configService } = fixture(onTestFinished);
  const repo = new DataServicePianoGameRepository({ dataService, configService });
  const file = dataService.user.resolvePath('apps/checkers/games/1700000000000.yml', 'sample');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const original = 'moves: [unfinished\n';
  fs.writeFileSync(file, original);
  expect(await repo.saveRecord('checkers', 'sample', { game_id: 'next' })).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toBe(original);
  expect(fs.readdirSync(path.dirname(file))).toHaveLength(2);
});

it('attributes a damaged collision archive only to the named player', async ({ onTestFinished }) => {
  const { dataService, configService } = fixture(onTestFinished);
  const repo = new DataServicePianoGameRepository({ dataService, configService });
  const day = '2026-11-04';
  const player = 'sample-player';
  const record = { played_on: day, user_id: player, result: 'win' };
  await repo.saveArchive('checkers', player, record);
  await repo.saveArchive('checkers', player, record);
  const file = dataService.household.resolvePath('gaming/log/checkers/' + day + '/' + player + '-1700000000000.1.yml');
  fs.writeFileSync(file, 'broken: [');
  const result = await repo.readGames('checkers', [player, 'other'], {
    fromMs: Date.parse(day), toMs: Date.parse('2026-11-05'),
  });
  expect(result.unreadOf).toEqual([player]);
});

it('replays a game once per destination, including after a fresh repository starts', async ({ onTestFinished }) => {
  const { dataService, configService, clock } = fixture(onTestFinished);
  const onEvidenceChanged = vi.fn();
  const make = () => new DataServicePianoGameRepository({ dataService, configService, onEvidenceChanged });
  const record = { game_id: 'match-1', user_id: 'sample', played_on: '2026-11-04', completed: true, result: 'win' };
  const own = dataService.user.resolveDir('apps/checkers/games', 'sample');
  const archive = dataService.household.resolveDir('gaming/log/checkers/2026-11-04');
  const first = make();
  expect(await first.saveRecord('checkers', 'sample', record)).toBe(true);
  expect(await first.saveArchive('checkers', 'sample', record)).toBe(true);
  clock.mockReturnValue(1700000000001);
  const restarted = make();
  expect(await restarted.saveRecord('checkers', 'sample', { ...record })).toBe(true);
  expect(await restarted.saveArchive('checkers', 'sample', { ...record })).toBe(true);
  expect(fs.readdirSync(own)).toEqual(['1700000000000.yml']);
  expect(fs.readdirSync(archive)).toEqual(['sample-1700000000000.yml']);
  expect(onEvidenceChanged).toHaveBeenCalledTimes(2);
  const { games } = await restarted.readGames('checkers', ['sample'], {
    fromMs: Date.parse('2026-11-04'), toMs: Date.parse('2026-11-05'),
  });
  expect(games).toHaveLength(2);
});

it('does not award a replay twice or report a failed write as saved', async ({ onTestFinished }) => {
  const { dataService, configService } = fixture(onTestFinished);
  const onEvidenceChanged = vi.fn();
  const repository = new DataServicePianoGameRepository({ dataService, configService, onEvidenceChanged });
  const boardGameDayService = { record: vi.fn() };
  const container = new PianoGamesContainer({ games: { 'tiles-2048': { solo: true } }, repository, boardGameDayService });
  const game = { game_id: 'run-1', completed: true, result: 'win', moves: ['left'] };
  expect((await container.recordGame('tiles-2048', 'sample', game)).saved).toBe(true);
  expect((await container.recordGame('tiles-2048', 'sample', game)).saved).toBe(true);
  expect(boardGameDayService.record).toHaveBeenCalledTimes(1);
  const blocked = dataService.user.resolveDir('apps/tiles-2048/games', 'blocked');
  fs.mkdirSync(path.dirname(blocked), { recursive: true });
  fs.writeFileSync(blocked, 'not a directory');
  expect(await container.recordGame('tiles-2048', 'blocked', game)).toEqual({ saved: false, ladder: null });
  expect(onEvidenceChanged).toHaveBeenCalledTimes(1);
  expect(boardGameDayService.record).toHaveBeenCalledTimes(1);
});

it('stops after repeated filename conflicts and leaves every occupied file intact', async ({ onTestFinished }) => {
  const { dataService, configService } = fixture(onTestFinished);
  const onEvidenceChanged = vi.fn();
  const repository = new DataServicePianoGameRepository({ dataService, configService, onEvidenceChanged });
  const dir = dataService.household.resolveDir('gaming/log/checkers/2026-11-04');
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 100; i++) {
    fs.writeFileSync(path.join(dir, `sample-1700000000000${i ? '.' + i : ''}.yml`), 'previous: true\n');
  }
  expect(await repository.saveArchive('checkers', 'sample', { played_on: '2026-11-04', game_id: 'new' })).toBe(false);
  expect(fs.readdirSync(dir)).toHaveLength(100);
  for (const file of fs.readdirSync(dir)) {
    expect(fs.readFileSync(path.join(dir, file), 'utf8')).toBe('previous: true\n');
  }
  expect(onEvidenceChanged).not.toHaveBeenCalled();
});

it('yields to the event loop on a cold lookup and serializes concurrent retries', async ({ onTestFinished }) => {
  const options = fixture(onTestFinished);
  const first = new DataServicePianoGameRepository(options);
  await first.saveRecord('checkers', 'sample', { game_id: 'old', moves: Array(80).fill('left') });
  const cold = new DataServicePianoGameRepository(options);
  const dir = options.dataService.user.resolveDir('apps/checkers/games', 'sample');
  const synchronous = vi.spyOn(fs, 'readFileSync');
  onTestFinished(() => synchronous.mockRestore());
  const onReplay = vi.fn();
  const save = () => cold.saveRecord('checkers', 'sample', { game_id: 'new' }, { onReplay });
  let yielded = false;
  setImmediate(() => { yielded = true; });
  expect(await Promise.all([save(), save()])).toEqual([true, true]);
  expect(yielded).toBe(true);
  expect(synchronous.mock.calls.filter(([file]) => String(file).startsWith(dir))).toHaveLength(0);
  expect(onReplay).toHaveBeenCalledTimes(1);
  expect(fs.readdirSync(dir)).toHaveLength(2);
});

it('refuses a cold write after an I/O failure and retries the lookup next time', async ({ onTestFinished }) => {
  const options = fixture(onTestFinished);
  const first = new DataServicePianoGameRepository(options);
  await first.saveRecord('checkers', 'sample', { game_id: 'old' });
  const cold = new DataServicePianoGameRepository(options);
  const dir = options.dataService.user.resolveDir('apps/checkers/games', 'sample');
  const read = vi.spyOn(fs.promises, 'readFile').mockRejectedValueOnce(Object.assign(new Error('io'), { code: 'EIO' }));
  onTestFinished(() => read.mockRestore());
  const save = () => cold.saveRecord('checkers', 'sample', { game_id: 'new' });
  expect(await save()).toBe(false);
  expect(fs.readdirSync(dir)).toHaveLength(1);
  expect(await save()).toBe(true);
  expect(fs.readdirSync(dir)).toHaveLength(2);
});

function playback(onTestFinished) {
  const options = fixture(onTestFinished);
  const days = new Map();
  let now = Date.parse('2026-10-01T10:00:00Z');
  const boardGameDayService = new PianoBoardGameDayService({
    store: {
      loadDay: date => structuredClone(days.get(date) || emptyBoardGameDay(date)),
      saveDay: day => days.set(day.studyDate, day),
    },
    timezone: 'UTC', now: () => now,
  });
  const games = {
    checkers: { opponents: [{ name: 'First' }, { name: 'Second' }], promotion: { winsRequired: 2 } },
    'tiles-2048': { solo: true, resumable: true },
  };
  const rungLog = { note: vi.fn() };
  const restart = () => {
    const repository = new DataServicePianoGameRepository(options);
    return { repository, container: new PianoGamesContainer({ games, boardGameDayService, repository, rungLog }) };
  };
  return { ...restart(), ...options, restart, boardGameDayService, rungLog, nextDay: () => { now += 86400000; } };
}

const victory = { game_id: 'win-1', result: 'win', completed: true, level: 1 };

it('repairs a failed ladder write from the stored result once even after promotion or a restart', async ({ onTestFinished }) => {
  const f = playback(onTestFinished);
  f.dataService.user.write('apps/checkers/ladder', { unlocked_through: 1, series: ['win'], extra: 'keep' }, 'sample');
  vi.spyOn(f.repository, 'writeProgress').mockResolvedValueOnce(false);
  expect((await f.container.recordGame('checkers', 'sample', victory)).saved).toBe(false);
  expect(f.rungLog.note).not.toHaveBeenCalled();
  const retry = () => f.restart().container.recordGame('checkers', 'sample', { ...victory, result: 'loss' });
  expect((await retry()).ladder).toMatchObject({ unlocked_through: 2, wins: 0, series: [] });
  expect((await retry()).ladder).toMatchObject({ unlocked_through: 2, wins: 0, series: [] });
  expect(f.dataService.user.read('apps/checkers/ladder', 'sample')).toMatchObject({ extra: 'keep' });
  expect(f.rungLog.note).toHaveBeenCalledTimes(1);
  expect(f.boardGameDayService.current('sample').completedGames).toBe(1);
  f.nextDay();
  await retry();
  expect(f.boardGameDayService.current('sample').completedGames).toBe(0);
});

it('serializes simultaneous records for one ladder without losing wins or replaying a promotion', async ({ onTestFinished }) => {
  const f = playback(onTestFinished);
  const play = record => f.container.recordGame('checkers', 'sample', record);
  await Promise.all([play(victory), play({ ...victory, game_id: 'win-2' }), play(victory)]);
  expect(await f.container.ladder('checkers', 'sample')).toMatchObject({ unlocked_through: 2, wins: 0, series: [] });
  expect(f.boardGameDayService.current('sample').completedGames).toBe(2);
});

it('repairs a missed day count and closes only the original solo slot on retry', async ({ onTestFinished }) => {
  const f = playback(onTestFinished);
  const gameId = 'tiles-2048';
  const progress = { game_id: 'run', user_id: 'sample', moves: ['left'] };
  await f.container.saveProgress(gameId, progress);
  const game = { ...progress, completed: true, result: 'win', moves: Array(50).fill('left') };
  vi.spyOn(f.boardGameDayService, 'record').mockImplementationOnce(() => { throw new Error('interrupted'); });
  await expect(f.container.recordGame(gameId, 'sample', game)).rejects.toThrow('interrupted');
  const slot = f.repository.readResumeSlot(gameId, 'sample');
  slot.games.newer = { ...slot.games.run, record: { ...progress, game_id: 'newer' } };
  f.repository.writeResumeSlot(gameId, 'sample', slot);
  const retry = () => f.restart().container.recordGame(gameId, 'sample', { ...game, moves: [] });
  await retry();
  await retry();
  const stored = f.repository.readResumeSlot(gameId, 'sample');
  expect(stored.games.run.state).toBe('finished');
  expect(stored.games.newer).toEqual(slot.games.newer);
  expect(f.boardGameDayService.current('sample').completedGames).toBe(1);
});

it('does not give old unmarked games new credit or overwrite a damaged ladder', async ({ onTestFinished }) => {
  const f = playback(onTestFinished);
  const dir = f.dataService.user.resolveDir('apps/checkers/games', 'sample');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'old.yml'), yaml.dump({ ...victory, user_id: 'sample', created_at: '2026-01-01T00:00:00Z' }));
  expect((await f.container.recordGame('checkers', 'sample', victory)).ladder.wins).toBe(0);
  expect(f.boardGameDayService.current('sample').completedGames).toBe(0);
  const ladder = f.dataService.user.resolvePath('apps/checkers/ladder', 'sample');
  for (const bad of ['series: [', 'null', '{}', 'unexpected: only', 'series: broken', 'applied_game_ids: broken']) {
    fs.writeFileSync(ladder, bad);
    await expect(f.container.recordGame('checkers', 'sample', { ...victory, game_id: 'next' })).rejects.toThrow();
    expect(fs.readFileSync(ladder, 'utf8')).toBe(bad);
  }
});

it('preserves extension fields and avoids replaying a result after the series rolls over', async ({ onTestFinished }) => {
  const f = playback(onTestFinished);
  const initial = { unlocked_through: 1, extension: 'keep', series: [{ result: 'loss', counted: true, note: 'keep' }] };
  f.dataService.user.write('apps/checkers/ladder', initial, 'sample');
  await f.container.recordGame('checkers', 'sample', victory);
  const stored = () => f.dataService.user.read('apps/checkers/ladder', 'sample');
  expect(stored().series[0]).toEqual(initial.series[0]);
  for (let i = 0; i < 6; i++) {
    await f.container.recordGame('checkers', 'sample', { ...victory, game_id: 'loss-' + i, result: 'loss' });
  }
  const before = stored();
  await f.restart().container.recordGame('checkers', 'sample', victory);
  expect(stored()).toEqual(before);
  expect(stored().extension).toBe('keep');
});

it('leaves a deliberately reopened game and a broken resume file untouched on replay', async ({ onTestFinished }) => {
  const f = playback(onTestFinished);
  const gameId = 'tiles-2048';
  const game = { ...victory, moves: Array(50).fill('left') };
  const save = () => f.container.recordGame(gameId, 'sample', game);
  await save();
  const slot = f.repository.readResumeSlot(gameId, 'sample');
  slot.pinned = game.game_id;
  slot.games[game.game_id].state = 'open';
  f.repository.writeResumeSlot(gameId, 'sample', slot);
  await save();
  expect(f.repository.readResumeSlot(gameId, 'sample')).toEqual(slot);
  const target = f.dataService.user.resolvePath('apps/tiles-2048/resume', 'sample');
  fs.writeFileSync(target, 'games: [');
  expect((await save()).saved).toBe(true);
  expect(fs.readFileSync(target, 'utf8')).toBe('games: [');
});
