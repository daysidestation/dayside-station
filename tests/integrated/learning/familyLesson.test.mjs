import { ContentSourceRegistry } from '../../../__capabilities/content-catalog/server/adapters/ContentSourceRegistry.mjs';
import { it, expect } from 'vitest';
import { createCanvas } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import express from 'express';
import request from '../../_lib/memory-http/request.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLiveBrowserPolicy } from '../../../__backend/src/5_composition/access/liveBrowserPolicy.mjs';
import { liveBrowserAccess } from '../../../__backend/src/4_api/middleware/liveBrowserAccess.mjs';
import { permissionGate } from '../../../__backend/src/4_api/middleware/permissionGate.mjs';
import { createApiRouter } from '../../../__backend/src/4_api/v1/routers/api.mjs';
import { createAdminRouter } from '../../../__backend/src/4_api/v1/routers/admin/index.mjs';
import { installLearning } from '../../../__backend/src/5_composition/learning.mjs';
import { policyForHttp } from '../../../__backend/src/5_composition/access/routerPolicies.mjs';
import { installParticipantRuntime } from '../../../__backend/src/5_composition/participants/installedRuntime.mjs';
import { createGuidedLessonRuntime } from '../../../__app_modules/learning/school/server/composition/guidedLesson.mjs';
import { YamlLearningEvidenceRepository } from '../../../__app_modules/learning/school/server/adapters/progress/index.mjs';
import { modules, negotiate, validateLesson } from '../../../__capabilities/learning/server/public.mjs';
import { audienceBeat } from '../../../__capabilities/learning/portable/lesson.mjs';
import { insertCard } from '../../../__capabilities/learning/portable/cards.mjs';

it('registers a graph through the public contracts and projects only declared fields', () => {
  const registry = {
    ...modules,
    'graph@1': {
      fields: ['points'],
      minWidth: 480,
      validate: ({ points }) => typeof points === 'string' && /^\d+(,\d+)+$/.test(points),
    },
  };
  const beat = { id: 'growth', use: 'graph@1', with: { points: '1,2,5', note: 'teacher' } };
  const doc = { id: 'garden', objective: 'Plot growth', beats: [beat] };
  expect(validateLesson(doc, registry)).toEqual([]);
  expect(negotiate(doc, { width: 320 }, registry)[0].status).toBe('blocked');
  expect(audienceBeat(beat, registry).with).toEqual({ points: '1,2,5' });
});

it('classifies the teacher exchange and only the two opaque media routes', () => {
  for (const path of ['/:id', '/voice/:id'])
    expect(policyForHttp('GET', '/api/v1/learning/images' + path)).toMatchObject({
      owner: 'learning',
      proof: ['open', 'session'],
    });
  expect(policyForHttp('PUT','/api/v1/learning/preparation/:id')).toMatchObject({proof:['session'],scope:'person'});
  expect(policyForHttp('POST','/api/v1/learning/preparation/:id/publish')).toBeNull();
  expect(policyForHttp('GET', '/api/v1/learning/images/private/:id')).toBeNull();
  expect(
    policyForHttp('POST', '/api/v1/school/guided-lesson/exchange/:learnerId/:courseId/:action'),
  ).toMatchObject({ authority: 'admin', proof: ['session'] });
});

it.each(['template', 'lined', 'placement'])(
  'prints separate source boxes at actual size on %s',
  async (style) => {
    const { cards } = installLearning({
      householdId: 'h',
      dataService: { content: { resolveDir: () => '.' } },
      contentRegistry: { get: () => null },
    });
    const task = getDocument({
      data: new Uint8Array(
        Buffer.from(await cards.print({ style, size: '4x6', count: 2, labels: true }), 'base64'),
      ),
      useSystemFonts: true,
    });
    try {
      const pdf = await task.promise;
      expect(pdf.numPages).toBe(1);
      const page = await pdf.getPage(1);
      expect(page.view).toEqual([0, 0, 612, 792]);
      const ctx = createCanvas(612, 792).getContext('2d');
      await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: 1 }) }).promise;
      // At 72 dpi the upper registration centers are 6 inches apart
      // minus two 12 pt insets, or plus two 24 pt margins for placement.
      const marks = [];
      for (let x = 0; x < 612; x++) if (ctx.getImageData(x, 38, 1, 1).data[0] < 50) marks.push(x);
      expect(marks.at(-1) - marks[0] + 1).toBe((style === 'placement' ? 480 : 408) + 12);
      const fields = (await page.getTextContent()).items;
      for (const label of ['Code', 'Reference', 'KEY'])
        expect(fields.filter((f) => f.str.trim() === label)).toHaveLength(2);
    } finally {
      await task.destroy();
    }
  },
);

