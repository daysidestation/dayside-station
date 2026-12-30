import express from 'express';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { createLocalFileResource } from '#system/http/streamFile.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createGamingRouter } from './server/composition/gamingHttp.mjs';
import { GamingMediaService } from './server/application/GamingMediaService.mjs';
import { createGamingApiModule } from './server/composition/gamingApi.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

const base = '/api/v1/gaming', origin = 'https://station.example';
const logger = { debug() {}, info() {}, warn() {}, error() {} };
let directory;
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gaming-contract-')); });
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));
/** Saved games, drawings and receipts below the temporary folder. */
const stored = () => fs.readdirSync(directory, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile() && !entry.name.endsWith('.png')).length;
const stroke = { ink: '#336699', width: 4, points: [{ x: 10, y: 12, pressure: 0.5 }] };
const teams = [{ id: 'red', name: 'Red', members: [] }, { id: 'blue', name: 'Blue', members: [] }];

/** The installed game services over temporary folders, made-up games and a printer spy. */
async function gaming() {
  const surfaces = presenter => [{ id: 'party-games', presenter, authority_modes: ['remote', 'ephemeral'] }];
  const manifests = [{ id: 'dice', version: 1, hash: 'b'.repeat(64), title: 'Example dice', surfaces: surfaces('dice') }, { id: 'jeopardy', version: 1, hash: 'c'.repeat(64), title: 'Example quiz', setup: { kind: 'teams' }, surfaces: surfaces('jeopardy') }];
  const definitions = {
    'dice:example': { title: 'Example dice', rule_module: { id: 'dice', version: 1 }, experience: { id: 'dice', version: 1 }, default_notation: '1d6' },
    'jeopardy:example': { title: 'Example quiz', rule_module: { id: 'jeopardy', version: 1 }, experience: { id: 'jeopardy', version: 1 }, rounds: [{ name: 'Round', mode: 'turns', categories: [{ name: 'Topic', clues: [{ value: 100, clue: 'Question', answer: 'Private answer' }] }] }], final: { category: 'Last', clue: 'Question', answer: 'Private answer' } },
  };
  const load = id => definitions[id] ? { definition: definitions[id], hash: (id[0] === 'd' ? 'd' : 'e').repeat(64), artifacts: { rules_definition: { id, hash: (id[0] === 'd' ? 'd' : 'e').repeat(64) } } } : null;
  const definitionStore = { getCurrent: vi.fn(async id => load(id)), pin: vi.fn(async loaded => loaded), getPinned: vi.fn(async hash => definitions[hash[0] === 'd' ? 'dice:example' : 'jeopardy:example']) };
  const manifestStore = { get: id => manifests.find(row => row.id === id) ?? null, list: vi.fn(() => manifests) };
  const entries = [{ id: 'dice:example', definition_id: 'dice:example', content_id: 'example', experience_id: 'dice', title: 'Example dice', valid: true, notes: 'host only' }, { id: 'broken', definition_id: 'broken', experience_id: null, title: 'broken', valid: false, error: 'example' }];
  const partyGamesCatalog = { listCatalog: vi.fn(() => entries), listSets: vi.fn(() => entries.slice(0, 1)), getSet: vi.fn(() => ({ title: 'Example dice' })),
    getConfig: vi.fn(() => ({ buzzers: [], household_members: [{ id: 'player-one', name: 'Private member', avatar: null }], named_guests: [], team_presets: [], defaults: { timer_seconds: 12, mute: false }, sounds: { pack: 'classic' }, ai: {}, printing: { host: null, port: 631, auto_print_once_per_session: false } })) };
  const picture = path.join(directory, 'picture.png');
  fs.writeFileSync(picture, 'picture');
  const resource = createLocalFileResource(picture);
  const media = { getCatalog: vi.fn(id => id === 'example-pack' ? { schema_version: 1, pack: { id }, assets: { knight: { status: 'approved', source: 'private source' }, draft: { status: 'draft' } } } : null),
    getAssetImage: vi.fn((_pack, id) => id === 'knight' ? { kind: 'found', value: { resource, contentHash: 'example-hash' } } : { kind: 'not_found' }), getPartyMedia: vi.fn(id => id === 'example/picture.png' ? { kind: 'found', value: { resource } } : { kind: 'not_found' }) };
  const printer = { print: vi.fn(async () => ({ ok: true })) }, broadcastEvent = vi.fn(), station = { current: null };
  const folder = name => path.join(directory, name);
  const fixture = await routerFixture({ owner: '__app_modules/games/party-games', count: 45, owned: row => row.operation.split(' ')[1].startsWith(base + '/'),
    mount: app => {
      app.set('trust proxy', 'loopback');
      const gate = roomAccess({ sharedScreen: sharedScreenPolicy, registry: { verifyStation: async token => token === 'station-fixture' ? station.current : null }, scopedAuth: { routes: { enabledFor: () => true } }, installationHousehold: 'home' });
      app.use('/api/v1', (req, res, next) => gate(req, res, next));
      // The admin account stands for a game host. The host role is separate from the household grant.
      app.use((req, _res, next) => { if (req.user?.sub === 'admin') req.roles = ['gaming-host']; next(); });
      const module = createGamingApiModule({ definitionStore, manifestStore, partyGamesCatalog, printer, logger, broadcastEvent, snapshotsDir: folder('snapshots'), journalsDir: folder('journals'), effectsDir: folder('effects'), drawingCheckpointsDir: folder('drawings') });
      app.use(base, createGamingRouter({ hostScreens: () => [{ id: 'den', name: 'Den', online: true, game: null }], gamingApplication: module.gamingApplication, gamingDiagnostics: module.gamingDiagnostics, gamingSessionRestarts: module.gamingSessionRestarts, ruleErrors: module.ruleErrors, gamingMediaService: new GamingMediaService({ repository: media }), broadcastEvent, logger }));
    } });
  const asStation = request => request.set({ Host: 'station.example', Origin: origin, 'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=station-fixture' });
  return { ...fixture, definitionStore, manifestStore, partyGamesCatalog, media, printer, broadcastEvent, station, asStation };
}
const move = (revision, actor, id = 'move-' + revision) => ({ command_id: id, actor_id: actor, expected_revision: revision, logical_time: 1000 + revision, command: { type: 'dice.roll' } });

