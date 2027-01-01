import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createChessRuntime } from '../../composition/runtime.mjs';
import { recordIntoSlot } from '../../../portable/resumeSlot.mjs';
import { createChessResumeStore } from './ChessResumeStore.mjs';

const relative = 'apps/chess/resume';
const move = { ply: 1, from: 'e2', to: 'e4' };
const record = (game_id = 'first', user_id = 'player') => ({
  user_id, game_id, moves: [move], completed: false, ended_by: 'in_progress',
});
const entry = { state: 'open', record: record(), updated_at: '2026-03-12T10:00:00Z' };
let root, server, dataService, file, app, logger;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-resume-'));
  const configService = { getDataDir: () => root, getHouseholdAppConfig: () => ({}),
    getHouseholdPath: relative => path.join(root, 'household', relative) };
  dataService = new DataService({ configService });
  file = dataService.user.resolvePath(relative, 'player');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  server = new EventEmitter();
  logger = { child() { return this; }, warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
  const runtime = createChessRuntime({ dataService, configService, server, rootLogger: logger });
  app = request(express().use(express.json(), runtime.createRouter({})));
});
afterEach(() => {
  server.emit('close');
  fs.rmSync(root, { recursive: true, force: true });
});

it('updates a legacy slot without losing the pin, unrelated games, extensions or mode', () => {
  const store = createChessResumeStore({ dataService });
  const other = { ...entry, state: 'finished', record: { ...record('other'), moves: ['d4'], completed: true } };
  const old = { pinned: 'first', extra: 'root', games: {
    first: { ...entry, review: 2, record: { ...entry.record, note: 'keep' } }, other,
  } };
  fs.writeFileSync(file, JSON.stringify(old));
  fs.chmodSync(file, 0o640);
  const updated = { ...record(), moves: [move, { from: 'e7', to: 'e5' }] };
  store.updateSlot('player', slot => recordIntoSlot(slot, updated));
  expect(store.readSlot('player')).toMatchObject({ version: 1, extra: 'root', pinned: 'first', games: {
    first: { state: 'open', review: 2, record: { ...updated, note: 'keep' } }, other,
  } });
  expect(fs.statSync(file).mode & 0o777).toBe(0o640);
});

it('refuses unsupported slots without overwriting their bytes and resumes after restoration', () => {
  const store = createChessResumeStore({ dataService });
  const save = () => store.updateSlot('player', slot => recordIntoSlot(slot, record()));
  for (const raw of ['', 'null', 'false', '[]', 'invalid: [', '{}', 'games: []', 'version: 2\ngames: {}',
    'pinned: missing\ngames: {}', ...[null, { ...entry, state: 'future' }, { ...entry, record: record('other') },
      { ...entry, record: record('first', 'other') }, { ...entry, record: { ...record(), moves: [false] } }]
      .map(first => JSON.stringify({ games: { first } }))]) {
    fs.writeFileSync(file, raw);
    expect(save).toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe(raw);
  }
  fs.writeFileSync(file, 'games: {}');
  expect(save().applied).toBe(true);
});

it('does not shadow a second spelling or replace live and dangling links', () => {
  const store = createChessResumeStore({ dataService });
  const save = () => store.updateSlot('player', slot => recordIntoSlot(slot, record()));
  const other = file.replace(/\.yml$/, '.yaml');
  fs.writeFileSync(other, 'games: {}');
  expect(save).toThrow();
  expect(fs.existsSync(file)).toBe(false);
  fs.writeFileSync(file, 'games: {}');
  expect(save).toThrow();
  expect(fs.readFileSync(file, 'utf8')).toBe('games: {}');
  fs.renameSync(file, file + '.original');
  fs.unlinkSync(other);
  fs.symlinkSync(file + '.original', file);
  expect(save).toThrow();
  expect(fs.readFileSync(file, 'utf8')).toBe('games: {}');
  fs.unlinkSync(file + '.original');
  expect(save).toThrow();
  expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
});

it('never acknowledges a failed or unconfirmed atomic write', () => {
  const store = createChessResumeStore({ dataService });
  for (const result of ['failed', 'saved-unflushed', false]) {
    vi.spyOn(dataService.user, 'writeAtomicResult').mockReturnValueOnce(result);
    expect(() => store.updateSlot('player', slot => recordIntoSlot(slot, record()))).toThrow();
  }
});

it('refuses damaged progress, keeps display reads available and retries after repair', async () => {
  fs.writeFileSync(file, 'private-player-note: [');
  await app.post('/progress').send(record()).expect(202, { saved: false });
  expect(fs.readFileSync(file, 'utf8')).toBe('private-player-note: [');
  expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('private-player-note');
  await app.get('/users/player/resumable').expect(200, { game: null, window_days: 3 });
  fs.writeFileSync(file, 'games: {}\n');
  await app.post('/progress').send(record()).expect(201, { saved: true, reason: null });
  const response = await app.get('/users/player/resumable').expect(200);
  expect(response.body.game).toMatchObject({ game_id: 'first', record: record() });
});

it('acknowledges only a successful save and isolates concurrent players', async () => {
  fs.mkdirSync(file);
  await app.post('/progress').send(record()).expect(202, { saved: false });
  expect(fs.statSync(file).isDirectory()).toBe(true);
  fs.rmdirSync(file);
  await Promise.all([record(), { ...record('second'), moves: [{ from: 'd2', to: 'd4' }] },
    record('third', 'guest-player')].map(game => app.post('/progress').send(game).expect(201)));
  expect(Object.keys(dataService.user.read(relative, 'player').games).sort()).toEqual(['first', 'second']);
  expect(Object.keys(dataService.user.read(relative, 'guest-player').games)).toEqual(['third']);
});

it('keeps distinct algebraic progress lines open and supersedes only a continued line', async () => {
  const post = (id, moves) => app.post('/progress').send({ ...record(id), moves }).expect(201);
  await post('first', ['e4']);
  await post('second', ['d4', 'd5']);
  await post('third', ['e4', 'e5']);
  expect(dataService.user.read(relative, 'player').games).toMatchObject({
    first: { state: 'superseded', superseded_by: 'third' },
    second: { state: 'open', record: { moves: ['d4', 'd5'] } },
    third: { state: 'open', record: { moves: ['e4', 'e5'] } },
  });
});

it('keeps a successful history receipt independent of a damaged resume slot', async () => {
  fs.writeFileSync(file, 'games: []\n');
  await app.post('/history').send({ ...record(), ended_by: 'left', played_on: '2026-03-12' }).expect(201);
  expect(fs.readFileSync(file, 'utf8')).toBe('games: []\n');
  expect(logger.warn).toHaveBeenCalledWith('chess.resume.record-failed', expect.any(Object));
});
