import { afterEach, describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createStarterLibraryStation } from '#composition/starterLibrary.mjs';
import { createSchoolPackFixture, canonical } from '../../../_fixtures/starter-library/schoolPack.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { YamlAssignmentStore } from '../../../../__app_modules/learning/school/server/adapters/persistence/YamlAssignmentStore.mjs';
import { YamlWorkSessionDatastore } from '../../../../__app_modules/learning/school/server/adapters/persistence/YamlWorkSessionDatastore.mjs';
import { createSchoolCatalog } from '../../../../__app_modules/learning/school/server/composition/schoolCatalog.mjs';
import { nextMove } from '../../../../__app_modules/learning/school/server/application/usecases/offerSession.mjs';
import { reduceSession } from '../../../../__app_modules/learning/school/server/domain/sessions/sessionEvents.mjs';
import { CompositeLearningContentRepository } from '../../../../__app_modules/learning/school/server/application/sources/CompositeLearningRepositories.mjs';
import { ensureSession } from '../../../../__app_modules/learning/school/server/application/usecases/offerSession.mjs';
import { toQueueItem } from '../../../../__capabilities/playback/server/api/queue.mjs';
import { StarterContentProvider } from '../../../../__capabilities/starter-library/server/adapters/StarterContentProvider.mjs';
import { ResolveSubjectNext } from '../../../../__app_modules/learning/school/server/application/usecases/ResolveSubjectNext.mjs';
import { StartCatalogMediaLesson } from '../../../../__app_modules/learning/school/server/application/usecases/StartCatalogMediaLesson.mjs';
import { DispatchMedia } from '../../../../__app_modules/learning/school/server/application/usecases/DispatchMedia.mjs';
import { createInstalledSchoolRuntime } from '../../../../__app_modules/learning/school/server/adapters/catalog/InstalledSchoolRuntime.mjs';
import { validateUnit } from '../../../../__app_modules/learning/school/server/domain/curriculum/unitValidation.mjs';
import { planLearnerWork } from '../../../../__app_modules/learning/school/server/domain/planner.mjs';
import { CloseSessionOutcome } from '../../../../__app_modules/learning/school/server/application/usecases/CloseSessionOutcome.mjs';
import { RecordMediaCompletion } from '../../../../__app_modules/learning/school/server/application/usecases/RecordMediaCompletion.mjs';
import { RecordCheckpointAnswer } from '../../../../__app_modules/learning/school/server/application/usecases/RecordCheckpointAnswer.mjs';
import { ReadLessonSnapshot } from '../../../../__app_modules/learning/school/server/application/usecases/ReadLessonSnapshot.mjs';
import { GetTeacherSession } from '../../../../__app_modules/learning/school/server/application/usecases/GetTeacherSession.mjs';
import { createMediaLessonRouter } from '../../../../__app_modules/learning/school/server/api/mediaLesson.mjs';
import { Readable } from 'node:stream';
import { InstalledLearningCatalogRepository } from '../../../../__app_modules/learning/school/server/adapters/catalog/InstalledLearningCatalogRepository.mjs';
import { BuildLearningLesson } from '../../../../__app_modules/learning/school/server/application/catalog/BuildLearningLesson.mjs';

