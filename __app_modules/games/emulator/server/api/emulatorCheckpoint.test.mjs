// @vitest-environment node
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from '../../../../../tests/_lib/memory-http/request.mjs';
import { createEmulatorRouter } from './emulator.mjs';
import { createEmulatorCheckpointRouter } from './emulatorCheckpoint.mjs';
import { EmulatorAccessPolicy, createPlayerVerification } from '../application/EmulatorAccessPolicy.mjs';
import { createSentGames } from '../application/sentGames.mjs';
import { EmulatorCheckpointService } from '../application/EmulatorCheckpointService.mjs';
import { FilesystemEmulatorCheckpointRepository } from '../adapters/FilesystemEmulatorCheckpointRepository.mjs';
import { FilesystemEmulatorAssetRepository } from '../adapters/FilesystemEmulatorAssetRepository.mjs';
import { FilesystemEmulatorSaveRepository } from '../adapters/FilesystemEmulatorSaveRepository.mjs';
let root, app, tv, parent, sentGames;
const url = '/api/v1/emulator/checkpoint/gb/example-quest?user=user_5';
const bytes = label => Buffer.from(label).toString('base64');
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'emulator-checkpoint-api-'));
  const resource = text => ({ open: () => Readable.from([Buffer.from(text)]) });
  const service = new EmulatorCheckpointService({
    checkpointRepository: new FilesystemEmulatorCheckpointRepository({ emulationDir: root }),
    saveRepository: new FilesystemEmulatorSaveRepository({ emulationDir: root }),
    makeId: randomUUID,
    assetRepository: { getResourceDigest: FilesystemEmulatorAssetRepository.prototype.getResourceDigest, getRomResource: () => resource('rom'), getEngineResource: () => resource('core') },
    loadConfig: () => ({ systems: { gb: { core: 'gb' } }, games: [{ id: 'example-quest', system: 'gb', saveMode: 'battery', saveOwner: 'user_5' }] }),
  });
  // A screen nobody signs in on, which may keep only the saves of games sent to it.
  sentGames = createSentGames({});
  tv = express();
  tv.use((req, _res, next) => { req.screen = { id: 'office-tv' }; next(); });
  tv.use('/api/v1/emulator', createEmulatorRouter({ access: new EmulatorAccessPolicy({ verification: createPlayerVerification(), sentGames, fromHome: () => true }), emulatorResources: {}, emulatorLibrary: { getLibrary: () => ({ games: [] }) }, checkpointService: service }));
  // A parent on their own computer, who may open user_5's games without a send.
  parent = express();
  parent.use((req, _res, next) => { Object.assign(req, { user: { sub: 'adult-a' }, deviceId: 'browser:one', deviceIdSource: 'header' }); next(); });
  parent.use('/api/v1/emulator', createEmulatorRouter({ access: new EmulatorAccessPolicy({ verification: createPlayerVerification(), mayStartFor: () => true }), emulatorResources: {}, emulatorLibrary: { getLibrary: () => ({ games: [] }) }, checkpointService: service }));
  app = express();
  // Signed in as the save owner: the access policy lets a person touch their own saves.
  app.use((req, _res, next) => { req.user = { sub: 'user_5' }; next(); });
  app.use('/api/v1/emulator', createEmulatorRouter({ access: new EmulatorAccessPolicy({ verification: createPlayerVerification() }), emulatorResources: {}, emulatorLibrary: { getLibrary: () => ({ games: [] }) }, checkpointService: service }));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
