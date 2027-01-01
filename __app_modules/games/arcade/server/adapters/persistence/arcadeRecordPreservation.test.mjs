// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import yaml from 'js-yaml';
import { YamlArcadeGameGrantLedger } from './YamlArcadeGameGrantLedger.mjs';
import { YamlArcadeGameSessionDatastore } from './YamlArcadeGameSessionDatastore.mjs';
import { YamlArcadeGameSessionIntentDatastore } from './YamlArcadeGameSessionIntentDatastore.mjs';
import { ArcadeGameSession } from '../../domain/entities/ArcadeGameSession.mjs';
import { ArcadeGameSessionIntent } from '../../domain/value-objects/ArcadeGameSessionIntent.mjs';
import { GrantArcadeGameTime } from '../../application/usecases/GrantArcadeGameTime.mjs';

const day = '2026-01-02';
const at = day + 'T10:00:00.000Z';
const later = day + 'T10:00:10.000Z';
const device = { deviceId: 'screen', surface: 'browser' };
const session = () => ArcadeGameSession.open({ ...device, id: 'play', trustedGapMs: 20000 });
const intent = contentId => new ArcadeGameSessionIntent({
  ...device, content: { contentId }, userId: 'player', grantRef: 'sample',
  requestedAt: at, expiresAt: later,
});
const logger = { info() {}, warn() {} };
let root, ledger, sessions, intents, grants, current, history, standing;
beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'arcade-record-'));
  const configService = {
    getUserDir: id => join(root, id),
    getHouseholdPath: key => join(root, key),
  };
  ledger = new YamlArcadeGameGrantLedger({ configService, logger });
  sessions = new YamlArcadeGameSessionDatastore({ configService, logger });
  intents = new YamlArcadeGameSessionIntentDatastore({ configService, logger });
  grants = join(root, 'player/apps/gaming/grants', day);
  const base = join(root, 'gaming/arcade-game-sessions');
  current = join(base, 'current/screen');
  history = join(base, 'history', day);
  standing = join(base, 'intents/screen');
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

function seed(base, bytes, suffix = '.yml') {
  fs.mkdirSync(dirname(base), { recursive: true });
  fs.writeFileSync(base + suffix, bytes, { mode: 0o600 });
}
const stored = file => yaml.load(fs.readFileSync(file, 'utf8'));

it('keeps earlier grants and their attribution in the original daily file when revoking time', async () => {
  const original = { at, deltaMs: '120000', by: 'sample', extra: { note: 'keep' } };
  seed(grants, yaml.dump([original]), '.yaml');
  const change = new GrantArcadeGameTime({ ledger, logger });
  await change.execute({ userId: 'player', on: day, minutes: -1, by: 'operator', reason: 'correction' });
  const rows = stored(grants + '.yaml');
  expect(rows).toEqual([original, expect.objectContaining({ deltaMs: -60000, by: 'operator', reason: 'correction' })]);
  expect(await ledger.forUserOn('player', day)).toEqual({ grantedMs: 60000, entries: rows });
  expect(fs.existsSync(grants + '.yml')).toBe(false);
  expect(fs.statSync(grants + '.yaml').mode & 0o777).toBe(0o600);
  expect(await ledger.forUserOn('other', day)).toEqual({ grantedMs: 0, entries: [] });
});

it('refuses an append when a damaged daily ledger reads as zero time', async () => {
  for (const source of ['broken: [', '{}', 'false', '0', 'null', '']) {
    seed(grants, source);
    expect(await ledger.forUserOn('player', day)).toEqual({ grantedMs: 0, entries: [] });
    await expect(ledger.append('player', day, { deltaMs: 1 })).rejects.toThrow();
    expect(fs.readFileSync(grants + '.yml', 'utf8')).toBe(source);
  }
});

