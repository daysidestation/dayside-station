import express from 'express';
import { observeOutcome } from '../../tests/_lib/api-contract/observeOutcome.mjs';
import { roomRouter } from './server/api/rooms.mjs';
import request from 'supertest';
import { Jimp } from 'jimp';
import { createArtwork } from './server/adapters/Artwork.mjs';
import { join } from 'node:path';
import { RoomRepository } from './server/adapters/RoomRepository.mjs';
import { expect, it } from 'vitest';
import { contentAgendaFixture } from '../../tests/_lib/api-contract/contentAgendaFixture.mjs';
import { compileContracts } from '#composition/access/contractCatalog.mjs';
import { loadContractManifests } from '#system/config/apiContractLoader.mjs';

it('reconciles learning mounts, preserves person scope and rechecks asset visibility', async () => {
  const { app, learning, rooms, member, session, compiled, validate, rows, catalog } = await contentAgendaFixture();
  const call = request(app);
  const auth = req => req.set('Authorization', 'Bearer verified');
  const admin = '/api/v1/admin/content/lessons';
  const prep = '/api/v1/learning/preparation/sample';
  const draft = { id: 'sample', objective: 'Seeds', author: 'Student',
    assignment: { student: 'p', shared: true, sources: [{ code: 'WP', query: 'Seed' }] },
    beats: [{ id: 'seed', use: 'text@1', with: { text: 'Plant' } }] };
  const save = { draft, expectedRevision: 0 };
  const saved = await auth(call.put(admin + '/sample/draft')).send(save).expect(200);
  validate('put', 'admin/content/lessons/{id}/draft', save, saved);
  for (const [path, route] of [[admin, ''], [admin + '/students', '/students'],
    [admin + '/sample/draft', '/{id}/draft'], [admin + '/sample/preview', '/{id}/preview'],
    [admin + '/sample/history', '/{id}/history']]) {
    validate('get', 'admin/content/lessons' + route, null, await auth(call.get(path)).expect(200));
  }
  const incomplete = { draft: { id: 'unfinished', objective: 'Draft', beats: [{ use: 'unrecognized-module', with: {} }] }, expectedRevision: 0 };
  validate('put', 'admin/content/lessons/{id}/draft', incomplete, await auth(call.put(admin + '/unfinished/draft')).send(incomplete).expect(200));
  const review = await auth(call.get(admin + '/unfinished/preview')).expect(200);
  validate('get', 'admin/content/lessons/{id}/preview', null, review);
  expect(review.body.errors).not.toEqual([]);
  const refusedPublish = await auth(call.post(admin + '/unfinished/publish')).send({ expectedRevision: 1 }).expect(422);
  validate('post', 'admin/content/lessons/{id}/publish', { expectedRevision: 1 }, refusedPublish);
  await auth(call.get(admin + '/unfinished/published')).expect(404);
  // A shared draft may still contain an unrecognized module until it is repaired.
  const sharedDraft = { ...draft, id: 'shared-unfinished', beats: [{ id: 'unfinished-slide', use: 'unrecognized-module', with: {} }] };
  const sharedInput = { draft: sharedDraft, expectedRevision: 0 };
  const sharedSaved = await auth(call.put(admin + '/shared-unfinished/draft')).send(sharedInput).expect(200);
  validate('put', 'admin/content/lessons/{id}/draft', sharedInput, sharedSaved);
  member.roles = ['member'];
  const sharedOpen = await auth(call.get('/api/v1/learning/preparation/shared-unfinished')).expect(200);
  expect(sharedOpen.body.beats).toEqual(sharedDraft.beats);
  validate('get', 'learning/preparation/{id}', null, sharedOpen);
  await auth(call.post('/api/v1/learning/preparation/shared-unfinished/submit')).send({ expectedRevision: 1 }).expect(422);
  expect(await learning.lessons.getDraft('shared-unfinished')).toMatchObject({ beats: sharedDraft.beats, revision: 1 });
  member.roles = ['admin'];

  // A retained pending scan can precede transcription and card identification.
  const pendingScan = await createArtwork(join(learning.rootDir, '.scans')).store(Buffer.from('raw scan'));
  const pendingInput = { draft: { ...draft, id: 'pending-scan', assignment: { student: 'p', shared: false }, pendingCards: [{ scan: pendingScan }] }, expectedRevision: 0 };
  const pendingSaved = await auth(call.put(admin + '/pending-scan/draft')).send(pendingInput).expect(200);
  validate('put', 'admin/content/lessons/{id}/draft', pendingInput, pendingSaved);
  const pendingRead = await auth(call.get(admin + '/pending-scan/draft')).expect(200);
  expect(pendingRead.body.pendingCards).toEqual(pendingInput.draft.pendingCards);
  validate('get', 'admin/content/lessons/{id}/draft', null, pendingRead);
  const print = { size: '3x5', style: 'lined', labels: false };
  validate('post', 'admin/content/lessons/cards/print', print, await auth(call.post(admin + '/cards/print')).send(print).expect(200));
  member.roles = ['member'];
  const open = await auth(call.get(prep)).expect(200);
  validate('get', 'learning/preparation/{id}', null, open);
  const voice = { expectedRevision: 1, pcm: 'AAABAA==' };
  const uploaded = await auth(call.post(prep + '/voice')).send(voice).expect(200);
  validate('post', 'learning/preparation/{id}/voice', voice, uploaded);
  const asset = uploaded.body.src;
  await call.get(asset).expect(404);
  await auth(call.get(asset)).expect(404);
  await auth(call.get(asset + '?draft=sample')).expect(200);
  await auth(call.head(asset + '?draft=sample')).expect(200);
  const jpeg = await new Jimp({ width: 2, height: 2, color: 0xffffffff }).getBase64('image/jpeg');
  member.roles = ['admin'];
  const scanInput = { data: jpeg, expected: 1, ocr: false };
  validate('post', 'admin/content/lessons/cards/scan', scanInput, await auth(call.post(admin + '/cards/scan')).send(scanInput).expect(200));
  const scans = createArtwork(join(learning.rootDir, '.scans'));
  const scan = await scans.store(Buffer.from(jpeg.split(',')[1], 'base64'));
  validate('post', 'admin/content/lessons/cards/view', { scan }, await auth(call.post(admin + '/cards/view')).send({ scan }).expect(200));
  const crop = { scan, end: 100, confirmed: true };
  validate('post', 'admin/content/lessons/cards/crop', crop, await auth(call.post(admin + '/cards/crop')).send(crop).expect(200));
  validate('post', 'admin/content/lessons/images', { data: jpeg }, await auth(call.post(admin + '/images')).send({ data: jpeg }).expect(200));
  validate('post', 'admin/content/lessons/cards/voice', { pcm: 'AAABAA==' }, await auth(call.post(admin + '/cards/voice')).send({ pcm: 'AAABAA==' }).expect(200));
  member.roles = ['member'];
  const legacy = await createArtwork(join(learning.rootDir, '.images')).store(Buffer.from(jpeg.split(',')[1], 'base64'));
  await call.get('/api/v1/learning/images/' + legacy).expect(404);
  await call.head('/api/v1/learning/images/' + legacy).expect(404);
  await createArtwork(join(learning.rootDir, '.legacy-public-assets')).mark(legacy);
  await call.get('/api/v1/learning/images/' + legacy).expect(200);
  await call.head('/api/v1/learning/images/' + legacy).expect(200);
  const imgInput = { expectedRevision: 1, data: jpeg };
  const img = await auth(call.post(prep + '/image')).send(imgInput).expect(200);
  validate('post', 'learning/preparation/{id}/image', imgInput, img);
  await call.get(img.body.src).expect(404);
  await call.head(img.body.src).expect(404);
  await auth(call.get(img.body.src + '?draft=sample')).expect(200);
  await auth(call.head(img.body.src + '?draft=sample')).expect(200);
  member.roles = ['admin'];
  await auth(call.get(img.body.src)).expect(200);
  await auth(call.head(asset)).expect(200);
  member.roles = ['member'];
  const search = { expectedRevision: 1, term: 'germ' };
  validate('post', 'learning/preparation/{id}/search', search, await auth(call.post(prep + '/search')).send(search).expect(200));
  const update = { draft: { ...draft, beats: [{ ...draft.beats[0], narration: asset },
    { id: 'image', use: 'image@1', with: { src: img.body.src, alt: 'Seed' } }] }, expectedRevision: 1 };
  const before = await learning.lessons.getDraft('sample');
  await call.put(prep).send(update).expect(401);
  await auth(call.put(prep)).send({ ...update, personId: 'other' }).expect(403);
  member.personId = 'other';
  member.storageKey = 'other';
  await auth(call.put(prep)).send(update).expect(403);
  await auth(call.get(asset + '?draft=sample')).expect(404);
  member.personId = 'p';
  member.storageKey = 'p';
  session.live = false;
  await auth(call.put(prep)).send(update).expect(403);
  await auth(call.get(asset + '?draft=sample')).expect(404);
  expect(await learning.lessons.getDraft('sample')).toEqual(before);
  session.live = true;
  const edited = await auth(call.put(prep)).send(update).expect(200);
  validate('put', 'learning/preparation/{id}', update, edited);
  const stale = await auth(call.put(prep)).send(update).expect(409);
  validate('put', 'learning/preparation/{id}', update, stale);
  expect(await learning.lessons.getDraft('sample')).toMatchObject({ revision: 2 });
  const submitted = await auth(call.post(prep + '/submit')).send({ expectedRevision: 2 }).expect(200);
  validate('post', 'learning/preparation/{id}/submit', { expectedRevision: 2 }, submitted);
  member.roles = ['admin'];
  const published = await auth(call.post(admin + '/sample/publish')).send({ expectedRevision: 3, confirmed: true }).expect(200);
  validate('post', 'admin/content/lessons/{id}/publish', { expectedRevision: 3, confirmed: true }, published);
  for (const [path, route] of [['published', 'published'], ['published/3', 'published/{revision}'], ['history', 'history']]) {
    validate('get', 'admin/content/lessons/{id}/' + route, null, await auth(call.get(admin + '/sample/' + path)).expect(200));
  }
  await call.get(asset).expect(200);
  await call.head(asset).expect(200);
  await call.get(img.body.src).expect(200);
  await call.head(img.body.src).expect(200);
  const roomId = 'la_' + 'a'.repeat(40);
  await rooms.registration.consumer.begin({ snapshot: { launch_id: roomId, target: { path: 'sample' },
    participant_context: { participants: [] }, prepared: { setup: { data: { lessonId: 'sample', revision: 3 } } } },
    viewer: { participant_id: 'p' } });
  const roomPath = '/api/v1/participant-launches/rooms/' + roomId;
  const read = await auth(call.get(roomPath)).expect(200);
  validate('get', 'participant-launches/rooms/{id}', null, read);
  const repository = new RoomRepository(learning.rootDir);
  const roomBefore = await repository.load(roomId);
  const command = { type: 'next', revision: 0, commandId: 'next-1' };
  await call.post(roomPath).send(command).expect(401);
  expect(await repository.load(roomId)).toEqual(roomBefore);
  const advanced = await auth(call.post(roomPath)).send(command).expect(200);
  validate('post', 'participant-launches/rooms/{id}', command, advanced);
  expect(advanced.body.index).toBe(1);
  const pairedInput = { invite: advanced.body.invite };
  const paired = await auth(call.post(roomPath + '/pair')).send(pairedInput).expect(200);
  validate('post', 'participant-launches/rooms/{id}/pair', pairedInput, paired);
  expect((await repository.load(roomId)).phones).toHaveLength(1);
  const disconnected = await auth(call.post(roomPath + '/disconnect')).set('x-phone', paired.body.token).expect(200);
  validate('post', 'participant-launches/rooms/{id}/disconnect', null, disconnected);
  expect((await repository.load(roomId)).phones).toEqual([]);
  expect(compiled.openApi.paths['/api/v1/learning/images/voice/{id}'].get['x-dayside-iam'].variants[''])
    .toMatchObject({ access: 'protected', conditionalPolicy: 'learning-asset-visibility' });

  const owners = ['__capabilities/content-catalog', '__app_modules/household/agenda', '__capabilities/learning'];
  const manifests = loadContractManifests(owners);
  const altered = rows.map(row => row.action === 'learning.read' ? { ...row, mountedBinding: { ...row.mountedBinding, conditionalPolicy: undefined } } : row);
  expect(compileContracts({ catalog, manifests, rows: altered }).issues).toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch' }));
  expect(catalog.openApi()).toEqual(compiled.openApi);
  const fakeSource = rows.map(row => row.action === 'learning.read' ? { ...row, source: '__capabilities/learning/server/api/rooms.mjs' } : row);
  expect(compileContracts({ catalog, manifests, rows: fakeSource }).issues).toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch' }));
  const changed = structuredClone(manifests);
  const migration = changed.find(m => m.owner === '__capabilities/learning');
  const assetOperation = migration.operations.find(op => op.action === 'learning.read');
  delete assetOperation.registeredDispatch.conditionalPolicy;
  expect(compileContracts({ catalog, manifests: changed, rows }).issues).toContainEqual(expect.objectContaining({ code: 'invalid_registered_dispatch' }));
  const regular = migration.operations.find(op => op.action === 'learning.preparation.read');
  regular.http.security.push({});
  expect(compileContracts({ catalog, manifests: changed, rows }).issues).toContainEqual(expect.objectContaining({ code: 'invalid_security' }));
}, 90000);

it('says that a room cannot be read just now', async () => {
  const rooms = { read: async () => { throw Object.assign(new Error('out'), { code: 'service_unavailable' }); } };
  const app = express().use('/api/v1/participant-launches/rooms', roomRouter({ rooms, actorFor: () => ({}), logger: {} }));
  observeOutcome('learning.participant-launches.rooms.id.head', 'unavailable',
    await request(app).head('/api/v1/participant-launches/rooms/la_1').expect(503));
});
