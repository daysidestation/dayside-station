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