it('shows games to a granted member and answers and members only to a game host', async () => {
  const { as, grant, valid, state, definitionStore, manifestStore, partyGamesCatalog, media } = await gaming();
  const open = [['/catalog?surface=party-games', '/catalog'], ['/experiences', '/experiences'], ['/experiences/dice/manifest', '/experiences/{experienceId}/manifest'], ['/launch/dice:example?surface=party-games', '/launch/{definitionId}'], ['/assets/example-pack', '/assets/{packId}']];
  const files = ['/media/example/picture.png', '/assets/example-pack/knight/image'];
  const hosted = [['/definitions/jeopardy:example', '/definitions/{definitionId}'], ['/experiences/dice/content', '/experiences/{experienceId}/content'], ['/experiences/dice/content/example', '/experiences/{experienceId}/content/{contentId}'], ['/environments/party-games/catalog', '/environments/party-games/catalog'], ['/environments/party-games/profile', '/environments/party-games/profile'], ['/diagnostics/sessions', '/diagnostics/sessions']];
  const all = [...open.map(([url]) => url), ...files, ...hosted.map(([url]) => url)].map(url => base + url);
  for (const url of all) {
    await as(null).get(url).expect(401);
    // An administrator receives these by default, so ordinary members prove the refusal.
    for (const account of ['member', 'other']) {
      await as(account).get(url).expect(403);
      await as(account).head(url).expect(403);
    }
  }
  for (const port of [definitionStore.getCurrent, manifestStore.list, ...Object.values(partyGamesCatalog), ...Object.values(media)]) expect(port).not.toHaveBeenCalled();
  grant('gaming.read');
  grant('gaming.read', 'admin');
  const member = as('member'), admin = as('admin');
  const profilePath = base + '/environments/party-games/profile';
  await member.get(profilePath + '?view=screens').expect(403);
  expect(valid('get', profilePath, await admin.get(profilePath + '?view=screens').expect(200))).toEqual({
    screens: [{ id: 'den', name: 'Den', online: true, game: null }],
  });
  for (const [url, route] of open) {
    valid('get', base + route, await member.get(base + url).expect(200));
    await member.head(base + url).expect(200);
  }
  for (const url of files) {
    expect((await member.get(base + url).expect(200)).body.toString()).toBe('picture');
    await member.head(base + url).expect(200);
    await member.get(base + url).set('Range', 'bytes=0-1').expect(206);
  }
  await member.get(base + files[1]).set('If-None-Match', '"example-hash"').expect(304);
  expect((await member.get(base + '/assets/example-pack')).body.assets).toEqual({ knight: { status: 'approved', image_url: base + '/assets/example-pack/knight/image' } });
  valid('get', base + '/assets/{packId}', await member.get(base + '/assets/none').expect(404));
  valid('get', base + '/assets/{packId}/{assetId}/image', await member.get(base + '/assets/example-pack/none/image').expect(404));
  valid('get', base + '/media/{splat}', await member.get(base + '/media/none.png').expect(404));
  valid('get', base + '/launch/{definitionId}', await member.get(base + '/launch/none').expect(404));
  valid('get', base + '/launch/{definitionId}', await member.get(base + '/launch/dice:example?surface=none').expect(422));
  valid('get', base + '/experiences/{experienceId}/manifest', await member.get(base + '/experiences/none/manifest').expect(404));
  for (const [url, route] of hosted) {
    expect((await member.get(base + url).expect(403)).text).not.toContain('Private');
    valid('get', base + route, await admin.get(base + url).expect(200));
    await admin.head(base + url).expect(200);
  }
  valid('get', base + '/definitions/{definitionId}', await admin.get(base + '/definitions/none').expect(404));
  state.current = false;
  for (const url of all) for (const account of ['member', 'other']) await as(account).get(url).expect(403);
});

