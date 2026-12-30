// @vitest-environment node
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FilesystemEmulatorAssetRepository } from '../adapters/FilesystemEmulatorAssetRepository.mjs';
import { FilesystemEmulatorCheckpointRepository } from '../adapters/FilesystemEmulatorCheckpointRepository.mjs';
import { FilesystemEmulatorSaveRepository } from '../adapters/FilesystemEmulatorSaveRepository.mjs';
import { EmulatorCheckpointService } from './EmulatorCheckpointService.mjs';
import { ListStartablePlayers } from './ListStartablePlayers.mjs';
import { createDisplayNames } from './displayNames.mjs';
import { createStartForMember } from './startForMember.mjs';

const GAME = { system: 'gb', gameId: 'sample-game' };
const LONG_AGO = '2020-01-02T03:04:05.000Z';
const roster = { 'child-a': 'child', 'adult-a': 'adult', 'adult-b': 'adult', 'adult-c': 'adult', 'child-b': 'child' };
const person = (id) => ({ id, name: `Name of ${id}`, avatar: { kind: 'user-avatar', userId: id } });
const resource = (text) => ({ open: () => Readable.from([Buffer.from(text)]) });

let root, config, checkpoints, logger, list, sequence;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-players-'));
  sequence = 0;
  config = { systems: { gb: { core: 'gb' }, nes: { core: 'nes' } }, games: [
    { id: 'sample-game', system: 'gb', saveMode: 'battery' },
    { id: 'moment-game', system: 'gb', saveMode: 'state' },
    { id: 'owned-game', system: 'gb', saveMode: 'battery', saveOwner: 'Child-A' },
    { id: 'plain-game', system: 'gb', saveMode: 'none' },
    { id: 'old-console-game', system: 'nes', saveMode: 'battery' },
    { id: 'owned-console-game', system: 'nes', saveMode: 'battery', saveOwner: 'Child-A' },
  ] };
  checkpoints = new EmulatorCheckpointService({
    checkpointRepository: new FilesystemEmulatorCheckpointRepository({ emulationDir: root }),
    saveRepository: new FilesystemEmulatorSaveRepository({ emulationDir: root }),
    assetRepository: { getResourceDigest: FilesystemEmulatorAssetRepository.prototype.getResourceDigest, getRomResource: () => resource('rom'), getEngineResource: () => resource('core') },
    loadConfig: () => config, makeId: randomUUID,
  });
  logger = { warn: vi.fn(), error: vi.fn() };
  // adult-a holds the household's permission, adult-c is the guardian of child-b alone, adult-b has neither.
  const { startableBy } = createStartForMember({
    members: () => Object.keys(roster), isMember: (id) => id in roster, ageClassOf: (id) => roster[id],
    rolesOf: (id) => (id === 'adult-a' ? ['parent'] : []), isGuardian: (adult, child) => adult === 'adult-c' && child === 'child-b',
  });
  list = new ListStartablePlayers({
    loadConfig: () => config, checkpoints, startableBy, logger,
    names: createDisplayNames({ personName: (id) => `Name of ${id}`, logger,
      deviceName: async (id) => ({ 'office-tv': 'Office TV', 'browser:named': 'Kitchen laptop' }[id] ?? null) }),
  });
});
afterEach(() => { vi.useRealTimers(); fs.rmSync(root, { recursive: true, force: true }); });

const ask = (senderId, gameId = GAME.gameId, system = GAME.system) => list.execute({ senderId, system, gameId });
const rows = async (senderId, gameId) => (await ask(senderId, gameId)).players;
const ids = async (senderId, gameId) => (await rows(senderId, gameId)).map(({ id }) => id);