it('preserves the running meter and previous history across restart and a repeated close', async () => {
  const game = session();
  game.observe({ state: 'playing', observedAt: at });
  game.observe({ state: 'playing', observedAt: later });
  const { controllers, loadId, loadedAt, ...legacy } = game.toSnapshot();
  seed(current, yaml.dump(legacy));
  const previous = { ...legacy, id: 'older', status: 'ended', endedAt: later, extra: 'keep' };
  seed(history, yaml.dump([previous]), '.yaml');
  const restored = await sessions.findOpenForDevice(device.deviceId);
  expect(restored.playedMs).toBe(10000);
  restored.end({ endedAt: later, reason: 'quit' });
  await sessions.save(restored);
  await sessions.save(restored);
  expect(stored(history + '.yaml')).toEqual([previous, restored.toSnapshot()]);
  expect(fs.existsSync(history + '.yml')).toBe(false);
  expect(await sessions.findOpenForDevice(device.deviceId)).toBeNull();
  expect((await sessions.findById('play', { on: day })).playedMs).toBe(10000);
});

it('protects unreadable current and matching history snapshots before a replacement', async () => {
  const game = session();
  const broken = { id: game.id, deviceId: device.deviceId, playedMs: 51000 };
  seed(current, yaml.dump(broken));
  expect(await sessions.findOpenForDevice(device.deviceId)).toBeNull();
  await expect(sessions.save(game)).rejects.toThrow();
  expect(stored(current + '.yml')).toEqual(broken);
  seed(current, yaml.dump(game.toSnapshot()));
  const before = fs.readFileSync(current + '.yml');
  game.end({ endedAt: later, reason: 'quit' });
  for (const row of [broken, { ...game.toSnapshot(), deviceId: 'elsewhere' }]) {
    seed(history, yaml.dump([row]));
    await expect(sessions.save(game)).rejects.toThrow();
    expect(stored(history + '.yml')).toEqual([row]);
    expect(fs.readFileSync(current + '.yml')).toEqual(before);
  }
});

it('supersedes only the previous intent for the same device and retains scope and expiry', async () => {
  const older = intent('first').toSnapshot();
  delete older.grantRef;
  seed(standing, yaml.dump(older), '.yaml');
  expect((await intents.findForDevice('screen')).grantRef).toBeNull();
  const next = intent('second');
  await intents.record(next);
  expect(stored(standing + '.yaml')).toEqual(next.toSnapshot());
  expect(fs.existsSync(standing + '.yml')).toBe(false);
  const found = await intents.findForDevice('screen');
  expect(found.toSnapshot()).toEqual(next.toSnapshot());
  expect(found.authorizes({ deviceId: 'screen', contentId: 'first' })).toBe(false);
  expect(found.authorizes({ deviceId: 'elsewhere', contentId: 'second' })).toBe(false);
  expect(found.authorizes({ deviceId: 'screen', contentId: 'second' })).toBe(true);
  expect(found.isExpired(later)).toBe(true);
});

it('refuses to overwrite a damaged or misplaced intent during the next launch', async () => {
  const previous = intent('first').toSnapshot();
  for (const bytes of ['broken: [', '', 'false', '[]', yaml.dump({ ...previous, expiresAt: at })]) {
    seed(standing, bytes);
    expect(await intents.findForDevice('screen')).toBeNull();
    await expect(intents.record(intent('second'))).rejects.toThrow();
    expect(fs.readFileSync(standing + '.yml', 'utf8')).toBe(bytes);
  }
  const misplaced = { ...previous, deviceId: 'other' };
  seed(standing, yaml.dump(misplaced));
  await expect(intents.record(intent('second'))).rejects.toThrow();
  expect(stored(standing + '.yml')).toEqual(misplaced);
});

it('leaves every existing record intact on an I/O failure and initializes only absent files', async () => {
  const add = () => ledger.append('player', day, { deltaMs: 1 });
  const save = () => sessions.save(session());
  const launch = () => intents.record(intent('first'));
  const read = fs.readFileSync;
  for (const [base, write] of [[grants, add], [current, save], [standing, launch]]) {
    await write();
    const file = base + '.yml';
    const bytes = read(file);
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation((path, ...args) => {
      if (path === file) throw Object.assign(new Error('offline'), { code: 'EIO' });
      return read(path, ...args);
    });
    await expect(write()).rejects.toMatchObject({ code: 'EIO' });
    spy.mockRestore();
    expect(read(file)).toEqual(bytes);
  }
});
