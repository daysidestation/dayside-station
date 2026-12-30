import fs from 'node:fs';
import { createHmac, randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { admittedStationRequest, roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createEmulatorRouter } from './server/api/emulator.mjs';
import { createDisplayNames } from './server/application/displayNames.mjs';
import { ListStartablePlayers } from './server/application/ListStartablePlayers.mjs';
import { FilesystemEmulatorAssetRepository } from './server/adapters/FilesystemEmulatorAssetRepository.mjs';
import { FilesystemEmulatorCheckpointRepository } from './server/adapters/FilesystemEmulatorCheckpointRepository.mjs';
import { FilesystemEmulatorSaveRepository } from './server/adapters/FilesystemEmulatorSaveRepository.mjs';
import { EmulatorAccessPolicy, createPlayerVerification } from './server/application/EmulatorAccessPolicy.mjs';
import { buildCatalog, resolveGameRules } from './server/application/EmulatorCatalog.mjs';
import { EmulatorCheckpointService } from './server/application/EmulatorCheckpointService.mjs';
import { EmulatorEffectService } from './server/application/EmulatorEffectService.mjs';
import { EmulatorLibraryService } from './server/application/EmulatorLibraryService.mjs';
import { arrivesFromHome } from '#system/http/homeArrival.mjs';
import { createSentGames } from './server/application/sentGames.mjs';
import { createRomTickets } from './server/application/romTickets.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

const base = '/api/v1/emulator', game = '/gb/example-quest', points = base + '/checkpoint' + game;
const logger = { debug() {}, info() {}, warn() {}, error() {} };
const origin = 'https://station.example';
let directory;
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-contract-')); });
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

const missing = () => Object.assign(new Error('not found'), { code: 'ENOENT' });
const file = (content, mimeType = 'application/octet-stream') => { const bytes = Buffer.from(content);
  return { size: bytes.length, mimeType, open: range => Readable.from([bytes.subarray(range?.start ?? 0, (range?.end ?? bytes.length - 1) + 1)]) }; };
const base64 = text => Buffer.from(text).toString('base64');
/** Files below the temporary folder, to show that a refused request stored nothing. */
const stored = () => fs.readdirSync(directory, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).length;

/** Made-up games and saves. Lights, Bluetooth pairing and file stores are spies or temporary. */
async function emulator() {
  const config = { systems: { gb: { core: 'gb', label: 'Handheld', logo: 'logo.png' } }, games: [{ id: 'example-quest', system: 'gb', title: 'Example Quest', saveMode: 'battery', catalogId: 'gb/example-quest-usa' }, { id: 'other-quest', system: 'gb', title: 'Other Quest', saveMode: 'battery', saveOwner: 'other' }],
    input: { controllers: [{ id: 'remote', address: 'aa:bb:cc:dd:ee:ff', report_decoder: { kind: 'example' } }] }, settings: {} };
  const blobs = new Map([['save.other', Buffer.from('other private save')], ['state.other', Buffer.from('other private state')]]);
  const read = kind => vi.fn(({ user }) => { if (!blobs.has(kind + '.' + user)) throw missing(); return file(blobs.get(kind + '.' + user)); });
  const store = kind => vi.fn(async ({ user }, artifact) => { const parts = []; for await (const part of artifact.chunks()) parts.push(part); blobs.set(kind + '.' + user, Buffer.concat(parts)); });
  const drop = kind => vi.fn(async ({ user }) => { blobs.delete(kind + '.' + user); });
  const resources = {
    getEngineResource: vi.fn(name => { if (name !== 'cores/example.data') throw missing(); return file('engine'); }), getRomResource: vi.fn(({ gameId }) => { if (gameId === 'none') throw missing(); return file('example game'); }),
    getSystemLogoResource: vi.fn(() => file('logo', 'image/png')), getArtResource: vi.fn(() => file('cover', 'image/png')),
    getHandheldManifest: vi.fn(async () => ({ runners: [{ id: 'runner', apps: [{ package: 'org.example.player', abi: 'arm64-v8a', version: '1.0', file: 'player.apk', bytes: 3, sha256: 'a'.repeat(64) }], settings: {}, hasPresentation: true }] })),
    getHandheldPresentation: vi.fn(async ({ runner }) => runner === 'runner' ? { files: [{ path: 'overlay.png', bytes: 7, sha256: 'b'.repeat(64) }], viewports: { example: { x: 0, y: 0, width: 640, height: 480 } } } : null),
    getHandheldPresentationFile: vi.fn(() => file('overlay', 'image/png')), getHandheldFileResource: vi.fn(() => file('app')),
    getSaveResource: read('save'), storeSaveArtifact: store('save'), deleteSave: drop('save'), getStateResource: read('state'), storeStateArtifact: store('state'), deleteState: drop('state'),
    listSaveUsers: vi.fn(() => [...blobs.keys()].filter(key => key.startsWith('save.')).map(key => key.slice(5))),
  };
  const callService = vi.fn(async () => ({ ok: true })), publishBtPair = vi.fn(), stateRepository = { read: () => ({}), write: vi.fn() };
  const effectService = new EmulatorEffectService({ haGateway: { callService }, stateRepository, logger, now: () => 1000000, setTimer: () => 1, clearTimer() {},
    readRegistry: () => ({ screens: ['den'], effects: { storm: { enter: [{ scene: 'scene.example_storm' }], exit: [{ scene: 'scene.example_day' }] }, calm: { enter: [], exit: [] } } }) });
  const assetRepository = { getResourceDigest: FilesystemEmulatorAssetRepository.prototype.getResourceDigest, getRomResource: () => file('rom'), getEngineResource: () => file('core') };
  const names = createDisplayNames({ personName: id => 'Player ' + id, deviceName: async id => (id === 'den' ? 'Den TV' : null) });
  const checkpointService = new EmulatorCheckpointService({ checkpointRepository: new FilesystemEmulatorCheckpointRepository({ emulationDir: directory }), saveRepository: new FilesystemEmulatorSaveRepository({ emulationDir: directory }), assetRepository, makeId: randomUUID, loadConfig: () => config, names });
  // Here `member` may start the game of `other`, and everybody their own.
  const members = { readable: true, left: null };
  const startablePlayers = new ListStartablePlayers({ loadConfig: () => config, checkpoints: checkpointService, logger,
    startableBy: id => (!members.readable ? null : id === members.left ? [] : id === 'member' ? ['member', 'other'] : [id]), names });
  const station = { current: null }, sentGames = createSentGames();
  const screen = (...effects) => ({ kind: 'device', id: 'den', householdId: 'home', credentialId: 'den-credential', version: 1,
    grants: [{ action: 'room.view', scope: 'resource', effect: 'allow', resource: { type: 'app', id: 'emulator' } }, ...effects.map(id => ({ action: 'emulator.effect.write', scope: 'resource', effect: 'allow', resource: { type: 'effect', id } }))] });
  const fixture = await routerFixture({ owner: '__app_modules/games/emulator', count: 53, owned: row => row.operation.split(' ')[1].startsWith(base),
    mount: app => {
      app.set('trust proxy', 'loopback');
      // The installed screen gate. Its activity seat paths belong to another owner, so they are not mounted here.
      const gate = roomAccess({ sharedScreen: sharedScreenPolicy, registry: { verifyStation: async token => token === 'station-fixture' ? station.current : null }, scopedAuth: { routes: { enabledFor: () => true }, directory: { member: (_household, id) => ({ active: id === 'member' }), storageOwner: () => null } }, installationHousehold: 'home' });
      app.use('/api/v1', (req, res, next) => gate(req, res, next));
      app.use(base, createEmulatorRouter({ logger, emulatorResources: resources, checkpointService, startablePlayers, personName: names.person, effectService, publishBtPair, makeRequestId: () => 'pair-1',
        emulatorLibrary: new EmulatorLibraryService({ loadConfig: () => config, buildCatalog, resolveGameRules, logger }), romTickets: createRomTickets({ sign: text => createHmac('sha256', 'fixture').update(text).digest('base64url') }),
        access: new EmulatorAccessPolicy({ verification: createPlayerVerification(), effectScreens: () => ['den'], sentGames, fromHome: arrivesFromHome, isPairedScreen: admittedStationRequest, logger }) }));
    } });
  const asStation = request => request.set({ Host: 'station.example', Origin: origin, 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=station-fixture' });
  return { ...fixture, resources, blobs, callService, publishBtPair, stateRepository, station, screen, asStation, sentGames, members };
}
const bytes = request => request.buffer(true).parse((res, done) => { const parts = []; res.on('data', part => parts.push(part)); res.on('end', () => done(null, Buffer.concat(parts))); });
const payload = (description, extra = {}) => ({ expectedRevision: description.head?.revision ?? null, provenance: description.provenance, captureId: 'capture-one', sessionId: 'sitting-one', sequence: 1, snapshot: base64('moment'), battery: base64('battery'), ...extra });

it('serves games and their files only to a member holding the catalog grant', async () => {
  const { as, grant, valid, state, resources } = await emulator();
  const member = as('member');
  const files = [['/engine/cores/example.data', 'engine'], ['/rom' + game, 'example game'], ['/logo/gb', 'logo'], ['/art' + game + '/cover', 'cover'], ['/handheld/files/runner/player.apk', 'app'], ['/handheld/presentation/runner/file?path=overlay.png', 'overlay']];
  const lists = [['/handheld', '/handheld'], ['/handheld/presentation/runner?w=1280&h=720', '/handheld/presentation/{runner}'], ['/input/report-decoders', '/input/report-decoders'], ['/games' + game + '/start', '/games/{system}/{gameId}/start']];
  const all = [...files, ...lists].map(([url]) => base + url);
  for (const url of all) {
    await as(null).get(url).expect(401);
    await member.get(url).expect(403);
    await member.head(url).expect(403);
  }
  for (const port of Object.values(resources)) expect(port).not.toHaveBeenCalled();
  grant('emulator.catalog.read');
  for (const [url, text] of files) expect((await bytes(member.get(base + url)).expect(200)).body.toString()).toBe(text);
  for (const [url, route] of lists) valid('get', base + route, await member.get(base + url).expect(200));
  for (const url of all) await member.head(url).expect(200);
  for (const url of ['/rom' + game, '/handheld/files/runner/player.apk', '/handheld/presentation/runner/file?path=overlay.png']) {
    expect((await bytes(member.get(base + url).set('Range', 'bytes=0-1')).expect(206)).body).toHaveLength(2);
  }
  valid('get', base + '/rom/{system}/{gameId}', await member.get(base + '/rom/gb/none').expect(404));
  valid('get', base + '/engine/{splat}', await member.get(base + '/engine/absent.js').expect(404));
  valid('get', base + '/engine/{splat}', await member.get(base + '/engine/%24bad').expect(400));
  valid('get', base + '/art/{system}/{gameId}/{kind}', await member.get(base + '/art' + game + '/poster').expect(400));
  valid('get', base + '/handheld/presentation/{runner}', await member.get(base + '/handheld/presentation/runner?w=1').expect(400));
  valid('get', base + '/handheld/presentation/{runner}', await member.get(base + '/handheld/presentation/none?w=1280&h=720').expect(404));
  // The catalog opens no progress and nothing an administrator runs.
  for (const url of ['/library', '/save' + game, '/checkpoint' + game, '/saves' + game, '/effects']) await member.get(base + url).expect(403);
  state.current = false;
  resources.getRomResource.mockClear();
  for (const url of all) await member.get(url).expect(403);
  expect(resources.getRomResource).not.toHaveBeenCalled();
});

it('keeps saved games and frozen moments to the person who made them', async () => {
  const { as, grant, revoke, valid, state, resources, blobs } = await emulator();
  const member = as('member'), other = as('other');
  const places = [['save', '/save' + game, base + '/save/{system}/{gameId}'], ['state', '/state' + game + '/auto', base + '/state/{system}/{gameId}/{slot}']];
  const put = (who, url, text = 'my progress') => who.put(base + url).type('application/octet-stream').send(Buffer.from(text));
  for (const [, url] of places) {
    await as(null).get(base + url).expect(401);
    await put(as(null), url).expect(401);
    await as(null).delete(base + url).expect(401);
    await member.get(base + url).expect(403);
    await member.head(base + url).expect(403);
  }
  await member.get(base + '/library').expect(403);
  grant('emulator.history');
  for (const [, url] of places) {
    // Reading does not allow storing or removing.
    await put(member, url).expect(403);
    await member.delete(base + url).expect(403);
    await member.get(base + url).expect(204);
    await member.head(base + url).expect(204);
  }
  const library = valid('get', base + '/library', await member.get(base + '/library').expect(200));
  expect(library.viewer).toEqual({ userId: 'member', screen: null, admitted: true, sent: null, names: { member: 'Player member' } });
  expect(library.games.map(({ id, catalogId, savesHere }) => ({ id, catalogId, savesHere }))).toEqual([
    { id: 'example-quest', catalogId: 'gb/example-quest-usa', savesHere: true }, { id: 'other-quest', catalogId: null, savesHere: true }]);
  await member.head(base + '/library').expect(200);
  revoke('emulator.history');
  grant('emulator.write');
  for (const [kind, url, route] of places) {
    expect(valid('put', route, await put(member, url).expect(200)).bytes).toBe(11);
    expect(blobs.get(kind + '.member').toString()).toBe('my progress');
    valid('put', route, await put(member, url, '').expect(400));
    await member.get(base + url).expect(403);
  }
  grant('emulator.history');
  grant('emulator.history', 'admin');
  grant('emulator.write', 'admin');
  for (const read of [resources.getSaveResource, resources.getStateResource]) read.mockClear();
  // Naming another member is refused, for an administrator holding both grants as well.
  for (const who of [member, as('admin')]) {
    for (const [, url] of places) {
      for (const name of ['user=other', 'userId=other', 'username=other']) {
        expect((await who.get(base + url + '?' + name).expect(403)).text).not.toContain('private');
        await put(who, url + '?' + name, 'overwrite').expect(403);
        await who.delete(base + url + '?' + name).expect(403);
      }
    }
    await who.get(base + '/library?user=other').expect(403);
  }
  expect(resources.getSaveResource).not.toHaveBeenCalled();
  expect(resources.getStateResource).not.toHaveBeenCalled();
  expect([blobs.get('save.other').toString(), blobs.get('state.other').toString()]).toEqual(['other private save', 'other private state']);
  grant('emulator.history', 'other');
  for (const [kind, url, route] of places) {
    expect((await bytes(member.get(base + url)).expect(200)).body.toString()).toBe('my progress');
    expect((await bytes(member.get(base + url + '?user=member')).expect(200)).body.toString()).toBe('my progress');
    expect((await bytes(other.get(base + url)).expect(200)).body.toString()).toBe('other private ' + kind);
    valid('delete', route, await member.delete(base + url).expect(200));
    expect(blobs.has(kind + '.other')).toBe(true);
    expect(blobs.has(kind + '.member')).toBe(false);
  }
  resources.storeSaveArtifact.mockRejectedValueOnce(Object.assign(new Error('Use protected checkpoints'), { code: 'ECHECKPOINTREQUIRED' }));
  valid('put', places[0][2], await put(member, places[0][1]).expect(409));
  state.current = false;
  for (const [, url] of places) {
    await member.get(base + url).expect(403);
    await put(member, url).expect(403);
    await member.delete(base + url).expect(403);
  }
  expect(blobs.size).toBe(2);
});

it('protects each member\'s progress and changes it only with the write grant', async () => {
  const { as, grant, revoke, valid, state } = await emulator();
  const member = as('member'), other = as('other'), route = base + '/checkpoint/{system}/{gameId}';
  const reads = ['', '/history', '/recovery', '/revision/any', '/recovery/revision/any'], writes = [['put', ''], ['post', '/reset'], ['post', '/import'], ['post', '/recover'], ['post', '/repair']];
  for (const url of reads) {
    await as(null).get(points + url).expect(401);
    await member.get(points + url).expect(403);
    await member.head(points + url).expect(403);
  }
  for (const [method, url] of writes) {
    await as(null)[method](points + url).send({}).expect(401);
    await member[method](points + url).send({}).expect(403);
  }
  expect(stored()).toBe(0);
  grant('emulator.history');
  const empty = valid('get', route, await member.get(points).expect(200));
  for (const [method, url] of writes) await member[method](points + url).send(payload(empty)).expect(403);
  expect((await member.get(points)).body.head).toBeNull();
  revoke('emulator.history');
  grant('emulator.write');
  const first = valid('put', route, await member.put(points).send(payload(empty)).expect(200)).head;
  valid('put', route, await member.put(points).send(payload(empty, { captureId: 'late' })).expect(409));
  valid('put', route, await member.put(points).send(payload(empty, { snapshot: 'not base64!' })).expect(400));
  for (const url of reads) await member.get(points + url).expect(403);
  const reset = valid('post', route + '/reset', await member.post(points + '/reset').send(payload({ ...empty, head: first }, { captureId: 'two', sequence: 2 })).expect(200)).head;
  const imported = valid('post', route + '/import', await member.post(points + '/import').send(payload({ ...empty, head: reset }, { captureId: 'three', sequence: 3 })).expect(200)).head;
  const recovered = valid('post', route + '/recover', await member.post(points + '/recover').send(payload({ ...empty, head: imported }, { captureId: 'four', sequence: 4, sourceRevision: first.revision })).expect(200)).head;
  expect(recovered).toMatchObject({ kind: 'recover', restoredFrom: first.revision, snapshot: base64('moment') });
  grant('emulator.history');
  expect(valid('get', route, await member.get(points).expect(200)).head.revision).toBe(recovered.revision);
  expect(valid('get', route + '/history', await member.get(points + '/history').expect(200)).checkpoints).toHaveLength(4);
  valid('get', route + '/revision/{revision}', await member.get(points + '/revision/' + first.revision).expect(200));
  valid('get', route + '/revision/{revision}', await member.get(points + '/revision/absent').expect(404));
  valid('get', route + '/recovery/revision/{revision}', await member.get(points + '/recovery/revision/' + first.revision).expect(200));
  for (const url of ['', '/history', '/recovery', '/revision/' + first.revision, '/recovery/revision/' + first.revision]) await member.head(points + url).expect(200);
  // Another member with every grant sees only their own, and cannot ask for this one.
  for (const account of ['other', 'admin']) {
    grant('emulator.history', account);
    grant('emulator.write', account);
    expect((await as(account).get(points).expect(200)).body.head).toBeNull();
    for (const url of ['', '/history', '/recovery', '/revision/' + first.revision, '/recovery/revision/' + first.revision]) {
      expect((await as(account).get(points + url + '?user=member').expect(403)).text).not.toContain(first.revision);
    }
    for (const [method, url] of writes) await as(account)[method](points + url + '?user=member').send(payload(empty)).expect(403);
  }
  await other.get(points + '/revision/' + first.revision).expect(404);
  // A title kept for one member refuses the others.
  valid('get', route, await other.get(base + '/checkpoint/gb/other-quest').expect(200));
  valid('put', route, await other.put(base + '/checkpoint/gb/other-quest').send({}).expect(409));
  await member.get(base + '/checkpoint/gb/other-quest').expect(403);
  // Damaged progress is reported, then repaired from a chosen point.
  fs.writeFileSync(path.join(directory, '_checkpoints', 'gb', 'member', 'example-quest', 'head.json'), 'damaged');
  valid('get', route, await member.get(points).expect(422));
  const damage = valid('get', route + '/recovery', await member.get(points + '/recovery').expect(200));
  expect(damage).toMatchObject({ damagedHead: true, requiresRepair: true });
  const repair = payload(empty, { captureId: 'five', sequence: 5, sourceRevision: first.revision, expectedHeadToken: damage.headToken });
  valid('post', route + '/repair', await member.post(points + '/repair').send(repair).expect(200));
  const files = stored();
  state.current = false;
  await member.get(points).expect(403);
  for (const [method, url] of writes) await member[method](points + url).send(payload(empty)).expect(403);
  expect(stored()).toBe(files);
});

it('tells a member with the grant whose saved games they may start, and keeps the rest from them', async () => {
  const { as, grant, valid, state, station, screen, asStation, members } = await emulator();
  const route = base + '/games/{system}/{gameId}/players', players = base + '/games' + game + '/players', member = as('member'), other = as('other');
  await as(null).get(players).expect(401);
  await member.get(players).expect(403);
  await member.head(players).expect(403);
  grant('emulator.players.read');
  const people = ['member', 'other'].map(id => ({ id, name: 'Player ' + id, avatar: '/api/v1/static/users/' + id }));
  expect(valid('get', route, await member.get(players).expect(200))).toEqual({ saveMode: 'battery', savesHere: true, ownedBy: null, players: [], mayStartNewFor: people, mayJustPlay: true });
  expect(stored()).toBe(0);
  for (const account of ['member', 'other']) {
    grant('emulator.history', account);
    grant('emulator.write', account);
    await as(account).put(points).send(payload((await as(account).get(points).expect(200)).body)).expect(200);
  }
  await member.head(players).expect(200);
  expect(valid('get', route, await member.get(players).expect(200)).players.map(({ id, mine, has }) => ({ id, mine, has }))).toEqual([
    { id: 'member', mine: true, has: { save: true, moment: true } }, { id: 'other', mine: false, has: { save: true, moment: true } }]);
  // The other member may start nobody else's, and nobody may ask in another's name.
  await other.get(players).expect(403);
  grant('emulator.players.read', 'other');
  expect((await other.get(players).expect(200)).body.players.map(({ id }) => id)).toEqual(['other']);
  await other.get(players + '?user=member').expect(403);
  // A game kept for one member says whose it is.
  const owned = valid('get', route, await member.get(base + '/games/gb/other-quest/players').expect(200));
  expect(owned).toMatchObject({ ownedBy: people[1], mayJustPlay: false, mayStartNewFor: [people[1]] });
  // Damaged progress still has its row.
  fs.writeFileSync(path.join(directory, '_checkpoints', 'gb', 'other', 'example-quest', 'head.json'), 'damaged');
  expect(valid('get', route, await other.get(players).expect(200)).players[0].has).toBeNull();
  valid('get', route, await member.get(base + '/games/gb/none/players').expect(404));
  valid('get', route, await member.get(base + '/games/gb/%24bad/players').expect(400));
  members.readable = false;
  valid('get', route, await member.get(players).expect(503));
  await member.head(players).expect(503);
  members.readable = true;
  // Someone who left the household and is still signed in.
  members.left = 'member';
  expect(valid('get', route, await member.get(players).expect(200))).toMatchObject({ players: [], mayStartNewFor: [], mayJustPlay: true });
  members.left = null;
  station.current = screen();
  await asStation(as(null).get(players)).expect(403);
  state.current = false;
  await member.get(players).expect(403);
});

it('keeps the save list, effect status and pairing to an administrator', async () => {
  const { as, grant, revoke, valid, state, resources, publishBtPair } = await emulator();
  const admin = as('admin'), member = as('member'), lists = [['/saves' + game, '/saves/{system}/{gameId}'], ['/effects', '/effects']];
  for (const action of ['emulator.manage.read', 'emulator.manage.write']) grant(action);
  // A plain member is refused even with the grants.
  for (const who of [member, admin]) {
    for (const [url] of lists) {
      await who.get(base + url).expect(403);
      await who.head(base + url).expect(403);
    }
    await who.post(base + '/bt/pair').send({}).expect(403);
  }
  for (const [url] of lists) await as(null).get(base + url).expect(401);
  await as(null).post(base + '/bt/pair').send({}).expect(401);
  expect(resources.listSaveUsers).not.toHaveBeenCalled();
  expect(publishBtPair).not.toHaveBeenCalled();
  grant('emulator.manage.read', 'admin');
  for (const [url, route] of lists) {
    valid('get', base + route, await admin.get(base + url).expect(200));
    await admin.head(base + url).expect(200);
  }
  await admin.post(base + '/bt/pair').send({}).expect(403);
  revoke('emulator.manage.read', 'admin');
  grant('emulator.manage.write', 'admin');
  await admin.get(base + '/effects').expect(403);
  valid('post', base + '/bt/pair', await admin.post(base + '/bt/pair').send({ durationMs: 5000 }).expect(202));
  expect(publishBtPair.mock.calls).toEqual([[{ requestId: 'pair-1', durationMs: 5000 }]]);
  state.current = false;
  await admin.post(base + '/bt/pair').send({}).expect(403);
  await admin.get(base + '/saves' + game).expect(403);
  expect(publishBtPair).toHaveBeenCalledTimes(1);
});

it('runs a household effect only from a paired screen granted that effect', async () => {
  const { as, grant, valid, callService, stateRepository, station, screen, asStation } = await emulator();
  const route = base + '/effects/{effectId}', enter = { phase: 'enter', game: 'example-quest' };
  const send = (id = 'storm', input = enter) => asStation(as(null).post(base + '/effects/' + id)).send(input);
  await as(null).post(base + '/effects/storm').send(enter).expect(403);
  // A signed-in person is refused with every grant, an administrator too.
  for (const account of ['member', 'admin']) {
    grant('emulator.effect.write', account);
    grant('emulator.manage.write', account);
    await as(account).post(base + '/effects/storm').send(enter).expect(403);
  }
  await send().expect(401);
  station.current = screen();
  await send().expect(403);
  station.current = screen('calm');
  await send().expect(403);
  station.current = { ...screen('storm'), id: 'hall' };
  await send().expect(403);
  station.current = { ...screen('storm'), householdId: 'away' };
  await send().expect(401);
  station.current = screen('storm', 'absent');
  await as(null).post(base + '/effects/storm').set({ Host: 'station.example', 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=station-fixture' }).send(enter).expect(403);
  expect(callService).not.toHaveBeenCalled();
  expect(stateRepository.write).not.toHaveBeenCalled();
  expect(valid('post', route, await send().expect(200)).status).toBe('applying');
  await vi.waitFor(() => expect(stateRepository.write).toHaveBeenCalled());
  expect(callService.mock.calls.map(([domain]) => domain)).toEqual(['scene']);
  valid('post', route, await send('storm', { phase: 'later' }).expect(400));
  valid('post', route, await send('absent').expect(404));
  // The screen's grant opens nothing else, and stops with the grant.
  await asStation(as(null).get(base + '/effects')).expect(403);
  await asStation(as(null).get(base + '/save' + game)).expect(403);
  station.current = screen();
  await send('storm', { phase: 'exit' }).expect(403);
  expect(callService).toHaveBeenCalledTimes(1);
});

it('tells a paired screen, wherever it is, which game was sent to it, whatever device its request names', async () => {
  const { as, valid, station, screen, asStation, sentGames } = await emulator();
  station.current = screen();
  station.current.grants.push({ action: 'activity.record', scope: 'resource', effect: 'allow', resource: { type: 'app', id: 'emulator' } });
  const send = { system: 'gb', gameId: 'example-quest', player: 'member', startedBy: 'other', start: 'new' };
  sentGames.record({ ...send, sendId: 'send-1', screenId: 'den', catalogId: 'gb/example-quest-usa' });
  sentGames.record({ ...send, sendId: 'send-2', screenId: 'elsewhere', catalogId: 'gb/example-quest-usa' });
  const ask = url => asStation(as(null).get(base + url)).set({ 'X-Dayside-Device': 'fleet:elsewhere', 'X-Forwarded-For': '203.0.113.9', 'CF-Connecting-IP': '203.0.113.9' });
  const answer = await ask('/library').expect(200);
  expect(valid('get', base + '/library', answer).viewer).toEqual({ userId: null, screen: 'den', admitted: true, sent: { ...send, sendId: 'send-1' },
    names: { member: 'Player member', other: 'Player other' } });
  await ask('/save' + game + '?user=member').expect(204);
  expect(valid('get', base + '/games/{system}/{gameId}/start', await ask('/games' + game + '/start').expect(200))).toEqual({ allowed: true });
  // Its saves say who sent the game. The save from before someone else sent it is the way back.
  const route = base + '/checkpoint/{system}/{gameId}', saves = '/checkpoint' + game + '?user=member';
  const save = async (startedBy, sessionId) => {
    sentGames.record({ ...send, startedBy, start: 'resume', sendId: sessionId, screenId: 'den', catalogId: 'gb/example-quest-usa' });
    const latest = valid('get', route, await ask(saves).expect(200));
    return valid('put', route, await asStation(as(null).put(base + saves)).send(payload(latest, { captureId: sessionId, sessionId })).expect(200)).head;
  };
  const own = await save('member', 'own');
  expect((await save('other', 'visit')).origin).toMatchObject({ runtime: 'web', actor: 'other', deviceId: 'den' });
  expect(valid('get', route, await ask(saves).expect(200))).toMatchObject({ lastDevice: { id: 'den', name: 'Den TV' },
    restorePoint: { revision: own.revision, actor: 'other', actorName: 'Player other', resumes: 'moment', at: own.capturedAt } });
  await ask('/save/gb/other-quest?user=member').expect(409);
});
