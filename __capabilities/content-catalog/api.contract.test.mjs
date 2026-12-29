import request from 'supertest';
import { expect, it } from 'vitest';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { validatePageManifest } from '#shared/contracts/reading/pageManifest.mjs';
import { validateParticipantLaunchRef } from './portable/participant-launch.mjs';
import { contentAgendaFixture, contentOwner } from '../../tests/_lib/api-contract/contentAgendaFixture.mjs';

it('reconciles content mounts and only persists authorized list changes', async () => {
  const { app, lists, progress, member, session, compiled, validate } = await contentAgendaFixture();
  const call = request(app);
  const auth = req => req.set('Authorization', 'Bearer verified');
  const route = 'admin/content/lists/menus';
  const created = await auth(call.post('/api/v1/' + route)).send({ name: 'fixture' }).expect(201);
  validate('post', 'admin/content/lists/{type}', { name: 'fixture' }, created);
  const added = { input: 'plex:123', label: 'Fixture item' };
  const result = await auth(call.post('/api/v1/' + route + '/fixture/items')).send(added).expect(201);
  validate('post', 'admin/content/lists/{type}/{name}/items', added, result);
  expect(lists['home/menus/fixture'].sections[0].items).toHaveLength(1);
  for (const params of [null, { participants: ['learner-a'], difficulty: 3 }, {}]) {
    const body = { ...added, params };
    const response = await auth(call.post('/api/v1/' + route + '/fixture/items')).send(body).expect(201);
    validate('post', 'admin/content/lists/{type}/{name}/items', body, response);
  }
  const prioritized = { ...added, priority: 'urgent' };
  const prioritizedResult = await auth(call.post('/api/v1/' + route + '/fixture/items')).send(prioritized).expect(201);
  validate('post', 'admin/content/lists/{type}/{name}/items', prioritized, prioritizedResult);
  expect(lists['home/menus/fixture'].sections[0].items.at(-1).priority).toBe('urgent');
  const replace = { items: [added, { title: 'Legacy', src: 'plex', media_key: '124', priority: 'high' }, { title: 'Authored', play: { contentId: 'plex:125' } }] };
  const replaced = await auth(call.put('/api/v1/' + route + '/fixture')).send(replace).expect(200);
  validate('put', 'admin/content/lists/{type}/{name}', replace, replaced);
  expect(lists['home/menus/fixture'].sections[0].items[1].priority).toBe('high');
  const update = { priority: 'low' };
  const updated = await auth(call.put('/api/v1/' + route + '/fixture/items/1')).send(update).expect(200);
  validate('put', 'admin/content/lists/{type}/{name}/items/{index}', update, updated);
  expect(lists['home/menus/fixture'].sections[0].items[1].priority).toBe('low');
  for (const config of [undefined, {}, { advance: { mode: 'timed', interval: 5000 }, loop: false, shuffle: true }]) {
    const body = { sources: ['visual:plex:123'], ...(config === undefined ? {} : { config }) };
    const result = await auth(call.post('/api/v1/content/compose')).send(body).expect(200);
    validate('post', 'content/compose', body, result);
  }
  const launch = async (name, body) => {
    const route = 'participant-launches/' + name;
    const response = await auth(call.post('/api/v1/' + route)).send(body).expect(200);
    validate('post', route, body, response);
    return response.body;
  };
  for (const target of [{ kind: 'app', appId: 'sample' }, { kind: 'authored-action', value: 'sample' }]) {
    const body = { target, action: 'open' };
    await launch('describe', body);
    await launch('inspect', body);
    expect(await launch('begin', { ...body, requestId: 'direct', intent: 'new' })).toMatchObject({ kind: 'passthrough', target: { kind: 'app', appId: 'sample' } });
  }
  for (const target of [{ kind: 'content', id: 'plex:123' }, { kind: 'authored-action', value: { contentId: 'plex:123' } }]) {
    const body = { target, action: 'play' };
    await launch('describe', body);
    await launch('inspect', body);
    expect(await launch('begin', { ...body, requestId: 'direct', intent: 'new' })).toMatchObject({ kind: 'passthrough', target: { kind: 'content', id: 'plex:123' } });
  }
  const ref = { schema: 'participant-launch-ref/v1', provider: 'agenda', ref: 'opaque' };
  const input = { ref, action: 'open' };
  await launch('inspect', input);
  const started = await launch('begin', { ...input, requestId: 'stored', intent: 'new' });
  expect(started).toMatchObject({ kind: 'ready', output: { data: ['fixture', 1] } });
  expect(await launch('resume', { ...input, launchId: started.launch_id })).toEqual(started);
  expect(await launch('begin', { ...input, requestId: 'find', intent: 'open' })).toMatchObject({
    kind: 'resume_available', choices: [{ launch_id: started.launch_id }],
  });
  const resumeMedia = compiled.openApi.paths['/api/v1/participant-launches/resume'].post.requestBody.content['application/json'];
  expect.soft(() => validateParticipantLaunchRef(resumeMedia.examples.sample.value.ref)).not.toThrow();
  expect.soft(validateApiPayload(resumeMedia.schema, {
    action: 'open', target: { kind: 'app', appId: 'sample', participantConsumer: { id: 'sample', version: 1 } }, launchId: 'pl_1',
  }, compiled.openApi)).toEqual([]);
  for (const verb of ['inspect', 'begin', 'resume']) {
    const media = compiled.openApi.paths['/api/v1/participant-launches/' + verb].post.requestBody.content['application/json'];
    const rest = verb === 'begin' ? { requestId: 'invalid', intent: 'new' } : verb === 'resume' ? { launchId: 'bad' } : {};
    for (const body of [{ action: 'open', ...rest }, { ...input, target: { kind: 'app', appId: 'sample' }, ...rest }]) {
      await auth(call.post('/api/v1/participant-launches/' + verb)).send(body).expect(422);
      expect.soft(validateApiPayload(media.schema, body, compiled.openApi)).not.toEqual([]);
    }
  }
  const manifestRoute = 'content/manifest/{source}/{splat}';
  const manifest = await auth(call.get('/api/v1/content/manifest/komga/book-1')).expect(200);
  validate('get', manifestRoute, null, manifest);
  expect(validatePageManifest(manifest.body)).toEqual({ valid: true, errors: [] });
  const down = await auth(call.get('/api/v1/content/manifest/komga/down')).expect(502);
  validate('get', manifestRoute, null, down);
  expect(down.body.pages).toBeUndefined();
  await call.get('/api/v1/content/manifest/komga/book-1').expect(401);
  await auth(call.get('/api/v1/content/manifest/komga/book-1?household=foreign')).expect(403);
  const before = structuredClone(lists);
  await call.post('/api/v1/' + route + '/fixture/items').send(added).expect(401);
  await auth(call.post('/api/v1/' + route + '/fixture/items?household=foreign')).send(added).expect(403);
  const docPath = 'admin/content/lists/watchlists/{name}/document';
  const docUrl = '/api/v1/' + docPath.replace('{name}', 'fixture');
  const draft = { yaml: 'items: []', revision: 'r1' };
  await call.get(docUrl).expect(401);
  validate('get', docPath, null, await auth(call.get(docUrl)).expect(200));
  validate('post', docPath + '/preview', draft, await auth(call.post(docUrl + '/preview')).send(draft).expect(200));
  validate('put', docPath, draft, await auth(call.put(docUrl)).send(draft).expect(200));
  await auth(call.put(docUrl)).send(draft).expect(409);
  member.roles = ['member'];
  await auth(call.put(docUrl)).send(draft).expect(403);
  await auth(call.post('/api/v1/' + route + '/fixture/items')).send(added).expect(403);
  const base = '/api/v1/content/study/';
  await call.get(base + 'catalog').expect(401);
  await auth(call.get(base + 'catalog?household=foreign')).expect(403);
  const index = await auth(call.get(base + 'catalog')).expect(200);
  validate('get', 'content/study/catalog', null, index);
  expect(index.body.sources.some(source => source.name === 'family')).toBe(true);
  await auth(call.get(base + 'catalog/missing')).expect(404);
  const dashboard = base + 'dashboard-layout';
  const initial = await auth(call.get(dashboard)).expect(200);
  validate('get', 'content/study/dashboard-layout', null, initial);
  const reset = { revision: initial.body.revision, useDefault: true };
  validate('put', 'content/study/dashboard-layout', reset, await auth(call.put(dashboard)).send(reset).expect(200));
  await auth(call.put(dashboard)).send(reset).expect(409);
  const study = 'content/study/watchlists';
  const family = '/api/v1/' + study + '/family';
  await call.get(family).expect(401);
  validate('get', study, null, await auth(call.get('/api/v1/' + study)).expect(200));
  validate('get', study + '/{name}', null, await auth(call.get(family)).expect(200));
  const complete = { uid: 'first', version: 'nirv', action: 'complete' };
  await auth(call.post(family + '/progress?household=foreign')).send(complete).expect(403);
  validate('post', study + '/{name}/progress', complete, await auth(call.post(family + '/progress')).send(complete).expect(200));
  expect(progress['family/readalong:scripture/nt/nirv/23146']).toMatchObject({ percent: 100 });
  const progressRoute = '/api/v1/content/progress/plex/123';
  const played = { seconds: 10, duration: 60 };
  const saved = await auth(call.post(progressRoute)).send(played).expect(200);
  validate('post', 'content/progress/{source}/{splat}', played, saved);
  expect(progress['plex:123']).toMatchObject({ playhead: 10, duration: 60 });
  const beforeProgress = structuredClone(progress);
  await call.post(progressRoute).send({ ...played, seconds: 20 }).expect(401);
  await auth(call.post(progressRoute + '?household=foreign')).send({ ...played, seconds: 20 }).expect(403);
  expect(progress).toEqual(beforeProgress);
  member.roles = ['admin'];
  session.live = false;
  await auth(call.post('/api/v1/' + route + '/fixture/items')).send(added).expect(403);
  expect(lists).toEqual(before);
  expect(compiled.permissions.find(p => p.id === 'admin.content.write').owner).toBe(contentOwner);
}, 90000);
