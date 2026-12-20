import express from 'express';
import request from 'supertest';
import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installLearning } from './learning.mjs';
import { createContentRegistry } from './contentRegistry.mjs';
import { WikipediaAdapter } from '../1_adapters/reference/WikipediaAdapter.mjs';

const parent = { id: 'reviewer', roles: ['parent'] };
const lesson = { id: 'seed', objective: 'Grow', author: 'student',
  beats: [{ id: 'a', use: 'text@1', with: { text: 'Plant' } }] };
const roots = [];
function directory() {
  const dir = mkdtempSync(join(tmpdir(), 'lessons-'));
  roots.push(dir);
  return dir;
}
afterEach(() => roots.splice(0).forEach(dir => rmSync(dir, { recursive: true })));

it('uses authenticated household claims on the installed authoring router', async () => {
  const root = directory();
  const { router } = installLearning({ householdId: 'home', dataService: { content: { resolveDir: path => join(root, path) } },
    contentRegistry: { get: () => null } });
  const app = express();
  let user;
  app.use(express.json(), (req,res,next) => { req.user = user; req.roles = ['sysadmin']; next(); }, router);
  const save = () => request(app).put('/seed/draft').send({ draft: lesson, expectedRevision: 0 });
  await save().expect(401);
  user = { sub: 'child', hid: 'home', roles: ['student'] };
  await save().expect(403);
  user = { sub: parent.id, hid: 'other', roles: parent.roles };
  await save().expect(403);
  user.hid = 'home';
  await request(app).get('/seed/draft').expect(404);
  await request(app).put('/other/draft').send({ draft: lesson, expectedRevision: 0 }).expect(422);
  await save().expect(200);
  await save().expect(409);
  await request(app).get('/seed/preview').expect(200);
  const response = await request(app).post('/seed/publish').send({ expectedRevision: 1, actor: 'child' }).expect(200);
  expect(response.body.publisher).toBe(parent.id);
});

it('resolves just the requested verse and reviews the local encyclopedia canonical title', async () => {
  const root = directory();
  const dataPath = join(root, 'readalong');
  const mediaPath = join(root, 'media');
  const scripture = join(dataPath, 'scripture');
  mkdirSync(join(scripture,'bom','sebom'), { recursive: true });
  writeFileSync(join(scripture, 'manifest.yml'),
    'resolver: scripture\ndefaults:\n  bom: { text: sebom, audio: rex }\n');
  writeFileSync(join(scripture,'bom','sebom','34541-alma-32.yml'), JSON.stringify([
    { verse_id: '34541', verse: '1', text: 'Different verse.' },
    { verse_id: '34561', verse: '21', text: 'Reviewed verse.' },
  ]));
  const { registry } = createContentRegistry({ mediaBasePath: mediaPath, dataPath: root,
    listDataPath: root, readalong: { dataPath, mediaPath } });
  const encyclopedia = new WikipediaAdapter({ baseUrl: 'http://local.invalid',
    httpClient: { requestRaw: async () => ({ ok: true, status: 200,
      data: { title: 'Germination', text: 'Local article.' } }) } });
  const { lessons } = installLearning({ householdId: 'home', contentRegistry: registry, encyclopedia,
    snapshotPolicy: { SC: true, WP: true },
    dataService: { content: { resolveDir: path => join(root, path) } } });
  await lessons.saveDraft({ ...lesson, beats: [{ ...lesson.beats[0], references: [
    { id: 'verse', code: 'SC', query: 'Alma 32:21' },
    { id: 'article', code: 'WP', query: 'Seed germination' },
  ] }] }, 0);
  const { references, draft } = await lessons.preview('seed');
  expect(references[0].matches[0]).toMatchObject({ id: 'readalong:scripture/bom/sebom/34541:21',
    material: { text: 'Reviewed verse.' } });
  expect(references[1].matches[0]).toMatchObject({ title: 'Germination', material: { text: 'Local article.' } });
  for (const [i, ref] of draft.beats[0].references.entries()) ref.approval = references[i].matches[0].approval;
  await lessons.saveDraft(draft, 1);
  const published = await lessons.publish('seed', 2, parent);
  expect(published.beats[0].references.map(ref => ref.material.text)).toEqual(['Reviewed verse.', 'Local article.']);
});

