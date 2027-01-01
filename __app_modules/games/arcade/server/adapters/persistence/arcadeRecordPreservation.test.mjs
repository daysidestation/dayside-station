// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import yaml from 'js-yaml';
import { YamlArcadeGameGrantLedger } from './YamlArcadeGameGrantLedger.mjs';
import { YamlArcadeGameSessionDatastore } from './YamlArcadeGameSessionDatastore.mjs';
import { YamlArcadeGameSessionIntentDatastore } from './YamlArcadeGameSessionIntentDatastore.mjs';
import { ArcadeGameSession } from '../../domain/entities/ArcadeGameSession.mjs';
import { ArcadeGameSessionIntent } from '../../domain/value-objects/ArcadeGameSessionIntent.mjs';
import { GrantArcadeGameTime } from '../../application/usecases/GrantArcadeGameTime.mjs';
import { AuthorizeArcadeGameSession } from '../../application/usecases/AuthorizeArcadeGameSession.mjs';
import { RecordArcadeGameObservation } from '../../application/usecases/RecordArcadeGameObservation.mjs';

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
function backupOf(file, original) {
  const copies = fs.readdirSync(dirname(file)).filter(name => name.startsWith(basename(file) + '.unreadable-'));
  const copy = copies.map(name => join(dirname(file), name)).find(name => fs.readFileSync(name, 'utf8') === original);
  expect(copy).toBeDefined();
  return copy;
}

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
  for (const source of ['broken: [', '{}', 'false', '0', '- deltaMs: 60000\n- deltaMs: unknown']) {
    seed(grants, source);
    expect(await ledger.forUserOn('player', day)).toEqual({ grantedMs: 0, entries: [] });
    await expect(ledger.append('player', day, { deltaMs: 1 })).rejects.toThrow();
    expect(fs.readFileSync(grants + '.yml', 'utf8')).toBe(source);
  }
});

it('preserves an empty grant document before recording only the newly granted time', async () => {
  for (const source of ['', 'null']) {
    seed(grants, source, '.yaml');
    const change = new GrantArcadeGameTime({ ledger, logger });
    expect((await change.execute({ userId: 'player', on: day, minutes: 1 })).grantedMs).toBe(60000);
    backupOf(grants + '.yaml', source);
    expect(stored(grants + '.yaml')).toHaveLength(1);
    expect(fs.existsSync(grants + '.yml')).toBe(false);
    expect((await change.execute({ userId: 'player', on: day, minutes: -1 })).grantedMs).toBe(0);
  }
});

it('refuses to infer a balance from two extensions or overwrite either grant history', async () => {
  seed(grants, '- deltaMs: 60000');
  seed(grants, '- deltaMs: -60000', '.yaml');
  expect((await ledger.forUserOn('player', day)).grantedMs).toBe(0);
  await expect(ledger.append('player', day, { deltaMs: 1 })).rejects.toThrow();
  expect(fs.readFileSync(grants + '.yml', 'utf8')).toBe('- deltaMs: 60000');
  expect(fs.readFileSync(grants + '.yaml', 'utf8')).toBe('- deltaMs: -60000');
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

it('keeps a damaged device snapshot before timing fresh play across restart', async () => {
  const misplaced = { ...session().toSnapshot(), deviceId: 'elsewhere', userId: 'other' };
  for (const bytes of ['', 'null', '[]', 'broken: [', yaml.dump(misplaced), 'id: legacy\ndeviceId: screen']) {
    seed(current, bytes, '.yaml');
    expect(await sessions.findCurrentForDevice('screen')).toBeNull();
    const observe = (repository, observedAt) => new RecordArcadeGameObservation({
      sessions: repository, newSessionId: () => 'new-session', trustedGapMs: 20000, logger,
    }).execute({ ...device, userId: 'player', observation: { state: 'playing', observedAt, content: { contentId: 'game' } } });
    expect((await observe(sessions, at)).started).toBe(true);
    backupOf(current + '.yaml', bytes);
    const restarted = new YamlArcadeGameSessionDatastore({ configService: { getHouseholdPath: key => join(root, key) }, logger });
    expect((await observe(restarted, later)).accruedMs).toBe(10000);
    expect(await restarted.listOpen()).toMatchObject([{ id: 'new-session', playedMs: 10000, userId: 'player' }]);
    expect(fs.existsSync(current + '.yml')).toBe(false);
    expect(fs.statSync(current + '.yaml').mode & 0o777).toBe(0o600);
  }
});

it('refuses to overwrite conflicting snapshots for the same session ID', async () => {
  const game = session();
  const broken = { id: game.id, deviceId: device.deviceId, playedMs: 51000 };
  seed(current, yaml.dump(broken));
  expect(await sessions.findOpenForDevice(device.deviceId)).toBeNull();
  await expect(sessions.save(game)).rejects.toThrow();
  expect(stored(current + '.yml')).toEqual(broken);
  seed(current, yaml.dump(game.toSnapshot()));
  const before = fs.readFileSync(current + '.yml');
  game.end({ endedAt: later, reason: 'quit' });
  for (const row of [broken, { ...game.toSnapshot(), deviceId: 'elsewhere' }, { ...game.toSnapshot(), playedMs: 51000 },
    { ...game.toSnapshot(), loadId: 'another' }, { ...game.toSnapshot(), grantRef: 'another' }]) {
    seed(history, yaml.dump([row]));
    await expect(sessions.save(game)).rejects.toThrow();
    expect(stored(history + '.yml')).toEqual([row]);
    expect(fs.readFileSync(current + '.yml')).toEqual(before);
  }
});

it('refuses an inaccessible or corrupt recovery file without changing the running clock or original day', async () => {
  const game = session();
  game.observe({ state: 'playing', observedAt: at });
  await sessions.save(game);
  const before = fs.readFileSync(current + '.yml');
  seed(history, 'private_entry: [');
  const recovery = history + '.recovery.yml';
  fs.symlinkSync('offline', recovery);
  game.end({ endedAt: later, reason: 'quit' });
  await expect(sessions.save(game)).rejects.toThrow();
  expect(fs.readlinkSync(recovery)).toBe('offline');
  fs.unlinkSync(recovery);
  fs.writeFileSync(recovery, 'broken');
  await expect(sessions.save(game)).rejects.toThrow();
  expect(fs.readFileSync(current + '.yml')).toEqual(before);
  expect(fs.readFileSync(history + '.yml', 'utf8')).toBe('private_entry: [');
  expect(fs.readFileSync(recovery, 'utf8')).toBe('broken');
});

it('records a close once beside damaged history without losing earlier rows or blocking another game', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(later));
  try {
    const game = session();
    game.observe({ state: 'playing', observedAt: at });
    await sessions.save(game);
    game.observe({ state: 'playing', observedAt: later });
    game.end({ endedAt: later, reason: 'quit' });
    const earlier = { ...game.toSnapshot(), id: 'earlier', extra: 'keep' };
    const source = yaml.dump([earlier, { deviceId: device.deviceId }, 'unreadable']);
    seed(history, source, '.yaml');
    await sessions.save(game);
    await sessions.save(game);
    expect(await sessions.listOpen()).toEqual([]);
    expect(fs.readFileSync(history + '.yaml', 'utf8')).toBe(source);
    expect(stored(history + '.recovery.yml')).toEqual([game.toSnapshot()]);
    const next = ArcadeGameSession.open({ ...device, id: 'next', trustedGapMs: 20000 });
    next.observe({ state: 'playing', observedAt: later });
    await sessions.save(next);
    expect(await sessions.findById('play', { on: day })).toMatchObject({ playedMs: 10000 });
    expect((await sessions.listForDeviceSince('screen', at)).map(row => row.id).sort()).toEqual(['earlier', 'next', 'play']);
    expect((await sessions.listSince(at, later)).map(row => row.id).sort()).toEqual(['earlier', 'next', 'play']);
    seed(history, yaml.dump([earlier]), '.yaml');
    await sessions.save(game);
    expect(stored(history + '.yaml')).toEqual([earlier]);
    expect(stored(history + '.recovery.yml')).toEqual([game.toSnapshot()]);
    expect(await sessions.listOpen()).toMatchObject([{ id: 'next' }]);
  } finally { vi.useRealTimers(); }
});