const root = new URL('../../../../__capabilities/starter-library/packs/school-math/', import.meta.url);
const fixturePack = async () => (await createSchoolPackFixture()).pack;
const sandboxes = [];
afterEach(async () => { await Promise.all(sandboxes.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true }))); });
async function fixture({ denied = null, mutate = null } = {}) {
  const { pack, bytes, release, reviewKeys, candidateHashes } = await createSchoolPackFixture({ denied, mutate });
  const sandbox = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'sl10-install-')); sandboxes.push(sandbox);
  const dataRoot = path.join(sandbox, 'data'); const mediaRoot = path.join(sandbox, 'media'); const policyRoot = path.join(sandbox, 'policy');
  await Promise.all([dataRoot, mediaRoot, policyRoot].map(dir => fs.mkdir(dir, { mode: 0o700 })));
  const runtime = createStarterLibraryStation({
    dataRoot, mediaRoot, release, publicKey: release.publicKey,
    reviewPublicKey: reviewKeys.publicKey, policyRoot,
    artifactOrigin: 'https://assets.example.invalid/starter/',
    artifactFetch: async url => {
      const relative = new URL(url).pathname.split('/school-math/1/')[1];
      if (!bytes.has(relative)) throw new Error('unexpected fixture path');
      return new Response(bytes.get(relative));
    },
    freeBytes: () => Number.MAX_SAFE_INTEGER,
  });
  await runtime.starterLibraryReady;
  const install = await runtime.starterPacks.installPack('school-math', '1', { authorize: async () => true });
  if (!denied && install.status !== 'installed') throw new Error(JSON.stringify(install));
  const repository = new InstalledLearningCatalogRepository({ library: runtime.installedLibrary, withCurrentPolicy: runtime.reviewUpdates.withCurrentPolicy });
  return { repository, install, runtime, pack, candidateHashes, sandbox, withdraw: async () => {
    const update = { sequence: 4, reviewedAt: '2026-12-11', records: [], withdrawnAssetIds: ['school-count-five-answer-v1'], withdrawnHashes: [] };
    const signature = sign(null, Buffer.from(canonical(update)), reviewKeys.privateKey).toString('base64');
    expect(await runtime.reviewUpdates.importReviewBundle(Buffer.from(canonical({ ...update, signature })))).toMatchObject({ accepted: true });
  } };
}

