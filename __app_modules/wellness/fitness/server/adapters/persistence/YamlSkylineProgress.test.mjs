import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { YamlSkylineGliderProgressDatastore } from './YamlSkylineGliderProgressDatastore.mjs';
import { YamlSkylineInvadersProgressDatastore } from './YamlSkylineInvadersProgressDatastore.mjs';
import { SkylineGliderProgressService } from '../../application/services/SkylineGliderProgressService.mjs';
import { SkylineInvadersProgressService } from '../../application/services/SkylineInvadersProgressService.mjs';

let root, glider, invaders, flights, levels, runStore;
const rider = 'rider', household = 'home', at = '2026-12-03T12:00:00Z';
const unlock = { unlocked: ['gate'], unlocked_by: { gate: { user_id: 'admin', at } }, extra: { note: 'prior' } };
const file = (game, ext = 'yml') => path.join(root, household, 'fitness/skyline-' + game, 'progress', rider + '.' + ext);
const run = { id: 'best', status: 'completed', ended_at: at };
const player = { user_id: rider };
const flight = { run: { ...run, course_id: 'first' }, rider: player, collectibles: ['a', 'b'] };
const level = { run: { ...run, level_id: 'first', stars: 2, score: 10 }, rider: player };
const acts = ['first', 'second', 'gate'].map(id => ({ id }));
const gliderMap = { zones: [{ acts }] };
const invadersMap = { levels: acts };

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'skyline-progress-'));
  for (const game of ['glider', 'invaders']) fs.mkdirSync(path.dirname(file(game)), { recursive: true });
  const configService = { getHouseholdPath: (rel, home) => path.join(root, home, rel) };
  glider = new YamlSkylineGliderProgressDatastore({ configService });
  invaders = new YamlSkylineInvadersProgressDatastore({ configService });
  runStore = { findAll: vi.fn(async () => [flight, level]) };
  flights = new SkylineGliderProgressService({ progressStore: glider, runStore, logger: {} });
  levels = new SkylineInvadersProgressService({ progressStore: invaders, runStore, logger: {} });
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

it('rebuilds only missing rider files from completed runs', async () => {
  expect(await glider.find(rider, household)).toBeNull();
  expect(await invaders.find(rider, household)).toBeNull();
  expect(await flights.get(rider, household)).toMatchObject({ completed: { first: { bells: 2 } } });
  expect(await levels.get(rider, household)).toMatchObject({ completed: { first: { stars: 2, score: 10 } } });
  expect(fs.existsSync(file('glider'))).toBe(true);
  expect(fs.existsSync(file('invaders'))).toBe(true);
});

it('retains earlier Glider unlocks and extra fields when a better flight is saved', async () => {
  fs.writeFileSync(file('glider', 'yaml'), JSON.stringify({ ...unlock, completed: { first: { bells: 1, older: true } } }));
  await flights.recordRun(flight, household);
  expect(await glider.find(rider, household)).toMatchObject({ ...unlock, completed: { first: { bells: 2, older: true } } });
  expect(fs.existsSync(file('glider'))).toBe(false);
});

it('retains Invaders unlocks and controls when a level is completed or a gesture changes', async () => {
  const controls = { gesture: 'hop', at, calibration: 4 };
  fs.writeFileSync(file('invaders', 'yaml'), JSON.stringify({ ...unlock, completed: {}, controls }));
  await levels.recordRun(level, household);
  expect(await invaders.find(rider, household)).toMatchObject({ ...unlock, controls, completed: { first: { score: 10 } } });
  await levels.setControls(rider, 'twist', household);
  expect(await invaders.find(rider, household)).toMatchObject({ ...unlock, controls: { gesture: 'twist', calibration: 4 } });
  expect(fs.existsSync(file('invaders'))).toBe(false);
});

it('keeps manual unlocks and rider preferences across a stale run update', async () => {
  await flights.get(rider, household);
  await levels.get(rider, household);
  const staleFlight = await glider.find(rider, household);
  const staleLevel = await invaders.find(rider, household);
  staleLevel.controls = { gesture: 'twist' }; // older saves did not always have a timestamp
  await flights.unlock(rider, 'gate', 'admin', household);
  await levels.unlock(rider, 'gate', 'admin', household);
  await levels.setControls(rider, 'hop', household);
  await glider.save(rider, staleFlight, household);
  await invaders.save(rider, staleLevel, household);
  const manual = { unlocked: ['gate'], unlocked_by: { gate: { user_id: 'admin' } } };
  expect(await glider.find(rider, household)).toMatchObject(manual);
  expect(await invaders.find(rider, household)).toMatchObject({ ...manual, controls: { gesture: 'hop' } });
});