it('publishes seven paper cards, runs Agenda and credits only the assigned attempt', async ({
  onTestFinished,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'lesson-rehearsal-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const { app, evidence, runtime } = installHousehold(dir);
  const root = '/api/v1/admin/content/lessons';
  await request(app).get(root).set('x-fixture-user', 'anonymous').expect(401);
  await request(app).get(root).set('x-fixture-user', 'member').expect(403);
  await request(app).get(root).expect(200, []);
  const beats = await publishCards(app);
  for (const url of [beats[1].with.src, beats[1].narration]) {
    await request(app).get(url).set('x-fixture-user', 'anonymous').expect(200);
  }
  await runMeeting(app, beats, runtime);
  const records = () => evidence.listEvidence({ learnerIds: ['alex', 'bailey'] });
  expect(records()).toEqual([]);
  await runSchool(app, beats);
  expect(records()).toMatchObject([
    {
      learnerId: 'alex',
      verification: 'verified',
      activity: { assessmentId: 'plants@2', itemId: beats[3].id },
      measures: { responses: 1, correct: 1, completions: 0 },
    },
  ]);
}, 30000);
const people = ['alex', 'bailey', 'casey'].map((id) => ({
  person: { kind: 'user', id },
  display: { name: id, avatar: null },
  active: true,
}));
const viewer = { participant_id: 'tv', householdId: 'h', role: 'host' };

function installHousehold(dir) {
  const contentRegistry = new ContentSourceRegistry();
  const id = 'readalong:scripture/test/edition/123';
  const readalong = {
    search: async () => ({
      items: [
        {
          id,
          title: 'Mark 4',
          metadata: { canStore: true, textKind: 'scripture', match: { kind: 'reference', verse: '31' } },
        },
      ],
    }),
    textDocuments: async () => [
      { id, load: async () => [{ t: 'verse', n: '31', lines: [{ text: 'Mustard seed.' }] }] },
    ],
  };
  const learning = installLearning({
    householdId: 'h',
    contentRegistry: { get: (key) => (key === 'readalong' ? readalong : contentRegistry.get(key)) },
    dataService: { content: { resolveDir: (path) => join(dir, path) } },
    encyclopedia: { getArticle: async () => ({ title: 'Seeds', text: 'Seeds grow.', canStore: true }) },
    snapshotPolicy: { WP: true, SC: true },
  });
  const configService = {
    getUserDir: (id) => join(dir, id),
    getUserProfile: () => ({}),
    getDefaultHouseholdId: () => 'h',
    getHouseholdPath: () => dir,
    getHouseholdAppConfigPath: () => dir + '/agendas/config.yml',
    getMediaDir: () => dir,
    getHouseholdTimezone: () => 'UTC',
  };
  const runtime = installParticipantRuntime({
    enabled: true,
    configService,
    learning,
    contentRegistry,
    peopleDirectory: {
      resolve: ({ person }) => people.find((p) => p.person.id === person.id),
      list: () => people,
    },
    contentServices: {
      contentIdResolver: { resolve: () => null },
      contentCatalog: { getItem: async () => null, capabilities: () => [] },
    },
    gaming: {
      gamingApplication: { getLaunchDescriptor: async () => null },
      definitions: {},
      manifestStore: {},
    },
    logger: { info() {}, warn() {}, error() {} },
    clock: () => new Date('2026-11-17T00:00:00Z'),
  });
  const evidence = new YamlLearningEvidenceRepository({ configService });
  const school = createGuidedLessonRuntime({
    learning,
    schoolLearningEvidence: evidence,
    configService,
    dataDir: dir,
    householdId: 'h',
    schoolTeacherGate: { assert: ({ userId }) => expect(userId).toBe('tv') },
    schoolLifecycle: {
      stores: {
        assignments: { get: () => ({ programs: [{ programId: 'guided-lesson', courseId: 'test' }] }) },
      },
    },
  });
  const logger = { info() {}, debug() {}, warn() {}, error() {} };
  const admin = createAdminRouter({
    logger,
    listManagementService: {},
    yamlConfigFileService: {},
    appsConfigService: {},
    schedulerAdminService: {},
    integrationsQueryService: {},
    householdAdminService: {},
    adminImageService: {},
    adminArtService: { listWorks() {}, patchWork() {} },
    lessonsRouter: learning.router,
    agendaRouter: runtime.agenda.adminRouter,
  });
  const appRoutes = { admin: ['admin/*'] };
  const policy = createLiveBrowserPolicy({
    clock: () => Date.parse('2026-11-17T00:00:00Z'),
    configService: { getAllHouseholdIds: () => ['h'] },
    sessionStore: { list: () => ['tv', 'member'].map((username) => ({ id: username, username })) },
    dataService: {
      system: { writeAtomic: (path, record) => {
        expect(path).toMatch(/^auth\/audit\//);
        expect(record.receipt).toBeTruthy(); return true;
      },readStrictEntry: () => ({ found: true, value: { enabled: true } }) },
      household: { readStrictEntry: () => ({ value: { household_id: 'h', users: ['tv', 'member'] } }) },
      user: {
        readStrictEntry: (_, id) => ({
          value: { household_id: 'h', birthyear: 1990, roles: id === 'tv' ? ['admin'] : ['parent'] },
        }),
      },
    },
  });
  const app = express();
  app.use(express.json({ limit: '8mb' }), (req, res, next) => {
    // Simulate session resolution. Even stale Admin claims must pass the live policy.
    req.householdId = 'h';
    const sub = req.get('x-fixture-user') ?? 'tv';
    if (!req.get('x-phone') && sub !== 'anonymous') {
      req.roles = ['admin', 'parent'];
      req.user = {
        sub,
        hid: 'h',
        sid: sub,
        roles: req.roles,
        expiresAt: Date.parse('2026-11-18T00:00:00Z'),
      };
    }
    next();
  });
  app.use(
    '/api/v1',
    liveBrowserAccess({ policy, appRoutes }),
    permissionGate({ roles: { admin: { apps: ['admin'] }, parent: { apps: [] } }, appRoutes }),
  );
  app.use('/api/v1/learning/images', learning.images);
  app.use(
    '/api/v1',
    createApiRouter({
      safeConfig: {},
      logger,
      routers: {
        admin,
        school: express.Router().use('/guided-lesson', school.router),
        participantLaunches: runtime.participantRouter,
      },
    }),
  );
  return { app, evidence, runtime };
}
async function runMeeting(app, beats, runtime) {
  await request(app)
    .post('/api/v1/admin/content/agendas')
    .send({ title: 'Together', meeting_day: 'monday', series_id: 's' });
  const added = await request(app)
    .post('/api/v1/admin/content/agendas/s/commands')
    .send({
      op_id: 'setup',
      commands: [
        ...people.map(({ person }) => ({
          aggregate: 'series',
          type: 'addStanding',
          ref: 'user:' + person.id,
        })),
        {
          aggregate: 'series',
          type: 'addItem',
          item: {
            id: 'teach',
            title: 'Teach',
            rule: { kind: 'rotate', values: people.map((p) => 'app:lesson/plants/' + p.person.id) },
            action: 'Open',
            availability: { span: { from: '2026-11-16' } },
          },
          placement: { section: 'main' },
        },
      ],
    });
  expect(added.status, JSON.stringify(added.body)).toBe(200);
  const row = async () =>
    (
      await runtime.agenda.contentAdapter.getList('s', { viewer, participantLaunchVersion: 1 })
    ).items.find((i) => i.metadata?.uid === 'teach');
  const { body: ready } = await request(app)
    .post('/api/v1/participant-launches/begin')
    .send({
      ref: (await row()).participantLaunches.open,
      action: 'open',
      intent: 'new',
      requestId: 'meeting',
    })
    .expect(200);
  const path = '/api/v1/participant-launches/rooms/' + ready.output.data.roomId;
  let view = (await request(app).get(path).expect(200)).body;
  const send = async (type, extra = {}, token) => {
    const req = request(app).post(path);
    if (token) req.set('X-Phone', token);
    view = (
      await req
        .send({ type, commandId: type + view.revision, revision: view.revision, ...extra })
        .expect(200)
    ).body;
  };
  await send('mode', { mode: 'tally' });
  const pads = ['gamepad:0:Twin', 'gamepad:1:Twin'];
  for (const [i, deviceId] of pads.entries())
    await send('claim', { deviceId, participantId: people[i].person.id });
  for (const [index, beat] of beats.entries()) {
    expect(view.beat.id).toBe(beat.id);
    expect(JSON.stringify(view)).not.toMatch(/answerKey|KEY B|scan"/);
    for (const ref of beat.references) {
      await send('reference', { referenceId: ref.id });
      expect(view.reference.material.text).toBe(ref.code === 'SC' ? 'Mustard seed.' : 'Seeds grow.');
      await send('return');
      expect(view.index).toBe(index);
    }
    if (beat.use === 'choice@1') {
      await send('open');
      const { body: phone } = await request(app)
        .post(path + '/pair')
        .set('X-Phone', 'new')
        .send({ invite: view.invite })
        .expect(200);
      await send('approve', { pairId: phone.pairId });
      const pollId = view.poll.id;
      await Promise.all(
        pads.map((deviceId, choice) =>
          request(app)
            .post(path)
            .send({
              type: 'vote',
              commandId: deviceId,
              revision: view.revision,
              deviceId,
              choice,
              pollId,
            })
            .expect(200),
        ),
      );
      view = (await request(app).get(path)).body;
      await send('close', { pollId });
      expect(view.poll.totals).toEqual([1, 1]);
      expect(JSON.stringify(view)).not.toContain('answerKey');
      await send('reveal', { pollId }, phone.token);
      expect(view.poll.answerKey).toBe(1);
      expect(view.scores.bailey).toBe(1);
      view = (await request(app).get(path)).body;
    }
    await send(index === beats.length - 1 ? 'end' : 'next');
  }
  expect(view.ended).toBe(true);
}

async function publishCards(app) {
  const cards = async (action, body) =>
    (
      await request(app)
        .post('/api/v1/admin/content/lessons/cards/' + action)
        .send(body)
        .expect(200)
    ).body;
  const pdf = await cards('print', { size: '3x5', style: 'blank', count: 7 });
  const task = getDocument({ data: new Uint8Array(Buffer.from(pdf, 'base64')), useSystemFonts: true });
  const items = [];
  try {
    const doc = await task.promise;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const ctx = createCanvas(1224, 1584).getContext('2d');
      await page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: 2 }) }).promise;
      ctx.fillStyle = 'green';
      ctx.fillRect(550, 170, 80, 40);
      const result = await cards('scan', {
        data: ctx.canvas.toDataURL('image/jpeg', 0.95),
        expected: i === 4 ? 1 : 2,
      });
      items.push(...result.items);
    }
  } finally {
    await task.destroy();
  }
  expect(items.map((i) => i.number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  const texts = [
    'Seeds',
    'Sprout\nWP | Seeds\nSC | Mark 4:31',
    'POLL Which grows?\nA. Rock\nB. Seed\nKEY B',
    'Roots',
    'Leaves',
    'Fruit',
    'Water',
  ];
  let beats = [];
  for (const [i, item] of items.entries()) {
    const src = i === 0 ? await cards('crop', { scan: item.scan, end: 80, confirmed: true }) : undefined;
    beats = insertCard(beats, { ...item, text: texts[i], alt: 'Green leaf' }, i === 6 ? 2 : i, null, src);
  }
  beats[0].narration = await cards('voice', { pcm: 'AAABAA==' });
  beats = insertCard(beats, items[0], 1, 'move');
  expect(beats[1].narration).toContain('/voice/');
  expect(beats[2].id).toBe(items[6].id);
  const save = (draft, expectedRevision) =>
    request(app)
      .put('/api/v1/admin/content/lessons/plants/draft')
      .send({ draft, expectedRevision })
      .expect(200);
  await save({ id: 'plants', author: 'student', objective: 'How a seed grows', beats }, 0);
  const {
    body: { draft, references },
  } = await request(app).get('/api/v1/admin/content/lessons/plants/preview').expect(200);
  for (const [i, ref] of draft.beats[0].references.entries())
    ref.approval = references[i].matches[0].approval;
  await save(draft, 1);
  await request(app)
    .post('/api/v1/admin/content/lessons/plants/publish')
    .send({ expectedRevision: 2 })
    .expect(200);
  return beats;
}

async function runSchool(app, beats) {
  const post = async (action, body) =>
    (
      await request(app)
        .post('/api/v1/school/guided-lesson/exchange/alex/test/' + action)
        .send({ lessonId: 'plants', ...body })
        .expect(200)
    ).body;
  const { revision } = await post('review');
  const { saved } = await post('adopt', { revision, rules: [{ beatId: beats[3].id, skill: 'seeds' }] });
  const deviceId = 'gamepad:0:Twin';
  let view = await post('start', {
    revision,
    mappingVersion: saved.mappingVersion,
    bindings: { [deviceId]: 'alex' },
  });
  for (const type of [
    'next',
    'next',
    'next',
    'open',
    'vote',
    'close',
    'reveal',
    'next',
    'next',
    'next',
    'end',
  ]) {
    const command = {
      type,
      commandId: type + view.revision,
      revision: view.revision,
      deviceId,
      pollId: view.poll?.id,
      choice: 1,
    };
    view = await post('command', { id: view.id, command });
    if (type === 'close') await post('command', { id: view.id, command });
  }
  expect(view.ended).toBe(true);
}
