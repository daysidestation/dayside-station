import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { expect, it, vi } from 'vitest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { PianoGamesContainer } from '../../application/game-platform/PianoGamesContainer.mjs';
import { DataServicePianoGameRepository } from './DataServicePianoGameRepository.mjs';

function fixture(onTestFinished) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'piano-game-records-'));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  const configService = {
    getDataDir: () => root,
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
  expect(repo.saveRecord('checkers', user, first)).toBe(true);
  expect(repo.saveArchive('checkers', user, first)).toBe(true);
  expect(repo.saveRecord('checkers', user, second)).toBe(true);
  expect(repo.saveArchive('checkers', user, second)).toBe(true);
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

it('never replaces an occupied game filename even when its YAML cannot be read', ({ onTestFinished }) => {
  const { dataService, configService } = fixture(onTestFinished);
  const repo = new DataServicePianoGameRepository({ dataService, configService });
  const file = dataService.user.resolvePath('apps/checkers/games/1700000000000.yml', 'sample');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const original = 'moves: [unfinished\n';
  fs.writeFileSync(file, original);
  expect(repo.saveRecord('checkers', 'sample', { game_id: 'next' })).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toBe(original);
  expect(fs.readdirSync(path.dirname(file))).toHaveLength(2);
});

it('attributes a damaged collision archive only to the named player', async ({ onTestFinished }) => {
  const { dataService, configService } = fixture(onTestFinished);
  const repo = new DataServicePianoGameRepository({ dataService, configService });
  const day = '2026-11-04';
  const player = 'sample-player';
  const record = { played_on: day, user_id: player, result: 'win' };
  repo.saveArchive('checkers', player, record);
  repo.saveArchive('checkers', player, record);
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
  expect(first.saveRecord('checkers', 'sample', record)).toBe(true);
  expect(first.saveArchive('checkers', 'sample', record)).toBe(true);
  clock.mockReturnValue(1700000000001);
  const restarted = make();
  expect(restarted.saveRecord('checkers', 'sample', { ...record })).toBe(true);
  expect(restarted.saveArchive('checkers', 'sample', { ...record })).toBe(true);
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

it('stops after repeated filename conflicts and leaves every occupied file intact', ({ onTestFinished }) => {
  const { dataService, configService } = fixture(onTestFinished);
  const onEvidenceChanged = vi.fn();
  const repository = new DataServicePianoGameRepository({ dataService, configService, onEvidenceChanged });
  const dir = dataService.household.resolveDir('gaming/log/checkers/2026-11-04');
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 100; i++) {
    fs.writeFileSync(path.join(dir, `sample-1700000000000${i ? '.' + i : ''}.yml`), 'previous: true\n');
  }
  expect(repository.saveArchive('checkers', 'sample', { played_on: '2026-11-04', game_id: 'new' })).toBe(false);
  expect(fs.readdirSync(dir)).toHaveLength(100);
  for (const file of fs.readdirSync(dir)) {
    expect(fs.readFileSync(path.join(dir, file), 'utf8')).toBe('previous: true\n');
  }
  expect(onEvidenceChanged).not.toHaveBeenCalled();
});