/** One accepted save at a given time. */
async function save(user, { gameId = GAME.gameId, at = '2030-01-05T18:00:00.000Z', deviceId = 'office-tv', write = 'commit' } = {}) {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(at) });
  const key = { ...GAME, gameId, user };
  const { head, provenance } = await checkpoints.read(key);
  sequence += 1;
  return checkpoints[write](key, { expectedRevision: head?.revision ?? null, provenance, captureId: `capture-${sequence}`, sessionId: 'sitting', sequence,
    snapshot: Buffer.from('moment'), battery: gameId === 'moment-game' ? null : Buffer.from('save'), playedBy: { actor: user, deviceId } });
}
/** Files from before saves had versions. */
function oldFile(relative, { at = LONG_AGO, text = 'old' } = {}) {
  const file = path.join(root, 'gb', relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  fs.utimesSync(file, new Date(at), new Date(at));
}
const damage = (user) => fs.writeFileSync(path.join(root, '_checkpoints', 'gb', user, GAME.gameId, 'head.json'), 'damaged');
/** Every folder and file with its bytes and time of writing. */
const everything = () => fs.readdirSync(root, { recursive: true }).sort().map((name) => {
  const file = path.join(root, name), stat = fs.statSync(file);
  return [name, stat.mtimeMs, stat.isFile() ? fs.readFileSync(file).toString('base64') : null];
});

describe('whose saved games a person may start', () => {
  it('a child sees their own and nobody else\'s', async () => {
    await save('child-a');
    await save('child-b');
    expect(await ids('child-a')).toEqual(['child-a']);
    expect((await ask('child-a')).mayStartNewFor).toEqual([person('child-a')]);
  });

  it('a parent sees their own and the children\'s, a guardian only their child\'s, any other adult their own', async () => {
    for (const id of ['adult-a', 'adult-b', 'adult-c', 'child-a', 'child-b']) await save(id);
    expect((await ids('adult-a')).sort()).toEqual(['adult-a', 'child-a', 'child-b']);
    expect((await ids('adult-c')).sort()).toEqual(['adult-c', 'child-b']);
    expect(await ids('adult-b')).toEqual(['adult-b']);
  });

  it('says who, when, where and what there is to continue', async () => {
    await save('child-a', { at: '2030-01-05T18:00:00.000Z' });
    expect(await rows('child-a')).toEqual([{ ...person('child-a'), mine: true, lastPlayedAt: '2030-01-05T18:00:00.000Z',
      lastDevice: { id: 'office-tv', name: 'Office TV' }, openOn: null, has: { save: true, moment: true } }]);
    expect((await rows('adult-a'))[0].mine).toBe(false);
  });

  it('puts the sender first, then whoever played last', async () => {
    await save('adult-a', { at: '2030-01-01T00:00:00.000Z' });
    await save('child-a', { at: '2030-01-02T00:00:00.000Z' });
    await save('child-b', { at: '2030-01-03T00:00:00.000Z' });
    expect(await ids('adult-a')).toEqual(['adult-a', 'child-b', 'child-a']);
  });

  it('offers a new game to everyone they may start for, the sender first, with or without a saved game', async () => {
    await save('child-b');
    expect(await ask('adult-a')).toMatchObject({ saveMode: 'battery', savesHere: true, ownedBy: null, mayJustPlay: true,
      mayStartNewFor: [person('adult-a'), person('child-a'), person('child-b')] });
  });

  it('a game put back to the beginning is no saved game', async () => {
    await save('child-a');
    await save('child-a', { write: 'reset' });
    expect(await rows('child-a')).toEqual([]);
  });

  it('a game that saves only moments has no save of its own', async () => {
    await save('child-a', { gameId: 'moment-game' });
    expect((await rows('child-a', 'moment-game'))[0].has).toEqual({ save: false, moment: true });
  });

  it('an unknown game is not found', async () => {
    await expect(ask('adult-a', 'missing')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(ask('adult-a', 'sample-game', 'nes')).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('a saved game that is open on a screen now', () => {
  it('names the screen, also when the save cannot be read; nothing is refused for it', async () => {
    const openOn = vi.fn(({ player }) => (player === 'child-a' ? 'office-tv' : null));
    list = new ListStartablePlayers({ loadConfig: () => config, checkpoints, startableBy: () => ['adult-a', 'child-a'], logger, openOn,
      names: createDisplayNames({ personName: (id) => id, logger, deviceName: async (id) => ({ 'office-tv': 'Office TV' }[id] ?? null) }) });
    await save('adult-a'); await save('child-a');
    const answer = async () => { const asked = await ask('adult-a'); return { ...asked, players: asked.players.map(({ id, openOn: on }) => [id, on]) }; };
    const expected = { players: [['adult-a', null], ['child-a', { id: 'office-tv', name: 'Office TV' }]], mayJustPlay: true, mayStartNewFor: [{ id: 'adult-a' }, { id: 'child-a' }] };
    expect(await answer()).toMatchObject(expected);
    expect(openOn).toHaveBeenCalledWith({ ...GAME, player: 'child-a' });
    damage('child-a');
    expect(await answer()).toMatchObject(expected);
  });
});

describe('the device a game was last played on', () => {
  const deviceAfter = async (deviceId) => { await save('child-a', { deviceId }); return (await rows('child-a'))[0].lastDevice; };
  it('a browser nobody named is "A browser"', async () => {
    expect(await deviceAfter('browser:named')).toEqual({ id: 'browser:named', name: 'Kitchen laptop' });
    expect(await deviceAfter('browser:1a2b3c4d')).toEqual({ id: 'browser:1a2b3c4d', name: 'A browser' });
  });
  it('is left out when nobody knows it or its name', async () => {
    expect(await deviceAfter(null)).toBeNull();
    expect(await deviceAfter('gone-tv')).toBeNull();
  });
  it('names that cannot be read cost the names only', async () => {
    list = new ListStartablePlayers({ loadConfig: () => config, checkpoints, startableBy: () => ['child-a'], logger,
      names: createDisplayNames({ personName: (id) => id, logger, deviceName: async () => { throw new Error('unreadable'); } }) });
    expect(await deviceAfter('office-tv')).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith('emulator.device_name_unavailable', expect.anything());
  });
});

describe('a game that belongs to one person', () => {
  it('lists only their saved game, and only to someone who may start it', async () => {
    await save('child-a', { gameId: 'owned-game' });
    for (const sender of ['child-a', 'adult-a']) {
      const answer = await ask(sender, 'owned-game');
      expect(answer).toMatchObject({ ownedBy: person('child-a'), mayJustPlay: false, mayStartNewFor: [person('child-a')] });
      expect(answer.players.map(({ id }) => id)).toEqual(['child-a']);
    }
    expect(await ask('child-b', 'owned-game')).toEqual({ saveMode: 'battery', savesHere: true, ownedBy: person('child-a'),
      players: [], mayStartNewFor: [], mayJustPlay: false });
  });
});

describe('a game that cannot save here', () => {
  it.each([['plain-game', 'gb', 'none'], ['old-console-game', 'nes', 'battery']])('%s lists nobody and does not read the store', async (gameId, system, saveMode) => {
    const read = vi.spyOn(checkpoints, 'savedGame');
    expect(await ask('adult-a', gameId, system)).toEqual({ saveMode, savesHere: false, ownedBy: null, players: [], mayStartNewFor: [], mayJustPlay: true });
    expect(read).not.toHaveBeenCalled();
  });

  it('is played as nobody, also when it is kept for one person', async () => {
    for (const sender of ['child-a', 'child-b']) {
      expect(await ask(sender, 'owned-console-game', 'nes')).toMatchObject({ savesHere: false, ownedBy: person('child-a'), players: [], mayJustPlay: true });
    }
  });
});

describe('when nobody can say whose game the caller may start', () => {
  const answering = (startable) => new ListStartablePlayers({ loadConfig: () => config, checkpoints, startableBy: () => startable, logger,
    names: createDisplayNames({ personName: (id) => id, deviceName: async () => null }) });
  it.each(['sample-game', 'owned-game'])('%s is refused instead of listing nobody, and the log names no person', async (gameId) => {
    list = answering(null);
    await expect(ask('child-a', gameId)).rejects.toMatchObject({ code: 'EMEMBERSUNAVAILABLE' });
    expect(logger.error.mock.calls).toEqual([['emulator.players.members_unavailable', { system: 'gb', gameId }]]);
  });
  it.each([['sample-game', true], ['owned-game', false]])('%s lists nobody for someone who is no member or not known, which is no fault to log', async (gameId, mayJustPlay) => {
    for (const who of ['visitor', null]) expect(await ask(who, gameId)).toMatchObject({ players: [], mayStartNewFor: [], mayJustPlay });
    expect(logger.error).not.toHaveBeenCalled();
  });
  it.each([['unreadable members', null], ['no member', []]])('a game that cannot save here is still answered: %s', async (_case, startable) => {
    list = answering(startable);
    expect(await ask('child-a', 'plain-game')).toMatchObject({ savesHere: false, mayJustPlay: true });
  });
});

it('at home nobody known is offered every member, and nobody\'s row is their own', async () => {
  await save('child-a');
  const { players, mayStartNewFor } = await list.execute({ senderId: null, atHome: true, system: GAME.system, gameId: GAME.gameId });
  expect(mayStartNewFor.map(({ id }) => id)).toEqual(Object.keys(roster));
  expect(players).toEqual([expect.objectContaining({ id: 'child-a', mine: false })]);
});

describe('saves from before they had versions', () => {
  it('count as a saved game, with the time of the file and no device', async () => {
    oldFile('saves/child-a/sample-game.srm');
    oldFile('states/child-a/sample-game/auto.state', { at: '2020-02-02T00:00:00.000Z' });
    oldFile('states/child-b/sample-game/auto.state');
    // An old save beside an old moment is what Continue loads: the moment may be older than it.
    expect(await rows('adult-a')).toEqual([
      { ...person('child-a'), mine: false, lastPlayedAt: '2020-02-02T00:00:00.000Z', lastDevice: null, openOn: null, has: { save: true, moment: false } },
      { ...person('child-b'), mine: false, lastPlayedAt: LONG_AGO, lastDevice: null, openOn: null, has: { save: false, moment: true } },
    ]);
  });

  it('files the game would not take over are no saved game', async () => {
    oldFile('saves/child-a/moment-game.srm');
    oldFile('states/child-a/moment-game/2.state');
    expect(await rows('child-a', 'moment-game')).toEqual([]);
  });

  it('keep the time they were played once they are taken over', async () => {
    oldFile('saves/child-a/sample-game.srm');
    const { head } = await checkpoints.read({ ...GAME, user: 'child-a' });
    expect(head.kind).toBe('baseline');
    expect(await rows('child-a')).toEqual([expect.objectContaining({ lastPlayedAt: LONG_AGO, has: { save: true, moment: false } })]);
  });
});

describe('the list agrees with opening the game', () => {
  const TOO_LARGE = Buffer.alloc(8 * 1024 * 1024 + 1, 1);
  const folder = () => path.join(root, '_checkpoints', 'gb', 'child-a', GAME.gameId);
  const spoilBlobs = () => { for (const name of fs.readdirSync(path.join(folder(), 'blobs'))) fs.writeFileSync(path.join(folder(), 'blobs', name), 'damaged'); };
  const spoilMarker = () => { fs.mkdirSync(folder(), { recursive: true }); fs.writeFileSync(path.join(folder(), 'protected.json'), 'damaged'); };
  /** The row, that asking for it changed no file, and what opening the game then does. */
  async function listThenOpen() {
    const before = everything();
    const [row] = await rows('child-a');
    expect(everything()).toEqual(before);
    const opened = await checkpoints.read({ ...GAME, user: 'child-a' }).then(({ head }) => head?.kind ?? null, ({ code }) => code);
    return { has: row?.has, at: row?.lastPlayedAt, opened };
  }

  it.each([
    ['an old save that is too large', () => oldFile('saves/child-a/sample-game.srm', { text: TOO_LARGE }), 'ECHECKPOINTINVALID'],
    ['an old moment that is too large', () => { oldFile('saves/child-a/sample-game.srm'); oldFile('states/child-a/sample-game/auto.state', { text: TOO_LARGE }); }, 'ECHECKPOINTINVALID'],
    ['an old save behind a damaged marker', () => { oldFile('saves/child-a/sample-game.srm'); spoilMarker(); }, 'ECHECKPOINTCORRUPT'],
    ['a save behind a damaged marker', async () => { await save('child-a'); spoilMarker(); }, 'ECHECKPOINTCORRUPT'],
    ['a save whose bytes are damaged', async () => { await save('child-a'); spoilBlobs(); }, 'ECHECKPOINTCORRUPT'],
  ])('%s cannot be read', async (_what, arrange, opened) => {
    await arrange();
    expect(await listThenOpen()).toEqual({ has: null, at: null, opened });
  });

  it('a save that was taken over does not need its old file any more', async () => {
    oldFile('saves/child-a/sample-game.srm');
    const { head } = await checkpoints.read({ ...GAME, user: 'child-a' });
    expect(head.capturedAt).toMatch(/Z$/);
    // Emptied later: its time went with the save when that was taken over.
    oldFile('saves/child-a/sample-game.srm', { text: '', at: '2021-01-01T00:00:00.000Z' });
    expect(await listThenOpen()).toEqual({ has: { save: true, moment: false }, at: head.capturedAt, opened: 'baseline' });
  });
});

describe('listing', () => {
  it('creates and changes nothing', async () => {
    await save('child-a');
    oldFile('saves/child-b/sample-game.srm');
    const before = everything();
    expect(await ids('adult-a')).toEqual(['child-a', 'child-b']);
    expect(everything()).toEqual(before);
  });

  it('one damaged save hides nothing else, and its row says that a game is there', async () => {
    await save('child-a');
    await save('child-b');
    damage('child-a');
    oldFile('saves/adult-a/sample-game.srm', { text: '' });
    const unread = { lastPlayedAt: null, lastDevice: null, openOn: null, has: null };
    expect(await rows('adult-a')).toEqual([
      { ...person('adult-a'), mine: true, ...unread },
      expect.objectContaining({ id: 'child-b', has: { save: true, moment: true } }),
      { ...person('child-a'), mine: false, ...unread },
    ]);
    expect(logger.warn.mock.calls).toEqual(Array(2).fill(['emulator.players.save_unreadable', { ...GAME, code: 'ECHECKPOINTCORRUPT' }]));
  });
});
