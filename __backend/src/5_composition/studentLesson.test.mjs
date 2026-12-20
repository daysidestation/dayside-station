import express from 'express';
import request from '../../../tests/_lib/memory-http/request.mjs';
import { it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installLearning } from './learning.mjs';
import { insertCard } from '../../../__capabilities/learning/portable/cards.mjs';
import { missingCards } from '../../../__capabilities/learning/portable/packet.mjs';

const roots = [];
afterEach(() => roots.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const initial = {
  id: 'garden',
  objective: 'Seeds',
  author: 'student',
  authorId: 'lee',
  assignment: { student: 'lee', shared: true, sources: [{ code: 'WP', query: 'Seed' }] },
  beats: [{ id: 'plant', use: 'text@1', with: { text: 'Plant' } }],
};
function setup(readalong) {
  const root = mkdtempSync(join(tmpdir(), 'school-lesson-'));
  roots.push(root);
  const learning = installLearning({
    householdId: 'home',
    dataService: { content: { resolveDir: () => root } },
    contentRegistry: { get: (key) => (key === 'readalong' ? readalong : null) },
    peopleDirectory: {
      list: () =>
        ['lee', 'jo'].map((id) => ({ active: true, person: { kind: 'user', id }, display: { name: id } })),
    },
    encyclopedia: { getArticle: async (title) => ({ title, text: 'Germination', canStore: true }) },
  });
  const app = express();
  app.use(express.json(), (req, res, next) => {
    const sub = req.get('as') || 'lee';
    req.user = { sub, hid: req.get('home') || 'home', roles: [sub === 'adult' ? 'parent' : 'student'] };
    next();
  });
  app.use('/api/v1/learning/images', learning.images);
  app.use('/admin', learning.router);
  app.use('/student', learning.preparation);
  const admin = (method, path) =>
    request(app)
      [method]('/admin/' + path)
      .set('as', 'adult');
  return { app, admin, learning };
}
it('hands off one draft, returns feedback, certifies only the reviewed submission and keeps its history', async () => {
  const { app, admin, learning } = setup();
  const save = await admin('put', 'garden/draft').send({ draft: initial, expectedRevision: 0 });
  expect(save.status).toBe(200);
  expect((await request(app).get('/student')).body[0].student).toBe('lee');
  const submit = (expectedRevision) => request(app).post('/student/garden/submit').send({ expectedRevision });
  const publish = (expectedRevision) =>
    admin('post', 'garden/publish').send({ expectedRevision, confirmed: true });
  expect((await publish(1)).status).toBe(403);
  expect((await submit(1)).body.status).toBe('waiting');
  expect(
    (
      await admin('post', 'garden/return').send({
        message: 'More detail',
        beatId: 'plant',
        expectedRevision: 2,
      })
    ).status,
  ).toBe(200);
  const draft = (await request(app).get('/student/garden')).body;
  expect(draft.feedback.message).toBe('More detail');
  draft.beats[0].with.text = 'Plant and water';
  draft.assignment.student = 'jo';
  expect(
    (await request(app).put('/student/garden').send({ draft, expectedRevision: 3 })).body.assignment.student,
  ).toBe('lee');
  expect((await submit(3)).status).toBe(409);
  expect((await submit(4)).body.revision).toBe(5);
  expect((await publish(2)).status).toBe(409);
  const result = (await publish(5)).body;
  expect(result.certification).toMatchObject({ revision: 5, reviewer: 'adult', student: 'lee' });
  expect(result.assignment).toBeUndefined();
  expect((await request(app).get('/student/garden')).body.status).toBe('approved');
  draft.beats[0].with.text = 'Different';
  expect((await request(app).put('/student/garden').send({ draft, expectedRevision: 5 })).status).toBe(200);
  expect((await publish(6)).status).toBe(403);
  expect((await learning.lessons.getPublished('garden', 5)).beats[0].with.text).toBe('Plant and water');
});
it('rejects siblings, wrong household, stale and revoked access, arbitrary paths and references', async () => {
  const { app, admin } = setup();
  await admin('put', 'garden/draft').send({ draft: initial, expectedRevision: 0 });
  expect((await request(app).get('/student/garden').set('as', 'jo')).status).toBe(403);
  expect((await request(app).get('/student/garden').set('home', 'other')).status).toBe(403);
  expect(
    (await request(app).post('/student/garden/voice').set('as', 'jo').send({ expectedRevision: 1 })).status,
  ).toBe(403);
  expect(
    (await request(app).post('/student/garden/search').send({ expectedRevision: 1, term: 'germ' })).body[0]
      .title,
  ).toBe('Seed');
  for (const beat of [
    { use: 'image@1', with: { src: '/unapproved' } },
    { use: 'text@1', references: [{ code: 'PX', id: 'r', query: '5' }] },
  ]) {
    const draft = { ...initial, beats: [{ id: 'x', ...beat }] };
    expect((await request(app).put('/student/garden').send({ draft, expectedRevision: 1 })).status).toBe(403);
  }
  await admin('put', 'garden/draft').send({
    draft: { ...initial, assignment: { student: 'lee', shared: false } },
    expectedRevision: 1,
  });
  expect((await request(app).get('/student/garden')).status).toBe(403);
});
it('prints a QR cover, tracks missing cards and orders marked retakes without duplicate slides', async () => {
  const { admin } = setup();
  const packet = { batch: 'abcdef012345', size: '3x5', style: 'lined', count: 3 };
  const result = await admin('post', 'cards/print').send({
    ...packet,
    url: 'https://example.org/admin/content/lessons?capture=garden&batch=' + packet.batch,
  });
  expect(Buffer.from(result.body, 'base64').toString('latin1')).toContain('/Count 3');
  const card = (n) => ({ id: 'paper-a1' + packet.batch + '0' + n, text: 'Seed ' + n });
  let beats = insertCard([], card(3));
  beats = insertCard(beats, card(1));
  expect(beats.map((b) => b.with.text)).toEqual(['Seed 1', 'Seed 3']);
  expect(missingCards({ packet, beats })).toEqual([2]);
  expect(() => insertCard(beats, card(1))).toThrow('Duplicate');
  expect(
    (await admin('put', 'garden/draft').send({ draft: { ...initial, packet, beats }, expectedRevision: 0 }))
      .status,
  ).toBe(422);
});

it('protects attachments from siblings and revoked learners until released', async () => {
  const { admin, app } = setup();
  await admin('put', 'garden/draft').send({ draft: initial, expectedRevision: 0 });
  const upload = await request(app)
    .post('/student/garden/voice')
    .send({ expectedRevision: 1, pcm: 'AAABAA==' });
  expect(upload.status).toBe(200);
  const path = upload.body.src + '?draft=garden';
  expect((await request(app).get(path).set('as', 'jo')).status).toBe(404);
  expect((await request(app).get(path)).status).toBe(200);
  const draft = { ...initial, beats: [{ ...initial.beats[0], narration: upload.body.src }] };
  expect((await request(app).put('/student/garden').send({ draft, expectedRevision: 1 })).status).toBe(200);
  await admin('put', 'garden/draft').send({
    draft: { ...draft, assignment: { student: 'lee', shared: false } },
    expectedRevision: 2,
  });
  expect((await request(app).get(path)).status).toBe(404);
});
it('selects one verse by keyword within the assigned chapter and rejects an unrelated edition', async () => {
  const id = 'readalong:scripture/nt/edition/123';
  const { app, admin } = setup({
    search: async () => ({
      items: [
        {
          id,
          title: 'John 3',
          metadata: { canStore: true, textKind: 'scripture', match: { kind: 'reference' } },
        },
      ],
    }),
    textDocuments: async () => [
      {
        id,
        load: async () =>
          [15, 16].map((n) => ({
            n,
            t: 'verse',
            lines: [{ text: n === 16 ? 'Loved the world' : 'Other verse' }],
          })),
      },
    ],
  });
  const source = { code: 'SC', query: 'John 3' };
  const draft = {
    ...initial,
    assignment: { ...initial.assignment, sources: [source] },
    beats: structuredClone(initial.beats),
  };
  await admin('put', 'garden/draft').send({ draft, expectedRevision: 0 });
  const found = await request(app)
    .post('/student/garden/search')
    .send({ expectedRevision: 1, term: 'world' });
  expect(found.body).toEqual([expect.objectContaining({ sourceId: id + ':16', text: 'Loved the world' })]);
  draft.beats[0].references = [{ ...source, id: 'passage', requestedSource: 'another' }];
  const save = () => request(app).put('/student/garden').send({ draft, expectedRevision: 1 });
  expect((await save()).status).toBe(422);
  draft.beats[0].references[0].requestedSource = id + ':16';
  expect((await save()).status).toBe(200);
  const preview = await admin('get', 'garden/preview');
  expect(preview.body.references[0].matches.map((m) => m.id)).toEqual([id + ':16']);
});