const payload = (description, extra = {}) => ({
  expectedRevision: description.head?.revision ?? null, provenance: description.provenance,
  captureId: 'capture-one', sessionId: 'session-one', sequence: 1,
  snapshot: bytes('state-one'), battery: bytes('battery-one'), ...extra,
});
describe('checkpoint HTTP contract with real persistence', () => {
  it('offers explicit sealed recovery when the current pointer is damaged, using a compare-and-swap token', async () => {
    const empty = (await request(app).get(url)).body;
    const first = (await request(app).put(url).send(payload(empty))).body.head;
    const second = (await request(app).put(url).send(payload({ ...empty, head: first }, { captureId: 'second', sequence: 2, snapshot: bytes('state-two') }))).body.head;
    const headFile = path.join(root, '_checkpoints', 'gb', 'user_5', 'example-quest', 'head.json');
    fs.writeFileSync(headFile, 'damaged-pointer');
    expect((await request(app).get(url)).status).toBe(422);
    const inspection = await request(app).get(url.replace('?', '/recovery?'));
    expect(inspection.status).toBe(200); expect(inspection.headers['cache-control']).toBe('no-store');
    expect(inspection.body.damagedHead).toBe(true);
    expect(inspection.body.checkpoints.filter(item => item.usable)).toHaveLength(2);
    expect(inspection.body.provenance).toEqual(empty.provenance);
    const selected = await request(app).get(url.replace('?', `/recovery/revision/${first.revision}?`));
    expect(selected.status).toBe(200); expect(selected.body.head.snapshot).toBe(first.snapshot);
    const body = { ...payload(empty, { captureId: 'repaired', sequence: 3 }), sourceRevision: first.revision, expectedHeadToken: inspection.body.headToken };
    expect((await request(app).post(url.replace('?', '/repair?')).send({ ...body, expectedHeadToken: 'wrong' })).status).toBe(409);
    const repaired = await request(app).post(url.replace('?', '/repair?')).send(body);
    expect(repaired.status).toBe(200); expect(repaired.body.head.snapshot).toBe(first.snapshot);
    expect(repaired.body.head.restoredFrom).toBe(first.revision);
    const preserved = await request(app).get(url.replace('?', `/recovery/revision/${second.revision}?`));
    expect(preserved.body.head.snapshot).toBe(second.snapshot);
    expect((await request(app).get(url.replace('?', '/recovery?').replace('user_5', 'user_4'))).status).toBe(403);
  });
  it('repairs from an explicitly imported local branch when no current pointer can be read', async () => {
    const empty = (await request(app).get(url)).body;
    const first = (await request(app).put(url).send(payload(empty))).body.head;
    fs.unlinkSync(path.join(root, '_checkpoints', 'gb', 'user_5', 'example-quest', 'head.json'));
    const imported = await request(app).post(url.replace('?', '/repair?')).send(payload(empty, {
      captureId: 'local-repair', intent: 'import', sourceRevision: null, expectedHeadToken: 'missing', snapshot: bytes('local-progress'),
    }));
    expect(imported.status).toBe(200); expect(imported.body.head.kind).toBe('import');
    expect(imported.body.head.snapshot).toBe(bytes('local-progress'));
    expect((await request(app).get(url.replace('?', `/recovery/revision/${first.revision}?`))).body.head.snapshot).toBe(first.snapshot);
  });
  it('preserves a legacy baseline before presenting recovery or claim choices', async () => {
    const saves = path.join(root, 'gb', 'saves', 'user_5'); fs.mkdirSync(saves, { recursive: true });
    fs.writeFileSync(path.join(saves, 'example-quest.srm'), 'legacy-battery');
    const result = await request(app).get(url.replace('?', '/recovery?'));
    expect(result.status).toBe(200); expect(result.body.checkpoints).toHaveLength(1);
    expect(result.body.checkpoints[0].kind).toBe('baseline');
    const selected = await request(app).get(url.replace('?', `/recovery/revision/${result.body.checkpoints[0].revision}?`));
    expect(selected.body.head.battery).toBe(bytes('legacy-battery'));
    expect(fs.readFileSync(path.join(saves, 'example-quest.srm'), 'utf8')).toBe('legacy-battery');
  });
  it('explicitly repairs damaged protection metadata while preserving the chosen point and damaged marker', async () => {
    const empty = (await request(app).get(url)).body;
    const first = (await request(app).put(url).send(payload(empty))).body.head;
    const directory = path.join(root, '_checkpoints', 'gb', 'user_5', 'example-quest');
    fs.writeFileSync(path.join(directory, 'protected.json'), 'damaged-marker');
    expect((await request(app).get(url)).status).toBe(422);
    const inspection = await request(app).get(url.replace('?', '/recovery?'));
    expect(inspection.status).toBe(200); expect(inspection.body.damagedHead).toBe(false); expect(inspection.body.requiresRepair).toBe(true);
    const result = await request(app).post(url.replace('?', '/repair?')).send(payload(empty, { captureId: 'marker-repair', sequence: 2,
      sourceRevision: first.revision, expectedHeadToken: inspection.body.headToken }));
    expect(result.status).toBe(200); expect(result.body.head.snapshot).toBe(first.snapshot);
    expect((await request(app).get(url)).status).toBe(200);
    const damaged = fs.readdirSync(path.join(directory, 'damaged')).filter(file => file.startsWith('protected-'));
    expect(damaged).toHaveLength(1); expect(fs.readFileSync(path.join(directory, 'damaged', damaged[0]), 'utf8')).toBe('damaged-marker');
  });
  it('never answers with the words of the file system, which hold paths of the server', async () => {
    const { ENOENT } = os.constants.errno;
    const failing = express();
    failing.use('/checkpoint', createEmulatorCheckpointRouter({ logger: { warn() {}, error() {} }, service: { read: async () => { throw Object.assign(new Error("ENOENT: no such file or directory, open '/srv/games/rom.gb'"),
      { code: 'ENOENT', errno: -ENOENT, syscall: 'open', path: '/srv/games/rom.gb' }); } } }));
    const answer = await request(failing).get('/checkpoint/gb/example-quest?user=user_5');
    expect(answer.status).toBe(404);
    expect(answer.body).toEqual({ code: 'ENOENT', error: 'A file of this game is missing on the server' });
  });
  it('takes when a save was captured from the device, and nothing but a time', async () => {
    const empty = (await request(app).get(url)).body;
    const first = (await request(app).put(url).send(payload(empty, { capturedAt: '2020-01-02T03:04:05.000Z' }))).body.head;
    expect(first.capturedAt).toBe('2020-01-02T03:04:05.000Z');
    const second = (await request(app).put(url).send(payload({ ...empty, head: first }, { captureId: 'second', sequence: 2, capturedAt: ['2020-01-02'], batteryAt: '2020-01-01T00:00:00.000Z', oneCapture: true }))).body.head;
    expect(second.capturedAt).toBe(second.createdAt);
    expect(second).not.toHaveProperty('batteryAt'); expect(second).not.toHaveProperty('oneCapture');
  });
  it('reads absent progress and round-trips an atomic checkpoint without caching', async () => {
    const empty = await request(app).get(url);
    expect(empty.status).toBe(200);
    expect(empty.headers['cache-control']).toBe('no-store');
    expect(empty.body.head).toBeNull();
    const put = await request(app).put(url).send(payload(empty.body));
    expect(put.status).toBe(200);
    expect(put.headers['cache-control']).toBe('no-store');
    const loaded = await request(app).get(url);
    expect(loaded.body.head.revision).toBe(put.body.head.revision);
    expect(loaded.body.head.snapshot).toBe(bytes('state-one'));
    expect(loaded.body.head.battery).toBe(bytes('battery-one'));
  });
  it('rejects a stale client, retains history and supports an explicit reset/recovery', async () => {
    const empty = (await request(app).get(url)).body;
    const first = await request(app).put(url).send(payload(empty));
    expect(first.status).toBe(200);
    const reset = await request(app).post(url.replace('?','/reset?')).send(payload({ ...empty, head: first.body.head }, { captureId: 'reset', sequence: 2 }));
    expect(reset.status).toBe(200);
    expect(reset.body.head.kind).toBe('reset');
    const stale = await request(app).put(url).send(payload({ ...empty, head: first.body.head }, { captureId: 'stale', sequence: 3 }));
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('ECHECKPOINTCONFLICT');
    expect(stale.headers['cache-control']).toBe('no-store');
    const recover = await request(app).post(url.replace('?', '/recover?')).send(payload({ ...empty, head: reset.body.head }, { captureId: 'recover', sequence: 3, sourceRevision: first.body.head.revision }));
    expect(recover.status).toBe(200);
    expect(recover.body.head.snapshot).toBe(bytes('state-one'));
    const history = await request(app).get(url.replace('?', '/history?'));
    expect(history.status).toBe(200);
    expect(history.body.checkpoints).toHaveLength(3);
    expect(history.body.checkpoints[0]).not.toHaveProperty('snapshot');
  });
  it('handles game-sized JSON before the default small JSON parser', async () => {
    const empty = (await request(app).get(url)).body;
    const snapshot = Buffer.alloc(200_000, 17).toString('base64');
    const put = await request(app).put(url).send(payload(empty, { snapshot }));
    expect(put.status).toBe(200);
    expect((await request(app).get(url)).body.head.snapshot).toBe(snapshot);
  });
  it('refuses invalid base64, missing bytes and unconditional writes', async () => {
    const empty = (await request(app).get(url)).body;
    for (const extra of [{ snapshot: 'not base64!' }, { battery: null }, { expectedRevision: undefined }]) {
      const result = await request(app).put(url).send(payload(empty, extra));
      expect(result.status).toBe(400);
    }
    expect((await request(app).get(url)).body.head).toBeNull();
  });
  it('refuses another owner and unsafe identities before touching progress', async () => {
    expect((await request(app).get(url.replace('user_5','user_4'))).status).toBe(403);
    expect((await request(app).get(url.replace('user=user_5','user=..'))).status).toBe(400);
    expect((await request(app).get(url.replace('gb/example-quest', 'gba/example-quest'))).status).toBe(404);
  });
  it('rejects oversized individual artifacts while preserving the current checkpoint', async () => {
    const empty = (await request(app).get(url)).body;
    const first = await request(app).put(url).send(payload(empty));
    const tooLarge = Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64');
    const result = await request(app).put(url).send(payload({ ...empty, head: first.body.head }, { snapshot: tooLarge, captureId: 'huge', sequence: 2 }));
    expect(result.status).toBe(413);
    expect((await request(app).get(url)).body.head.revision).toBe(first.body.head.revision);
  });
  it('imports battery progress explicitly and invalidates writers from before the import', async () => {
    const empty = (await request(app).get(url)).body;
    const first = (await request(app).put(url).send(payload(empty))).body.head;
    const imported = await request(app).post(url.replace('?', '/import?')).send(payload({ ...empty, head: first }, {
      captureId: 'imported', sequence: 2, snapshot: null, battery: bytes('imported-progress'),
    }));
    expect(imported.status).toBe(200);
    expect(imported.body.head.kind).toBe('import');
    expect(imported.body.head.battery).toBe(bytes('imported-progress'));
    const stale = await request(app).put(url).send(payload({ ...empty, head: first }, { captureId: 'before-import', sequence: 3 }));
    expect(stale.status).toBe(409);
    expect((await request(app).get(url)).body.head.revision).toBe(imported.body.head.revision);
  });

  it('starts a sent game anew once: a refused reset keeps "new", an accepted one turns it to "resume"', async () => {
    const start = async () => (await request(tv).get('/api/v1/emulator/library')).body.viewer.sent.start;
    expect((await request(tv).get(url)).body.code).toBe('game_not_sent');
    sentGames.record({ sendId: 'send-1', screenId: 'office-tv', system: 'gb', gameId: 'example-quest', catalogId: 'gb/example-quest-usa', player: 'user_5', startedBy: 'user_5', start: 'new' });
    const empty = (await request(tv).get(url)).body;
    const first = (await request(tv).put(url).send(payload(empty))).body.head;
    expect((await request(tv).post(url.replace('?', '/reset?')).send(payload(empty, { captureId: 'stale', sequence: 2 }))).status).toBe(409);
    expect(await start()).toBe('new');
    expect((await request(tv).post(url.replace('?', '/reset?')).send(payload({ ...empty, head: first }, { captureId: 'reset', sequence: 3 }))).status).toBe(200);
    expect(await start()).toBe('resume');
  });
  it('counts a new game over a damaged save as started too', async () => {
    sentGames.record({ sendId: 'send-1', screenId: 'office-tv', system: 'gb', gameId: 'example-quest', catalogId: 'gb/example-quest-usa', player: 'user_5', startedBy: 'user_5', start: 'new' });
    const empty = (await request(tv).get(url)).body;
    await request(tv).put(url).send(payload(empty));
    fs.writeFileSync(path.join(root, '_checkpoints', 'gb', 'user_5', 'example-quest', 'head.json'), 'damaged');
    const inspection = (await request(tv).get(url.replace('?', '/recovery?'))).body;
    const repaired = await request(tv).post(url.replace('?', '/repair?')).send({ ...payload(empty, { captureId: 'anew', sequence: 2 }),
      intent: 'reset', sourceRevision: null, snapshot: null, battery: null, expectedRevision: inspection.currentRevision, expectedHeadToken: inspection.headToken });
    expect(repaired.status).toBe(200);
    expect(sentGames.newest('office-tv').start).toBe('resume');
  });
  it('accepts a reset for a player who has saved nothing yet, so a new game always starts the same way', async () => {
    sentGames.record({ sendId: 'send-1', screenId: 'office-tv', system: 'gb', gameId: 'example-quest', catalogId: 'gb/example-quest-usa', player: 'user_5', startedBy: 'user_5', start: 'new' });
    const empty = (await request(tv).get(url)).body;
    expect(empty.head).toBeNull();
    expect((await request(tv).post(url.replace('?', '/reset?')).send(payload(empty, { captureId: 'reset' }))).status).toBe(200);
    expect(sentGames.newest('office-tv').start).toBe('resume');
  });

  describe('who played', () => {
    const send = (sendId, startedBy) => sentGames.record({ sendId, screenId: 'office-tv', system: 'gb', gameId: 'example-quest', catalogId: 'gb/example-quest-usa', player: 'user_5', startedBy, start: 'resume' });
    const read = async (from) => (await request(from).get(url)).body;
    let count = 0;
    async function save(from, sessionId, extra = {}) {
      count += 1;
      const answer = await request(from).put(url).send(payload(await read(from), { captureId: `capture-${count}`, sessionId, sequence: count, ...extra }));
      expect(answer.status).toBe(200);
      return answer.body.head;
    }

    it('comes from the caller and the grant, never from the page', async () => {
      const claim = { origin: { actor: 'someone', deviceId: 'elsewhere' }, playedBy: { actor: 'someone', deviceId: 'elsewhere' } };
      expect((await save(app, 'own', claim)).origin).toMatchObject({ runtime: 'web', actor: 'user_5', deviceId: null });
      send('send-1', 'adult-a');
      expect((await save(tv, 'sent', claim)).origin).toMatchObject({ runtime: 'web', actor: 'adult-a', deviceId: 'office-tv' });
      expect((await save(parent, 'direct', claim)).origin).toMatchObject({ runtime: 'web', actor: 'adult-a', deviceId: 'browser:one' });
    });

    it('a game a parent sent can be put back to before it, with every save still listed', async () => {
      const own = await save(app, 'own', { snapshot: bytes('own-state') });
      send('send-1', 'adult-a');
      await save(tv, 'sent-1');
      await save(tv, 'sent-1');
      send('send-2', 'adult-a');
      await save(tv, 'sent-2');
      const before = await read(app);
      expect(before.restorePoint).toEqual({ revision: own.revision, actor: 'adult-a', actorName: 'adult-a', resumes: 'moment', at: own.capturedAt });
      const back = await request(app).post(url.replace('?', '/recover?')).send(payload(before, { captureId: 'back', sessionId: 'back', sourceRevision: before.restorePoint.revision }));
      expect(back.body.head.snapshot).toBe(bytes('own-state'));
      expect((await read(app)).restorePoint).toBeNull();
      expect((await request(app).get(url.replace('?', '/history?'))).body.checkpoints).toHaveLength(5);
    });

    it('a game the player sent themselves pins nothing', async () => {
      await save(app, 'own');
      send('send-1', 'user_5');
      await save(tv, 'sent-1');
      expect((await read(app)).restorePoint).toBeNull();
    });

    it('a late save of an older send, after a newer one, does not move the pin', async () => {
      const own = await save(app, 'own');
      send('send-1', 'adult-a');
      await save(tv, 'sent-1');
      send('send-2', 'user_5');
      expect((await save(tv, 'sent-1')).origin.actor).toBe('adult-a');
      send('send-3', 'adult-a');
      await save(tv, 'sent-3');
      expect((await read(app)).restorePoint.revision).toBe(own.revision);
    });

    it('the first save of a sitting that arrives late names its own send, so it is not put on the newer sender', async () => {
      send('send-1', 'adult-a');
      send('send-2', 'user_5');
      expect((await save(tv, 'sent-1', { sendId: 'send-1' })).origin.actor).toBe('adult-a');
      expect((await save(tv, 'sent-2', { sendId: 'send-2' })).origin.actor).toBe('user_5');
      expect((await save(tv, 'sent-0', { sendId: 'long-ended' })).origin.actor).toBeNull();
      expect((await save(tv, 'odd', { sendId: { $ne: 1 } })).origin.actor).toBe('user_5');
    });

    it('a parent who opens the game on their own computer, without a send, pins it the same way', async () => {
      const own = await save(app, 'own');
      await save(parent, 'direct');
      await save(parent, 'direct');
      expect((await read(app)).restorePoint).toMatchObject({ revision: own.revision, actor: 'adult-a' });
    });
  });
});