it.each([
  [undefined, undefined, 'live'],
  [false, true, 'live'],
  [true, false, 'live'],
  [true, undefined, 'snapshot'],
])('checks installed source rights %s against policy %s', async (canStore, policy, mode) => {
  const root = directory();
  const chapter = { id: 'readalong:scripture/nt/edition/123', title: 'John 3',
    metadata: { canStore, textKind: 'scripture', match: { kind: 'reference', verse: '16' } } };
  let documents = [{ id: chapter.id, load: async () => [{ t: 'verse', n: '16', lines: [{ text: 'Verse.' }] }] }];
  const readalong = { search: async () => ({ items: [chapter] }), textDocuments: async () => documents };
  let title = 'Germination';
  let lastQuery;
  const diagnostics = [];
  const { lessons } = installLearning({ householdId: 'home',
    contentRegistry: { get: key => key === 'readalong' ? readalong : null },
    encyclopedia: { getArticle: async query => {
      lastQuery = query;
      if (!title) throw new Error('private');
      return { title, text: 'Article.', canStore };
    } },
    logger: { warn: (...args) => diagnostics.push(args) },
    snapshotPolicy: { SC: policy, WP: policy },
    dataService: { content: { resolveDir: path => join(root, path) } } });
  await lessons.saveDraft({ ...lesson, beats: [{ ...lesson.beats[0], references: [
    { id: 'v', code: 'SC', query: 'John 3:16' },
    { id: 'w', code: 'WP', query: 'Seed germination' },
  ] }] }, 0);
  const { references, draft } = await lessons.preview('seed');
  expect(references.map(ref => ref.matches[0].mode)).toEqual([mode, mode]);
  draft.beats[0].references.forEach((ref, i) => Object.assign(ref,
    { optional: true, allowLive: true, approval: references[i].matches[0].approval }));
  await lessons.saveDraft(draft, 1);
  const publication = await lessons.publish('seed', 2, parent);
  const open = ref => lessons.openReference('seed', 2, 'a', ref);
  expect((await open('w')).material.text).toBe('Article.');
  expect((await open('v')).material.text).toBe('Verse.');
  if (mode === 'live') {
    expect(lastQuery).toBe('Germination');
    title = 'Different';
    documents = [{ ...documents[0], id: 'alternate' }];
    expect((await open('w')).mode).toBe('unavailable');
    expect((await open('v')).mode).toBe('unavailable');
    title = null;
    expect((await open('w')).mode).toBe('unavailable');
    expect(diagnostics).toEqual([['learning.reference.failed', { code: 'WP' }]]);
    expect(JSON.stringify(publication)).not.toContain('Article.');
    expect(await lessons.getPublished('seed', 2)).toEqual(publication);
  }
});

it('rechecks the exact approved Plex rating key without exposing playback credentials', async () => {
  const root = directory();
  let returnedId = 'plex:123';
  const plex = { getItem: async () => ({ id: returnedId, title: 'Clip', token: 'private' }) };
  const { lessons } = installLearning({ householdId: 'home',
    contentRegistry: { get: key => key === 'plex' ? plex : null },
    dataService: { content: { resolveDir: path => join(root, path) } } });
  const ref = { id: 'clip', code: 'PX', query: '123', optional: true, allowLive: true };
  await lessons.saveDraft({ ...lesson, beats: [{ ...lesson.beats[0], references: [ref] }] }, 0);
  const { draft, references } = await lessons.preview('seed');
  draft.beats[0].references[0].approval = references[0].matches[0].approval;
  await lessons.saveDraft(draft, 1);
  await lessons.publish('seed', 2, parent);
  const open = () => lessons.openReference('seed', 2, 'a', 'clip');
  expect(await open()).toEqual({ id: 'clip', code: 'PX', sourceId: 'plex:123', title: 'Clip',
    mode: 'live', query: '123', optional: true });
  returnedId = 'plex:456';
  expect((await open()).mode).toBe('unavailable');
  await expect(lessons.openReference('seed', 2, 'other', 'clip')).rejects.toThrow('Reference not found');
});

it('lists only lesson summaries and serves normalized artwork by opaque URL', async () => {
  const root = directory();
  const learning = installLearning({ householdId: 'home', dataService: { content: { resolveDir: path => join(root, path) } },
    contentRegistry: { get: () => null } });
  const app = express();
  app.use(express.json(), (req,res,next) => { req.user = { sub: 'parent', hid: 'home', roles: ['parent'] }; next(); });
  app.use('/admin', learning.router);
  await request(app).get('/admin').expect(200, []);
  await learning.lessons.saveDraft(lesson, 0);
  await request(app).get('/admin').expect(200, [{ id:'seed', objective:'Grow', author:'student', revision:1 }]);
  await request(app).post('/admin/images').send({data:'bad'}).expect(422);
  const { Jimp } = await import('jimp');
  const data = await new Jimp({ width:4, height:4, color:0xff0000ff }).getBase64('image/jpeg');
  const result = await request(app).post('/admin/images').send({data}).expect(200);
  app.use('/api/v1/learning/images', learning.images);
  await request(app).get(result.body.src).expect(200).expect('Content-Type', /jpeg/);
});

it('keeps capture behind Admin and refuses to publish a pending scan', async () => {
 const installed=installLearning({householdId:'h',dataService:{content:{resolveDir:directory}},contentRegistry:{get:()=>null}});
 const app=express();
 app.use('/media',installed.images);
 app.use(express.json(),(req,res,next)=>{if(req.headers.parent)req.user={hid:'h',sub:'parent',roles:['parent']};next()},installed.router);
 const post=path=>request(app).post(path).set('parent','yes');
 await request(app).post('/cards/print').send({}).expect(401);
 const sheet=await post('/cards/print').send({size:'3x5',style:'blank'}).expect(200);
 expect(Buffer.from(sheet.body,'base64').toString('ascii',0,4)).toBe('%PDF');
 await installed.lessons.saveDraft({...lesson,pendingCards:[{scan:'private'}]},0);
 await post('/seed/publish').send({expectedRevision:1}).expect(422);
 const voice=await post('/cards/voice').send({pcm:'AAABAA=='}).expect(200);
 const voicePath='/media/voice/'+voice.body.split('/').pop();
 await request(app).get(voicePath).expect(404);
 await installed.lessons.saveDraft({...lesson,beats:[{...lesson.beats[0],narration:voice.body}]},1);
 await post('/seed/publish').send({expectedRevision:2}).expect(200);
 const clip=await request(app).get(voicePath).expect(200);
 expect(clip.headers['content-type']).toMatch(/audio/);
});