it('keeps malformed day files intact when multiple devices close games and refuses a conflicting recovery', async () => {
  const game = session();
  game.observe({ state: 'playing', observedAt: at });
  game.end({ endedAt: later, reason: 'quit' });
  const other = ArcadeGameSession.open({ ...device, deviceId: 'second', id: 'other', trustedGapMs: 20000 });
  other.observe({ state: 'playing', observedAt: at });
  other.end({ endedAt: later, reason: 'quit' });
  for (const source of ['broken: [', '', 'null', '{}']) {
    seed(history, source);
    await sessions.save(game);
    await sessions.save(other);
    expect(await sessions.listOpen()).toEqual([]);
    expect(fs.readFileSync(history + '.yml', 'utf8')).toBe(source);
    expect((await sessions.listSince(at, later)).map(row => row.id).sort()).toEqual(['other', 'play']);
    expect(stored(history + '.recovery.yml')).toEqual([game.toSnapshot(), other.toSnapshot()]);
  }
  const conflict = [{ ...game.toSnapshot(), playedMs: 60000 }];
  seed(history, yaml.dump(conflict));
  await expect(sessions.save(game)).rejects.toThrow();
  expect(stored(history + '.yml')).toEqual(conflict);
  expect(stored(history + '.recovery.yml')).toEqual([game.toSnapshot(), other.toSnapshot()]);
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

it('verifies a copy of a damaged or misplaced intent before a newly authorized launch', async () => {
  const previous = intent('first').toSnapshot();
  const authorize = new AuthorizeArcadeGameSession({
    authorization: { confirmIdentity: async () => ({ confirmed: true, userId: 'player' }) },
    intents, now: () => at, logger,
  });
  for (const bytes of ['broken: [', '', 'false', '[]', yaml.dump({ ...previous, expiresAt: at }),
    yaml.dump({ ...previous, content: null }), yaml.dump({ ...previous, deviceId: 'other' })]) {
    seed(standing, bytes);
    expect(await intents.findForDevice('screen')).toBeNull();
    const result = await authorize.execute({ ...device, content: { contentId: 'second' }, ttlMs: 10000 });
    expect(result.authorized).toBe(true);
    expect((await intents.findForDevice('screen')).toSnapshot()).toEqual(result.intent.toSnapshot());
    backupOf(standing + '.yml', bytes);
  }
});

it('refuses to replace any damaged snapshot or empty grant if the backup fails verification', async () => {
  for (const [base, save] of [
    [standing, () => intents.record(intent('second'))],
    [current, () => sessions.save(session())],
    [grants, () => ledger.append('player', day, { deltaMs: 1 })],
  ]) {
    seed(base, '');
    await save();
    const copy = backupOf(base + '.yml', '');
    fs.writeFileSync(copy, 'not the original bytes');
    seed(base, '');
    await expect(save()).rejects.toThrow();
    expect(fs.readFileSync(base + '.yml', 'utf8')).toBe('');
    expect(fs.readFileSync(copy, 'utf8')).toBe('not the original bytes');
  }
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