it('uses completed runs for a read-only map without creating or replacing either rider file', async () => {
  for (const source of [null, '', '{}', 'unlocked: [private', 'unlocked: null', 'completed: null', 'schema: future/v9']) {
    if (source !== null) {
      fs.writeFileSync(file('glider'), source);
      fs.writeFileSync(file('invaders'), source);
    }
    const flightMap = await flights.worldFor(gliderMap, rider, household);
    const levelMap = await levels.worldFor(invadersMap, rider, household);
    expect(flightMap.zones[0].acts[0]).toMatchObject({ status: 'completed', best: { bells: 2 } });
    expect(levelMap.levels[0]).toMatchObject({ status: 'completed', best: { stars: 2, score: 10 } });
    for (const game of ['glider', 'invaders']) {
      expect(fs.existsSync(file(game)) ? fs.readFileSync(file(game), 'utf8') : null).toBe(source);
    }
  }
});

it('shows intact manual unlocks and controls but refuses to change damaged progress', async () => {
  const controls = { gesture: 'hop', calibration: 'private' };
  for (const source of [
    JSON.stringify({ ...unlock, completed: null, controls }),
    JSON.stringify({ ...unlock, schema: 'future/v9', controls }),
  ]) {
    fs.writeFileSync(file('glider'), source);
    fs.writeFileSync(file('invaders'), source);
    expect((await flights.worldFor(gliderMap, rider, household)).zones[0].acts[2].status).toBe('open');
    const map = await levels.worldFor(invadersMap, rider, household);
    expect(map.levels[2].status).toBe('open');
    expect(map.controls).toEqual({ gesture: 'hop' });
    for (const change of [
      () => glider.save(rider, unlock, household),
      () => invaders.save(rider, unlock, household),
      () => flights.recordRun(flight, household),
      () => levels.recordRun(level, household),
      () => flights.unlock(rider, 'second', 'admin', household),
      () => levels.unlock(rider, 'second', 'admin', household),
      () => levels.setControls(rider, 'twist', household),
    ]) {
      await expect(change()).rejects.toMatchObject({ message: expect.stringMatching(/restore.*progress/i) });
    }
    expect(fs.readFileSync(file('glider'), 'utf8')).toBe(source);
    expect(fs.readFileSync(file('invaders'), 'utf8')).toBe(source);
  }
});

it('names the recovery step without exposing file contents when the map and run log are both unavailable', async () => {
  fs.writeFileSync(file('invaders'), 'private: [');
  runStore.findAll.mockRejectedValue(new Error('private contents'));
  await expect(levels.worldFor(invadersMap, rider, household)).rejects.toMatchObject({
    code: 'SKYLINE_PROGRESS_UNAVAILABLE', message: expect.stringMatching(/restore.*run log/i),
  });
  expect(fs.readFileSync(file('invaders'), 'utf8')).toBe('private: [');
});

it('refuses to rebuild or replace either damaged or unsupported rider file', async () => {
  for (const source of ['unlocked: [bad', '', 'null', 'false', '[]', 'other: 1', 'schema: future/v9\nunlocked: []',
    'completed: []', 'unlocked: gate', 'unlocked_by: []', 'completed: {first: 1}']) {
    fs.writeFileSync(file('glider'), source);
    fs.writeFileSync(file('invaders'), source);
    await expect(flights.get(rider, household)).rejects.toThrow();
    await expect(levels.get(rider, household)).rejects.toThrow();
    await expect(glider.save(rider, { ...unlock, completed: {} }, household)).rejects.toThrow();
    await expect(invaders.save(rider, { ...unlock, completed: {} }, household)).rejects.toThrow();
    expect(fs.readFileSync(file('glider'), 'utf8')).toBe(source);
    expect(fs.readFileSync(file('invaders'), 'utf8')).toBe(source);
  }
  expect(runStore.findAll).not.toHaveBeenCalled();
});

it('keeps unsupported controls and refuses to treat an unreadable file as missing', async () => {
  fs.writeFileSync(file('invaders'), 'controls: [unexpected]');
  await expect(levels.setControls(rider, 'hop', household)).rejects.toThrow();
  expect(fs.readFileSync(file('invaders'), 'utf8')).toBe('controls: [unexpected]');
  const source = JSON.stringify({ ...unlock, completed: {} });
  for (const game of ['glider', 'invaders']) fs.writeFileSync(file(game), source);
  const read = fs.readFileSync;
  vi.spyOn(fs, 'readFileSync').mockImplementation((name, ...args) => {
    if (name === file('glider') || name === file('invaders')) throw Object.assign(new Error('read failed'), { code: 'EIO' });
    return read(name, ...args);
  });
  await expect(glider.save(rider, { completed: {}, unlocked: [] }, household)).rejects.toMatchObject({ code: 'EIO' });
  await expect(invaders.save(rider, { completed: {}, unlocked: [] }, household)).rejects.toMatchObject({ code: 'EIO' });
  expect((await flights.worldFor(gliderMap, rider, household)).next).toBe('second');
  expect((await levels.worldFor(invadersMap, rider, household)).next).toBe('second');
  await expect(flights.worldFor(gliderMap, '../x', household)).rejects.toMatchObject({ code: 'INVALID_RIDER' });
  await expect(levels.worldFor(invadersMap, '../x', household)).rejects.toMatchObject({ code: 'INVALID_RIDER' });
  for (const game of ['glider', 'invaders']) expect(read(file(game), 'utf8')).toBe(source);
});