describe('installed School Math', () => {
  it('keeps the pending proposal disjoint from signed synthetic fixture assets', async () => {
    const proposal = JSON.parse(await fs.readFile(new URL('pack.json', root)));
    const { pack, candidateHashes } = await createSchoolPackFixture();
    expect(proposal.releaseStatus).toBe('pending-rights');
    expect(proposal.items[0].assets.some(asset => candidateHashes.has(asset.sha256))).toBe(false);
    expect(pack.items[0].assets.map(({ id, role }) => ({ id, role })))
      .toEqual(proposal.items[0].assets.map(({ id, role }) => ({ id, role })));

  });
  it('builds the authored lesson through the School catalog', async () => {
    const { repository, sandbox } = await fixture();
    const configService = { getDataDir: () => sandbox, getHouseholdPath: rel => path.join(sandbox, 'household', rel), getHouseholdAppConfig: () => ({ catalog: { access: { unassigned: 'visible' } } }) };
    const school = createSchoolCatalog({ configService, installed: repository, learnerDirectory: { hasLearner: async id => id === 'learner-a' } });
    expect((await school.query.list({ learnerId: 'learner-a' })).catalogs[0].catalogId).toBe('starter');
    const exposed = await school.query.lesson({ learnerId: 'learner-a', catalogId: 'starter', subjectId: 'math', courseId: 'number-sense', unitId: 'unit-1', lessonId: 'count-to-five' });
    expect(JSON.stringify(exposed)).not.toContain('\"answer\":');
    expect(await repository.listCatalogs()).toEqual([{ catalogId: 'starter', title: 'Starter School' }]);
    const lesson = await new BuildLearningLesson({ catalogs: repository, content: repository }).execute({ catalogId: 'starter', subjectId: 'math', courseId: 'number-sense', unitId: 'unit-1', lessonId: 'count-to-five' });
    expect(lesson.lesson.modules[0].document.blocks[1].text).toContain('five counters');
    expect((await repository.getCheckpointBank('starter-count-five-bank')).items[0]).toMatchObject({ id: 'count-five', answer: 'five' });
  });
  it('exposes only the assigned lifecycle unit at its catalog address', async () => {
    const { repository, sandbox } = await fixture();
    const configService = { getDataDir: () => sandbox, getHouseholdPath: rel => path.join(sandbox, 'household', rel), getHouseholdAppConfig: () => ({ catalog: {} }) };
    const assignments = new YamlAssignmentStore({ configService });
    await assignments.put({ learnerId: 'learner-a', units: ['starter-count-five'], courses: [] });
    const school = createSchoolCatalog({ configService, installed: repository, learnerDirectory: { hasLearner: async id => id === 'learner-a' } });
    const listed = await school.query.list({ learnerId: 'learner-a' });
    expect(listed.catalogs[0].subjects[0].courses[0].units[0].lessons[0].lessonId).toBe('count-to-five');
    expect(await school.query.lesson({ learnerId: 'learner-a', catalogId: 'starter', subjectId: 'math', courseId: 'number-sense', unitId: 'unit-1', lessonId: 'count-to-five' })).toMatchObject({ lesson: { lifecycleUnitId: 'starter-count-five' } });
  });
  it('reserves checkpoint-only settlement for explicitly validated installed content', async () => {
    const { bytes } = await createSchoolPackFixture();
    const unit = JSON.parse(bytes.get('lesson/unit.json'));
    expect(validateUnit(unit).errors).toContain('checkpointAssessment is reserved for installed content');
    expect(validateUnit(unit, { allowCheckpointAssessment: true }).errors).not.toContain('checkpointAssessment is reserved for installed content');
  });
  it('rejects installed units with unresolved checkpoint items or lesson references', async () => {
    for (const mutate of [
      (id, json) => { if (id === 'school-count-five-unit-v1') json.checkpoints[0].items = ['missing']; return json; },
      (id, json) => { if (id === 'school-count-five-notes-v1') json.blocks.push({ blockId: 'extra', type: 'prose', text: 'extra' }); return json; },
      (id, json) => { if (id === 'school-count-five-question-v1') json.answer = 'five'; return json; },
      (id, json) => { if (id === 'school-count-five-catalog-v1') json.subjects[0].courses[0].units[0].lessons.push({ lessonId: 'extra', title: 'Extra', modules: [{ moduleId: 'quiz', type: 'quiz', bankId: 'starter-count-five-bank' }] }); return json; },
      (id, json) => { if (id === 'school-count-five-catalog-v1') json.subjects[0].courses[0].units[0].lessons[0].modules[0].documentId = 'missing'; return json; },
    ]) {
      const { repository } = await fixture({ mutate });
      expect(await repository.getCatalog('starter')).toBeNull();
    }
  });
  it('never exposes the private checkpoint bank through generic hydration, even if authored content shadows the id', async () => {
    const { repository, sandbox } = await fixture();
    const configService = { getDataDir: () => sandbox, getHouseholdPath: rel => path.join(sandbox, 'household', rel), getHouseholdAppConfig: () => ({ catalog: {} }) };
    const school = createSchoolCatalog({ configService, installed: repository, learnerDirectory: { hasLearner: async () => true } });
    expect(await school.content.getQuestionBank('starter-count-five-bank')).toBeNull();
    const authored = { getQuestionBank: async () => ({ id: 'starter-count-five-bank', items: [{ id: 'q', answer: 'secret' }] }) };
    const content = new CompositeLearningContentRepository({ sources: [authored, repository], privateQuestionBankIds: repository.privateQuestionBankIds });
    expect(await content.getQuestionBank('starter-count-five-bank')).toBeNull();
    const original = await repository.getCatalog('starter');
    original.subjects[0].courses[0].units[0].lessons[0].modules = [{ moduleId: 'quiz', type: 'quiz', bankId: 'starter-count-five-bank' }];
    const catalogs = { getCatalog: async () => original };
    await expect(new BuildLearningLesson({ catalogs, content }).execute({ catalogId: 'starter', subjectId: 'math', courseId: 'number-sense', unitId: 'unit-1', lessonId: 'count-to-five' })).rejects.toThrow(/not found/);
  });
  it('holds the catalog closed when its item is unreviewed or withdrawn', async () => {
    for (const id of ['school-count-five-question-v1', 'school-count-five-answer-v1', 'school-count-five-media-v1']) {
      const denied = await fixture({ denied: id });
      expect(denied.install.status).not.toBe('installed');
      expect(await denied.repository.getCatalog('starter')).toBeNull();
    }
    const { repository, withdraw } = await fixture();
    expect(await repository.getCatalog('starter')).not.toBeNull();
    await withdraw();
    expect(await repository.getCatalog('starter')).toBeNull();
    expect(await repository.getCheckpointBank('starter-count-five-bank')).toBeNull();
  });
  it('fails closed when signed withdrawal lands between media completion and settlement', async () => {
    const { repository, sandbox, withdraw } = await fixture();
    const configService = { getDataDir: () => sandbox, getHouseholdPath: rel => path.join(sandbox, 'household', rel) };
    const sessions = new YamlWorkSessionDatastore({ configService });
    const { curriculum, bankReader } = createInstalledSchoolRuntime({ curriculum: { getUnit: async () => null, getManifest: async () => null, listUnits: async () => [], listWorks: async () => [] }, bankReader: { getBank: () => null }, installed: repository });
    await ensureSession({ entry: { unitId: 'starter-count-five' }, learnerId: 'learner-a', nowIso: new Date().toISOString(), sessions, newSessionId: () => 'withdraw-session', timezone: 'UTC' });
    const dispatch = new DispatchMedia({ curriculum, sessions, playback: { dispatch: async () => ({ dispatchId: 'd1' }) }, targets: [{ id: 'fixture', childSelectable: true }] });
    expect((await dispatch.execute({ sessionId: 'withdraw-session' })).status).toBe('dispatched');
    expect((await new RecordCheckpointAnswer({ curriculum, sessions, bankReader }).execute({ sessionId: 'withdraw-session', checkpointId: 'cp-10', itemId: 'count-five', given: 'five' })).correct).toBe(true);
    let injected = false, gatedReads = 0;
    const guardedCurriculum = new Proxy(curriculum, { get(target, key) {
      if (key === 'getUnit') return async id => { gatedReads += 1; return target.getUnit(id); };
      if (key === 'withCurrentCheckpointPolicy') return async (unitId, operation) => {
        if (!injected) { expect(gatedReads).toBeGreaterThanOrEqual(3); injected = true; await withdraw(); }
        return target.withCurrentCheckpointPolicy(unitId, operation);
      };
      return Reflect.get(target, key);
    } });
    const announcements = [];
    const close = new CloseSessionOutcome({ curriculum: guardedCurriculum, sessions, tokens: {}, assignments: { get: async () => ({ courses: [] }) }, grownUps: {}, planProjection: { project: async () => null }, realtime: { sessionOutcomeRecorded: event => announcements.push(event) } });
    const completion = new RecordMediaCompletion({ curriculum: guardedCurriculum, sessions, settleCheckpoint: sessionId => close.execute({ sessionId, checkpointClose: true }), realtime: { mediaLessonCompleted: event => announcements.push(event) } });
    const app = express(); app.use(express.json());
    app.use('/lesson', createMediaLessonRouter({ readLessonSnapshot: new ReadLessonSnapshot({ curriculum, sessions, bankReader }), recordCheckpointAnswer: new RecordCheckpointAnswer({ curriculum, sessions, bankReader }), recordMediaCompletion: completion }));
    expect((await request(app).post('/lesson/withdraw-session/ended')).status).toBe(410);
    expect((await request(app).post('/lesson/withdraw-session/ended')).status).toBe(410);
    const state = reduceSession(await sessions.readEvents('withdraw-session'));
    expect(state.state).toBe('media_completed');
    expect(state.outcome).toBeNull();
    expect(announcements).toEqual([]);
    expect((await sessions.readEvents('withdraw-session')).some(event => event.type === 'outcome_recorded')).toBe(false);
    expect(injected).toBe(true);
  });
  it('holds the signed policy writer lock across the real outcome append', async () => {
    const { repository, sandbox, withdraw } = await fixture();
    const configService = { getDataDir: () => sandbox, getHouseholdPath: rel => path.join(sandbox, 'household', rel) };
    const store = new YamlWorkSessionDatastore({ configService });
    const { curriculum, bankReader } = createInstalledSchoolRuntime({ curriculum: { getUnit: async () => null, getManifest: async () => null, listUnits: async () => [], listWorks: async () => [] }, bankReader: { getBank: () => null }, installed: repository });
    await ensureSession({ entry: { unitId: 'starter-count-five' }, learnerId: 'learner-a', nowIso: new Date().toISOString(), sessions: store, newSessionId: () => 'lock-session', timezone: 'UTC' });
    const dispatch = new DispatchMedia({ curriculum, sessions: store, playback: { dispatch: async () => ({ dispatchId: 'd1' }) }, targets: [{ id: 'fixture', childSelectable: true }] });
    await dispatch.execute({ sessionId: 'lock-session' });
    await new RecordCheckpointAnswer({ curriculum, sessions: store, bankReader }).execute({ sessionId: 'lock-session', checkpointId: 'cp-10', itemId: 'count-five', given: 'five' });
    let withdrawal, accepted = false, intercepted = false;
    const sessions = new Proxy(store, { get(target, key) {
      if (key === 'appendEvent') return async (sessionId, event, options) => {
        if (event.type === 'outcome_recorded') {
          intercepted = true;
          withdrawal = withdraw().then(() => { accepted = true; });
          await new Promise(resolve => setTimeout(resolve, 80));
          expect(accepted).toBe(false);
        }
        return target.appendEvent(sessionId, event, options);
      };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    } });
    const close = new CloseSessionOutcome({ curriculum, sessions, tokens: {}, assignments: { get: async () => ({ courses: [] }) }, grownUps: {}, planProjection: { project: async () => null } });
    const completion = new RecordMediaCompletion({ curriculum, sessions, settleCheckpoint: sessionId => close.execute({ sessionId, checkpointClose: true }) });
    expect((await completion.execute({ sessionId: 'lock-session' })).status).toBe('completed');
    expect(intercepted).toBe(true);
    await withdrawal;
    expect(accepted).toBe(true);
    expect((await store.readEvents('lock-session')).filter(event => event.type === 'outcome_recorded')).toHaveLength(1);
  });
  it('closes the installed unit if its question file disappears', async () => {
    const { repository, sandbox } = await fixture();
    const index = JSON.parse(await fs.readFile(path.join(sandbox, 'data/system/starter-library/installed.json')));
    const generation = index.versions.find(ref => ref.packId === 'school-math').generation;
    expect(await repository.getCatalog('starter')).not.toBeNull();
    await fs.rm(path.join(sandbox, 'media/.daylight-starter/generations', generation, 'school-math/1/lesson/question.json'));
    expect(await repository.getCatalog('starter')).toBeNull();
  });
  it('grades a real installed question and records the retry', async () => {
    const { repository, runtime, withdraw } = await fixture();
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'sl10-session-'));
    try {
      const sessions = new YamlWorkSessionDatastore({ configService: { getHouseholdPath: rel => path.join(temp, rel) } });
      const sid = 'ses_fixture';
      const at = new Date().toISOString();
      const opened = await ensureSession({ entry: { unitId: 'starter-count-five' }, learnerId: 'learner-a', nowIso: at, sessions, newSessionId: () => sid, timezone: 'UTC' });
      expect(opened.created).toBe(true);
      const base = { getUnit: async () => null, getManifest: async () => null, listUnits: async () => [], listWorks: async () => [] };
      const { curriculum, bankReader } = createInstalledSchoolRuntime({ curriculum: base, bankReader: { getBank: () => null }, installed: repository });
      const dispatch = new DispatchMedia({ curriculum, sessions, playback: { dispatch: async () => ({ dispatchId: 'disp_fixture' }) }, targets: [{ id: 'fixture', childSelectable: true }] });
      expect(await dispatch.execute({ sessionId: sid })).toMatchObject({ status: 'dispatched', contentId: 'starter:school-count-five' });
      const close = new CloseSessionOutcome({ curriculum, sessions, tokens: {}, assignments: { get: async () => ({ courses: [] }) }, grownUps: {}, planProjection: { project: async () => null } });
      let failSettlement = true;
      const completion = new RecordMediaCompletion({ curriculum, sessions, settleCheckpoint: async sessionId => { if (failSettlement) { failSettlement = false; throw new Error('synthetic transient'); } return close.execute({ sessionId, checkpointClose: true }); } });
      const app = express(); app.use(express.json());
      app.use('/lesson', createMediaLessonRouter({
        readLessonSnapshot: new ReadLessonSnapshot({ curriculum, sessions, bankReader }),
        recordCheckpointAnswer: new RecordCheckpointAnswer({ curriculum, sessions, bankReader }),
        recordMediaCompletion: completion,
      }));
      let unitReads = 0;
      const intermittent = new ReadLessonSnapshot({ sessions, curriculum: { isRestrictedUnit: () => true, getUnit: async () => (++unitReads === 1 ? repository.getUnit('starter-count-five') : null), getManifest: async () => null }, bankReader: { getBank: async () => null } });
      expect(await intermittent.execute({ sessionId: sid })).toMatchObject({ status: 'unknown_session' });
      let dispatchReads = 0;
      const racingDispatch = new DispatchMedia({ sessions, curriculum: { isRestrictedUnit: () => true, getUnit: async () => (++dispatchReads === 1 ? repository.getUnit('starter-count-five') : null) }, playback: {} });
      expect((await racingDispatch.execute({ sessionId: sid })).status).toBe('unavailable');
      const snapshot = await request(app).get(`/lesson/${sid}`);
      expect(snapshot.body.checkpoints[0].items[0]).toMatchObject({ id: 'count-five', prompt: expect.any(String) });
      expect(JSON.stringify(snapshot.body)).not.toContain('answer');
      const answer = given => request(app).post(`/lesson/${sid}/answer`).send({ checkpointId: 'cp-10', itemId: 'count-five', given });
      expect((await answer('four')).body).toMatchObject({ correct: false, attempts: 1 });
      expect((await answer('five')).body).toMatchObject({ correct: true, attempts: 2 });
      let answerReads = 0;
      const repeated = new RecordCheckpointAnswer({ sessions, curriculum: { isRestrictedUnit: () => true, getUnit: async () => (++answerReads === 1 ? repository.getUnit('starter-count-five') : null) }, bankReader });
      expect(await repeated.execute({ sessionId: sid, checkpointId: 'cp-10', itemId: 'count-five', given: 'five' })).toMatchObject({ status: 'unknown_session' });
      const teacher = await new GetTeacherSession({ sessions, curriculum }).execute({ sessionId: sid });
      expect(teacher.state.clearedCheckpoints).toMatchObject([{ checkpointId: 'cp-10', attempts: 2 }]);
      const assetsApp = express(); assetsApp.use('/starter', runtime.starterLibraryRouter);
      const key = runtime && (await repository.getCheckpointBank('starter-count-five-bank'));
      expect(key.items[0].answer).toBe('five');
      const item = await runtime.installedLibrary.resolveItem('starter:school-count-five');
      const playable = await new StarterContentProvider(runtime.installedLibrary).getItem('starter:school-count-five');
      expect(playable.mediaType).toBe('video');
      expect(toQueueItem(playable).contentTimeline).toMatchObject({ expectedEndSeconds: 22, rendererStartSeconds: 0, contentStartSeconds: 0 });
      expect((await request(assetsApp).get(playable.mediaUrl.replace('/api/v1/starter-library', '/starter'))).status).toBe(200);
      expect(item.assets.some(asset => asset.role === 'answer-key')).toBe(false);
      const keyAsset = (await fixturePack()).items[0].assets.find(asset => asset.role === 'answer-key');
      expect((await request(assetsApp).get(`/starter/assets/${keyAsset.id}`)).status).toBe(404);
      let reads = 0;
      const racing = new RecordMediaCompletion({ sessions, curriculum: { isRestrictedUnit: () => true, getUnit: async () => (++reads === 1 ? repository.getUnit('starter-count-five') : null) } });
      expect(await racing.execute({ sessionId: sid })).toMatchObject({ status: 'unknown_session', released: false });
      const first = await request(app).post(`/lesson/${sid}/ended`);
      expect(first.status).toBe(503);
      expect(first.body.status).toBe('settlement_unavailable');
      const pending = reduceSession(await sessions.readEvents(sid));
      expect(pending.state).toBe('media_completed');
      expect(nextMove(await repository.getUnit('starter-count-five'), pending).kind).toBe('settle');
      const configService = { getDataDir: () => temp, getHouseholdPath: rel => path.join(temp, rel), getHouseholdAppConfig: () => ({ catalog: {} }) };
      const assignments = new YamlAssignmentStore({ configService });
      await assignments.put({ learnerId: 'learner-a', units: ['starter-count-five'], courses: [] });
      const school = createSchoolCatalog({ configService, installed: repository, learnerDirectory: { hasLearner: async id => id === 'learner-a' } });
      const next = new ResolveSubjectNext({ curriculum, assignments, sessions, timezone: 'UTC', newSessionId: () => 'unexpected' });
      expect((await next.peek({ learnerId: 'learner-a', subject: 'math' })).move.kind).toBe('settle');
      const start = new StartCatalogMediaLesson({ catalog: school.query, next, dispatch, completion });
      const address = { learnerId: 'learner-a', catalogId: 'starter', subjectId: 'math', courseId: 'number-sense', unitId: 'unit-1', lessonId: 'count-to-five' };
      const done = await start.execute(address);
      expect(done).toMatchObject({ status: 'already_completed', released: true });
      const duplicate = await request(app).post(`/lesson/${sid}/ended`);
      expect(duplicate.body).toMatchObject({ status: 'already_completed', completed: true });
      expect((await sessions.readEvents(sid)).filter(event => event.type === 'media_completed')).toHaveLength(1);
      expect((await sessions.readEvents(sid)).filter(event => event.type === 'outcome_recorded')).toHaveLength(1);
      let completedReads = 0;
      const repeatedCompletion = new RecordMediaCompletion({ sessions, curriculum: { isRestrictedUnit: () => true, getUnit: async () => (++completedReads === 1 ? repository.getUnit('starter-count-five') : null) } });
      expect(await repeatedCompletion.execute({ sessionId: sid })).toMatchObject({ status: 'unknown_session', released: false });
      const finished = await new GetTeacherSession({ sessions, curriculum }).execute({ sessionId: sid });
      expect(finished.state).toMatchObject({ terminal: true, outcome: { result: 'passed' } });
      const plan = planLearnerWork({ learnerId: 'learner-a', assignment: { units: ['starter-count-five'] }, units: [await repository.getUnit('starter-count-five')], sessions: [finished.state] });
      expect(plan.completed).toHaveLength(1);
      expect(plan.inProgress).toHaveLength(0);
      await withdraw();
      expect((await close.execute({ sessionId: sid })).status).toBe('unavailable');
      expect((await dispatch.execute({ sessionId: sid })).status).toBe('unavailable');
      expect((await request(app).get(`/lesson/${sid}`)).status).toBe(410);
      expect((await request(app).post(`/lesson/${sid}/position`).send({ position: 12 })).status).toBe(410);
      expect((await answer('five')).status).toBe(410);
      expect((await request(app).post(`/lesson/${sid}/ended`)).status).toBe(410);
    } finally { await fs.rm(temp, { recursive: true, force: true }); }
  });
});