it('gives a paired party screen game titles and no household members', async () => {
  const { as, valid, station, asStation, partyGamesCatalog } = await gaming();
  const catalog = base + '/environments/party-games/catalog', profile = base + '/environments/party-games/profile';
  await asStation(as(null).get(catalog)).expect(401);
  const screen = app => ({ kind: 'device', id: 'den', householdId: 'home', credentialId: 'den-credential', version: 1, grants: [{ action: 'room.view', scope: 'resource', effect: 'allow', resource: { type: 'app', id: app } }] });
  station.current = screen('emulator');
  for (const url of [catalog, profile]) await asStation(as(null).get(url)).expect(403);
  expect(partyGamesCatalog.listCatalog).not.toHaveBeenCalled();
  station.current = screen('party-games');
  expect((await asStation(as(null).get(profile + '?view=screens')).expect(200)).body).toEqual({ teams: [], members: [] });
  expect(valid('get', catalog, await asStation(as(null).get(catalog)).expect(200)).entries).toEqual([{ id: 'dice:example', definition_id: 'dice:example', content_id: 'example', experience_id: 'dice', title: 'Example dice', valid: true }]);
  expect(valid('get', profile, await asStation(as(null).get(profile)).expect(200))).toEqual({ teams: [], members: [] });
  expect(partyGamesCatalog.getConfig).not.toHaveBeenCalled();
  for (const url of ['/catalog', '/definitions/dice:example', '/diagnostics/sessions']) await asStation(as(null).get(base + url)).expect(403);
  await asStation(as(null).post(base + '/sessions')).send({ definition_id: 'dice:example' }).expect(403);
});

