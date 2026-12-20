import { it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLearning } from '../../../../../__capabilities/learning/server/composition.mjs';
import { createGuidedLessonRuntime } from './guidedLesson.mjs';
import { YamlLearningEvidenceRepository } from '../adapters/progress/index.mjs';
import { fixture } from '../domain/guidedLesson/fixture.mjs';
import { loadCourse } from '../domain/guidedLesson/course.mjs';

it('teacher selects approved examples, saves a draft and conducts a graded poll through School', async ({
  onTestFinished,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'lesson-exchange-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const configService = { getUserDir: (id) => join(dir, id), getUserProfile: () => ({}) };
  const learning = createLearning({
    rootDir: join(dir, 'learning'),
    providers: {
      WP: async () => [{ id: 'source', title: 'Page', material: { text: 'transient material' } }],
    },
  });
  const schoolLearningEvidence = new YamlLearningEvidenceRepository({ configService });
  const { router, guidedLessonService } = createGuidedLessonRuntime({
    learning,
    schoolLearningEvidence,
    configService,
    dataDir: dir,
    householdId: 'home',
    schoolTeacherGate: {
      assert({ userId }) {
        if (userId !== 'staff') throw Error('denied');
      },
    },
    schoolLifecycle: {
      stores: {
        assignments: {
          get: (learnerId) => ({
            programs: ['kid', 'second'].includes(learnerId)
              ? [{ courseId: 'test', programId: 'guided-lesson' }]
              : [],
          }),
        },
      },
    },
  });
  const data = fixture();
  data.lessons[0].steps[0].examples = [
    { ko: 'Hello', gloss: 'Hi', hint: 'private' },
    { ko: data.lessons[0].journey[0].answer, gloss: 'hidden' },
  ];
  guidedLessonService.readCourse = () => loadCourse(data);
  const app = express();
  app.use((req, res, next) => {
    req.user = { sub: req.get('actor'), hid: 'home' };
    next();
  });
  app.use(router);
  const post = (action, body = {}, actor = 'staff', kid = 'kid') =>
    request(app)
      .post('/exchange/' + kid + '/test/' + action)
      .set('actor', actor)
      .send({ lessonId: 'abc', ...body });
  await post('workbook', {}, 'kid').expect(403);
  await post('workbook', {}, 'staff', 'other').expect(403);
  const { body: book } = await post('workbook').expect(200);
  expect(JSON.stringify(book.items)).not.toMatch(/hidden|private/);
  const sequence = ['a/future/example/0', 'a/future/checkpoint/0'];
  await post('draft', { revision: book.revision, sequence }).expect(200);
  await learning.lessons.publish('abc', 1, { id: 'adult', roles: ['parent'] });
  const { body: review } = await post('review').expect(200);
  const q = review.questions[0];
  await post('adopt', { revision: 1, rules: [{ beatId: q.id, skill: 'future' }] }).expect(200);
  await post('start', { revision: 1 }).expect(409);
  const {
    body: {
      saved: { mappingVersion },
    },
  } = await post('review').expect(200);
  const bindings = { 'gamepad:0:Twin': 'kid', 'gamepad:1:Twin': 'second' };
  await post('start', {
    revision: 1,
    mappingVersion,
    bindings: { ...bindings, 'gamepad:2:Twin': 'other' },
  }).expect(403);
  let { body: view } = await post('start', { revision: 1, mappingVersion, bindings }).expect(200);
  const read = await post('read', { id: view.id }).expect(200);
  expect(read.body.roster.bindings).toEqual(bindings);
  for (const type of ['next', 'open', 'vote', 'close']) {
    expect(view.beat.answerKey).toBeUndefined();
    const command = {
      type,
      revision: view.revision,
      commandId: type,
      pollId: view.poll?.id,
      choice: q.answerKey,
      deviceId: 'gamepad:0:Twin',
    };
    await post('command', { id: view.id, command }, 'kid').expect(403);
    view = (await post('command', { id: view.id, command }).expect(200)).body;
    if (type === 'vote') {
      const vote = {
        ...command,
        commandId: 'other',
        revision: view.revision,
        deviceId: 'gamepad:1:Twin',
        choice: 1 - q.answerKey,
      };
      await post('command', { id: view.id, command: { ...vote, deviceId: 'gamepad:9:fake' } }).expect(
        403,
      );
      view = (await post('command', { id: view.id, command: vote }).expect(200)).body;
    }
  }
  expect(schoolLearningEvidence.listEvidence({ learnerIds: ['kid', 'second'] })).toMatchObject([
    { learnerId: 'kid', measures: { correct: 1, completions: 0 } },
    { learnerId: 'second', measures: { correct: 0, responses: 1 } },
  ]);

  const ref = { id: 'ref', code: 'WP', query: 'Page', optional: true, allowLive: true };
  const doc = {
    id: 'abc',
    objective: 'Read',
    beats: [{ id: 'b', use: 'text@1', with: { text: 'Read' }, references: [ref] }],
  };
  await learning.lessons.saveDraft(doc, 1);
  ref.approval = (await learning.lessons.preview('abc')).references[0].matches[0].approval;
  await learning.lessons.saveDraft(doc, 2);
  const actor = { id: 'adult', roles: ['parent'] };
  await learning.lessons.publish('abc', 3, actor);
  const {
    body: { saved },
  } = await post('adopt', { revision: 3, rules: [] }).expect(200);
  const {
    body: { id },
  } = await post('start', { revision: 3, mappingVersion: saved.mappingVersion }).expect(200);
  doc.beats[0].references = [];
  await learning.lessons.saveDraft(doc, 3);
  await learning.lessons.publish('abc', 4, actor);
  expect((await post('read', { id })).body.references).toEqual([
    { id: 'ref', code: 'WP', title: 'Page' },
  ]);
  const command = { type: 'reference', revision: 0, commandId: 'open', referenceId: 'ref' };
  await post('command', { id, command: { ...command, referenceId: 'unlisted' } }).expect(409);
  const { body: opened } = await post('command', { id, command }).expect(200);
  expect(opened.reference.material.text).toBe('transient material');
  expect(readFileSync(join(dir, 'learning', '.assigned', '.rooms', id + '.json'), 'utf8')).not.toContain(
    'transient material',
  );
  expect(
    (await post('command', { id, command: { type: 'return', revision: 1, commandId: 'return' } })).body
      .referenceId,
  ).toBeNull();
});