it('changes games only with the write grant and shows a session only to its players and hosts', async () => {
  const { as, grant, revoke, valid, state, printer, broadcastEvent } = await gaming();
  const member = as('member'), admin = as('admin'), other = as('other');
  const mine = { definition_id: 'dice:example', surface_id: 'party-games', participants: [{ id: 'member' }] };
  const one = base + '/sessions/{sessionId}', practice = base + '/diagnostics/sessions/{sessionId}';
  const writes = [['post', '/sessions', mine], ['post', '/sessions/any/commands', move(0, 'member')], ['post', '/sessions/any/restart'], ['post', '/sessions/any/close'], ['put', '/sessions/any/drawing-checkpoint', { strokes: [stroke] }], ['delete', '/sessions/any/drawing-checkpoint'], ['post', '/sessions/any/host-packet/print'],
    ['post', '/diagnostics/sessions', mine], ['post', '/diagnostics/sessions/any/advance', { command: { type: 'dice.roll' } }], ['patch', '/diagnostics/sessions/any/state', { patch: {} }], ['delete', '/diagnostics/sessions/any']];
  const refused = async (accounts, expected) => { for (const account of accounts) for (const [method, url, input] of writes) await as(account)[method](base + url).send(input ?? {}).expect(expected); };
  await refused([null], 401);
  await refused(['member', 'other'], 403);
  grant('gaming.read');
  grant('gaming.read', 'admin');
  await refused(['member', 'other'], 403);
  expect(stored()).toBe(0);
  expect(broadcastEvent).not.toHaveBeenCalled();
  for (const account of ['member', 'other']) revoke('gaming.read', account);
  for (const account of ['member', 'admin', 'other']) grant('gaming.write', account);

  const id = valid('post', base + '/sessions', await member.post(base + '/sessions').send(mine).expect(201)).header.session_id, url = base + '/sessions/' + id;
  valid('post', base + '/sessions', await member.post(base + '/sessions').send({}).expect(400));
  valid('post', base + '/sessions', await member.post(base + '/sessions').send({ ...mine, session_id: 'chosen' }).expect(400));
  valid('post', base + '/sessions', await member.post(base + '/sessions').send({ ...mine, definition_id: 'none' }).expect(404));
  await member.post(base + '/sessions').send({ ...mine, participants: [{ id: 'other' }] }).expect(403);
  await member.get(url).expect(403);
  valid('post', one + '/commands', await member.post(url + '/commands').send(move(0, 'member')).expect(200));
  valid('post', one + '/commands', await member.post(url + '/commands').send(move(0, 'member', 'late')).expect(409));
  valid('post', one + '/commands', await member.post(url + '/commands').send({}).expect(400));
  valid('post', one + '/commands', await member.post(url + '/commands').send({ ...move(1, 'member'), command: { type: 'dice.none' } }).expect(422));
  // Another member with the same grant can neither play nor speak for the player.
  await other.post(url + '/commands').send(move(1, 'member')).expect(403);
  await other.post(url + '/commands').send(move(1, 'other')).expect(403);
  for (const account of ['member', 'other', 'admin']) grant('gaming.read', account);
  expect(valid('get', one, await member.get(url).expect(200)).header.revision).toBe(1);
  valid('get', one, await admin.get(url).expect(200));
  await member.head(url).expect(200);
  await other.get(url).expect(403);
  valid('get', one, await member.get(base + '/sessions/none').expect(404));

  // Drawings, the answer sheet, comments and ending a game.
  const drawing = url + '/drawing-checkpoint';
  for (const who of [member, other]) {
    await who.get(drawing).expect(403);
    await who.put(drawing).send({ strokes: [stroke] }).expect(403);
    await who.delete(drawing).expect(403);
    await who.get(url + '/effects').expect(403);
    for (const action of ['/restart', '/close', '/host-packet/print']) await who.post(url + action).send({}).expect(403);
  }
  expect(printer.print).not.toHaveBeenCalled();
  valid('put', one + '/drawing-checkpoint', await admin.put(drawing).send({ strokes: [stroke] }).expect(200));
  valid('put', one + '/drawing-checkpoint', await admin.put(drawing).send({ strokes: 'none' }).expect(500));
  expect(valid('get', one + '/drawing-checkpoint', await admin.get(drawing).expect(200)).strokes).toEqual([stroke]);
  await admin.head(drawing).expect(200);
  valid('delete', one + '/drawing-checkpoint', await admin.delete(drawing).expect(200));
  valid('get', one + '/effects', await admin.get(url + '/effects').expect(200));
  await admin.head(url + '/effects').expect(200);
  valid('post', one + '/restart', await admin.post(url + '/restart').expect(422));
  const quiz = valid('post', base + '/sessions', await admin.post(base + '/sessions').send({ definition_id: 'jeopardy:example', surface_id: 'party-games', seats: teams, setup: { teams } }).expect(201)).header.session_id;
  valid('post', base + '/sessions', await admin.post(base + '/sessions').send({ definition_id: 'jeopardy:example', surface_id: 'party-games' }).expect(422));
  expect(valid('post', one + '/host-packet/print', await admin.post(base + '/sessions/' + quiz + '/host-packet/print').expect(200)).status).toBe('printed');
  expect(printer.print).toHaveBeenCalledTimes(1);
  const next = valid('post', one + '/restart', await admin.post(base + '/sessions/' + quiz + '/restart').expect(201)).header.session_id;
  expect(valid('get', one, await admin.get(base + '/sessions/' + quiz).expect(200)).replacementSessionId).toBe(next);
  expect(valid('post', one + '/close', await admin.post(url + '/close').send({}).expect(200)).header.status).not.toBe('active');

  // Practice sessions belong to hosts.
  const input = { definition_id: 'dice:example', participants: [{ id: 'member' }] };
  await member.post(base + '/diagnostics/sessions').send(input).expect(403);
  const trial = valid('post', base + '/diagnostics/sessions', await admin.post(base + '/diagnostics/sessions').send(input).expect(201)).header.session_id, place = base + '/diagnostics/sessions/' + trial;
  await member.get(place).expect(403);
  await member.post(place + '/advance').send({ command: { type: 'dice.roll' } }).expect(403);
  await member.patch(place + '/state').send({ patch: { roll_count: 9 } }).expect(403);
  await member.delete(place).expect(403);
  valid('post', practice + '/advance', await admin.post(place + '/advance').send({ command: { type: 'dice.roll' } }).expect(200));
  valid('post', practice + '/advance', await admin.post(place + '/advance').send({}).expect(400));
  expect(valid('patch', practice + '/state', await admin.patch(place + '/state').send({ patch: { roll_count: 9 } }).expect(200)).state.roll_count).toBe(9);
  valid('patch', practice + '/state', await admin.patch(place + '/state').send({}).expect(400));
  valid('get', practice, await admin.get(place).expect(200));
  await admin.head(place).expect(200);
  expect(valid('get', base + '/diagnostics/sessions', await admin.get(base + '/diagnostics/sessions').expect(200)).sessions).toHaveLength(1);
  valid('delete', practice, await admin.delete(place).expect(200));
  valid('get', practice, await admin.get(place).expect(404));

  const files = stored();
  broadcastEvent.mockClear();
  state.current = false;
  await refused(['member', 'other'], 403);
  await member.get(url).expect(403);
  expect(stored()).toBe(files);
  expect(broadcastEvent).not.toHaveBeenCalled();
});

it('returns only screens for a network game host without a signed-in person', async () => {
  const hostScreens = vi.fn(() => [{ id: 'den', name: 'Den', online: true, game: null }]);
  const app = express();
  app.use((req, res, next) => {
    if (req.headers.station) req.screen = { shared: true };
    else req.roles = ['sysadmin'];
    next();
  });
  app.use(base, createGamingRouter({ hostScreens, gamingApplication: {} }));
  const path = base + '/environments/party-games/profile?view=screens';
  await request(app).get(path).expect(200, { screens: [{ id: 'den', name: 'Den', online: true, game: null }] });
  await request(app).get(path).set('station', 'yes').expect(200, { screens: [] });
  expect(hostScreens).toHaveBeenCalledTimes(1);
});
