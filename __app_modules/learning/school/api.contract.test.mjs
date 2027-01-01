import express from 'express';
import { observeAccountRefusals, ungranted } from '../../../tests/_lib/api-contract/observeAccountRefusals.mjs';
import { observeOutcome } from '../../../tests/_lib/api-contract/observeOutcome.mjs';
import request from 'supertest';
import { expect, it } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { verifyRegisteredOwnerContract } from '../../../tests/_lib/api-contract/verifyOwnerContract.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { SchoolService } from './server/application/SchoolService.mjs';
import { SchoolApiSessionService } from './server/application/services/SchoolApiSessionService.mjs';
import { FlashcardStudyService } from './server/application/FlashcardStudyService.mjs';
import { FlashcardSchedulerPolicyResolver } from './server/application/FlashcardSchedulerPolicyResolver.mjs';
import { TsFsrsEngine } from './server/adapters/flashcards/TsFsrsEngine.mjs';
import { bankContentRev, GuestForbiddenError, SessionGoneError } from './server/domain/index.mjs';
import { ValidationError, EntityNotFoundError, DomainInvariantError } from '#domains/core/errors/index.mjs';
import { RecordTeacherNote } from './server/application/usecases/RecordTeacherNote.mjs';
import { createSchoolRouter } from './server/api/school.mjs';
import { createLanguageRouter } from './server/api/language.mjs';
import { createLanguageReelsRouter } from './server/api/languageReels.mjs';
import { createRubiksCubeRouter } from './server/api/rubiksCube.mjs';
import { createGuidedLessonRouter } from './server/api/guidedLesson.mjs';
import { createMeasuresRouter } from './server/api/measures.mjs';
import * as sharedScreenPolicy from '#apps/auth/sharedScreen.mjs';

const owner = '__app_modules/learning/school';
const prefix = '/api/v1/school';
it('reconciles mounted School handlers and preserves registered subject and teacher authorization', async () => {
  const catalog = new ActionCatalog();
  const attempts = [];
  const bank = { id: 'addition', title: 'Addition', audience: 'generic', items: [
    { id: 'number', type: 'short_answer', prompt: '2 + 2?', answer: '4' },
    { id: 'matching', type: 'matching', prompt: 'Match', pairs: [{ left: '2+2', right: '4' }, { left: '3+2', right: '5' }] },
    { id: 'multiple', type: 'multi_select', prompt: 'Even numbers?', choices: ['2', '3', '4'], answers: ['2', '4'] },
    { id: 'boolean', type: 'true_false', prompt: '2+2=4', answer: true },
  ] };
  const sittings = new Map();
  const sittingStore = {
    read: (learnerId, bankId) => sittings.get(`${learnerId}:${bankId}`),
    upsert: (learnerId, bankId, sitting) => sittings.set(`${learnerId}:${bankId}`, structuredClone(sitting)),
    remove: (learnerId, bankId) => sittings.delete(`${learnerId}:${bankId}`),
  };
  const schoolService = new SchoolService({
    sittings: sittingStore,
    datastore: { readBankRaw: () => null, readAllBankRaws: async () => [], readAllAttempts: () => attempts,
      appendAttempt: (_user, attempt) => { attempts.push(attempt); return true; } },
    userService: { getProfile: id => ['learner', 'other'].includes(id) ? { id } : null, getHouseholdRoster: () => [{ id: 'learner' }, { id: 'other' }] },
    bankSources: [{ resolve: id => id === bank.id ? bank : null, listSummaries: () => [] }],
    now: () => Date.parse('2026-12-14T12:00:00Z'), logger: {},
  });
  const foreign = schoolService.openSession({ userId: 'other', bankId: bank.id, mode: 'quiz' }).sessionId;
  const deck = { id: 'vocabulary', assessment: { bankId: bank.id }, cards: [{ cardId: 'card-1' }] };
  const learning = { catalogId: 'main', subjectId: 'math', courseId: 'arithmetic', unitId: 'addition',
    lessonId: 'lesson-1', moduleId: 'flashcards' };
  const assignments = { get: async () => ({ programs: [{ programId: 'flashcards', deckId: deck.id }] }) };
  const policyResolver = new FlashcardSchedulerPolicyResolver({ assignments,
    policySource: { householdScheduler: () => ({}), learnerScheduler: () => ({}) },
    catalog: { lesson: async () => ({ lesson: { modules: [{ moduleId: learning.moduleId, type: 'flashcards', deck }] } }) } });
  let flashcardState = { cards: {}, sessions: {}, events: [] };
  const flashcardStudy = new FlashcardStudyService({
    assignments, grader: schoolService, policyResolver, scheduler: new TsFsrsEngine(),
    progressStore: { read: () => structuredClone(flashcardState), update: (_user, fn) => {
      flashcardState = fn(structuredClone(flashcardState)); return flashcardState;
    } },
    decks: { getFlashcardDeck: async id => id === deck.id ? deck : null },
    now: () => Date.parse('2026-12-14T12:00:00Z'), id: () => 'flash-session',
  });
  const reelReads = [];

  const stationEffects = [];
  const notes = [];
  const teacherGate = { assert: ({ userId }) => { expect(userId).toBe('learner'); } };
  const noteWriter = new RecordTeacherNote({ teacherGate, notes: { append: entry => notes.push(entry) },
    idGen: () => 'note-1', clock: () => new Date('2026-12-14T12:00:00Z'), logger: {} });
  const station = { id: 'den', kind: 'device', householdId: 'home',
    grants: ['room.view', 'activity.record'].map(action => ({ action, scope: 'resource', resource: { type: 'app', id: 'school' } })) };
  const origin = 'https://station.example';
  const member = { householdId: 'home', personId: 'p', storageKey: 'learner', accountId: 'a', roles: ['member'], ageClass: 'adult', active: true };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: [member, ungranted] }) } });
  const grants = ['school.participant.read', 'school.participant.write', 'school.teacher.write', 'school.teacher.read', 'school.read', 'measures.roster.read']
    .map(action => ({ id: action, action, scope: action.includes('participant') ? 'self' : 'household', effect: 'allow', grantee: { kind: 'account', id: 'a' } }));
  const runtime = { catalog, directory, routes: { enabledFor: () => true, isCurrent: () => true }, sessionStore: { resolve: () => true },
    accessService: new AccessService({ catalog, memberships: directory, audit: () => true, clock: () => 1,
      policies: { read: () => ({ householdId: 'home', revision: 1, grants }) } }) };
  const capture = await captureExpressAssembly({ Router: express.Router, catalog,
    policyRuntime: () => ({ runtime, primary: 'home', enforce: true }), assemble() {
      const app = express().set('trust proxy', 'loopback');
      app.use(express.json(), (req, _res, next) => {
        req.householdId = 'home';
        if (req.get('Authorization') === 'Bearer verified') {
          req.user = { sub: 'learner', hid: 'home' };
          req.authIdentity = { membership: member, householdId: 'home', actor: { kind: 'account', id: 'a' },
            session: { id: 's' }, evidence: [{ kind: 'session', ref: 's', expiresAt: 100 }] };
        }
        next();
      });
      app.use('/api/v1', roomAccess({ sharedScreen: sharedScreenPolicy, registry: { verifyStation: () => station },         installationHousehold: 'home', scopedAuth: runtime,
        activitySeats: { issueRoomSeat: () => 'seat', recordActivity: async (input, _screen, current) => {
          if (input.seatId !== 'seat' || !await current()) return null;
          stationEffects.push(input.eventId); return { groupReceipt: 'receipt-1' };
        } } }));
      const router = createSchoolRouter({
        schoolService, flashcardStudy, schoolApiSessions: new SchoolApiSessionService({ school: schoolService, flashcards: flashcardStudy }),
        schoolErrors: { GuestForbiddenError, SessionGoneError },
        coreErrors: { ValidationError, EntityNotFoundError, DomainInvariantError }, logger: {},
        cardLadderStudy: { get: ({ userId, sittingId }) => ({ userId, sittingId }) },
        recordTeacherNote: noteWriter,
      });
      const language = () => createLanguageRouter({ languageAudioResource: {} });
      router.use('/language', language());
      router.use('/sentence-ladder', language());
      router.use('/language-reels', createLanguageReelsRouter({
        grants: { verify: (grant, { reelId }) => grant === 'reel-grant' && reelId === 'reel-1'
          ? { ok: true, payload: { reelId, revision: 'current' } } : { ok: false } },
        service: { getReel: () => ({ revision: 'current' }), mediaResource: id => { reelReads.push(id); return {}; } },
        sendFileResource: (_req, res) => res.type('video/mp4').send(Buffer.from('fixture video')),
      }));
      router.use('/rubiks-cube', createRubiksCubeRouter({ revision: 1 }));
      router.use('/guided-lesson', createGuidedLessonRouter({ exchange: {} }));
      app.use(prefix, router);
      app.use('/api/v1/measures', createMeasuresRouter({ weeklyMeasures: { execute: () => ({ learners: [] }) } }));
      return app;
    } });
  // The rest need a configured installation: see api.contract.installed.test.mjs.
  const compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, count: 405, partial: true,
    owned: row => ['http.school', 'http.measures'].includes(row.surfaceId) });
  expect(compiled.permissions).toHaveLength(9);
  expect(compiled.permissions.filter(p => p.defaultRoles.length).map(p => p.id).sort())
    .toEqual(['school.curriculum.read']);
  expect(catalog.action('school.teacher.write').authority).toBe('admin');
  expect(catalog.action('school.participant.write').relationship).toBe('subject');
  expect(catalog.action('school.station-activity.write').callerKinds).toEqual(['device']);
  const app = request(capture.result);
  // Quiz answers need a live sitting and activity needs a station.
  // Exercise those two separately below.
  await observeAccountRefusals({ app: capture.result, runtime,
    operations: compiled.operations.filter(row => row.action !== 'school.station-activity.write'
      && row.operationId !== 'school.sessions.sessionId.answer.post'),
    prepare(call, { action, method }) {
      if (!action.startsWith('school.participant.')) return;
      const subject = { userId: ungranted.storageKey, learnerId: ungranted.storageKey };
      call.query({ ...subject, audience: 'learner', scopeType: 'learner', scopeId: ungranted.storageKey });
      if (!['get', 'head'].includes(method)) call.send(subject);
    },
  });
  const auth = call => call.set('Authorization', 'Bearer verified');
  const document = compiled.openApi;
  const jsonSchema = path => document.paths[prefix + path].post;
  const validateRequest = (path, body) => validateApiPayload(jsonSchema(path).requestBody.content['application/json'].schema, body, document);
  const validateResponse = (path, body) => validateApiPayload(jsonSchema(path).responses['200'].content['application/json'].schema, body, document);
  async function post(path, concretePath, body) {
    expect(validateRequest(path, body), concretePath).toEqual([]);
    const response = await auth(app.post(prefix + concretePath)).send(body).expect(200);
    expect(validateResponse(path, response.body), concretePath).toEqual([]);
    observeOutcome(jsonSchema(path).operationId, 'positive', response);
    return response.body;
  }
  const open = async mode => (await post('/sessions', '/sessions', { userId: 'learner', bankId: bank.id, mode })).sessionId;
  const quiz = await open('quiz');
  const answer = '/sessions/{sessionId}/answer';
  const input = [{ itemId: 'number', given: '4' },
    { itemId: 'matching', given: bank.items[1].pairs },
    { itemId: 'multiple', given: ['2', '4'] },
    { itemId: 'boolean', given: true }];
  for (const body of input) {
    const result = await post(answer, '/sessions/' + quiz + '/answer', body);
    expect(result).toMatchObject({ correct: true, expected: body.given, attemptId: expect.any(String) });
  }
  const flash = await open('flashcard');
  const self = { itemId: 'number', selfGrade: 'correct' };
  expect(await post(answer, '/sessions/' + flash + '/answer', self)).toEqual({ attemptId: expect.any(String) });
  const probe = await open('learning_probe');
  const probeAnswer = { itemId: 'number', given: '4', probeAttemptNumber: 1, responseId: 'probe-1' };
  const result = await post(answer, '/sessions/' + probe + '/answer', probeAnswer);
  expect(await post(answer, '/sessions/' + probe + '/answer', probeAnswer)).toEqual(result);
  expect(attempts.map(row => ({ itemId: row.itemId, correct: row.correct, given: row.given }))).toEqual([
    ...input.map(row => ({ ...row, correct: true })),
    { itemId: 'number', correct: true, given: null }, { itemId: 'number', correct: true, given: '4' },
  ]);
  expect(validateRequest(answer, { itemId: 'number', given: '4', selfGrade: 'correct' }).length).toBeGreaterThan(0);
  expect(validateRequest(answer, { itemId: 'number' }).length).toBeGreaterThan(0);
  const before = structuredClone(attempts);
  observeOutcome(jsonSchema(answer).operationId, 'denied',
    await auth(app.post(prefix + '/sessions/' + foreign + '/answer')).send(input[0]).expect(403));
  observeOutcome(jsonSchema(answer).operationId, 'invalid-context',
    await app.post(prefix + '/sessions/' + quiz + '/answer').send(input[0]).expect(401));
  await auth(app.post(prefix + '/sessions/' + flash + '/answer')).send({ ...self, given: '4' }).expect(400);
  expect(attempts).toEqual(before);

  // A legacy persisted sitting may have an unknown verdict. SchoolService
  // keeps its position in the ordered prefix and returns null, not a miss.
  sittingStore.upsert('learner', bank.id, {
    mode: 'quiz', sessionId: 'legacy-session',
    startedAt: '2026-12-14T11:00:00Z', bankRev: bankContentRev(schoolService.getBank(bank.id)),
    answers: [{ itemId: 'number', correct: true }, { itemId: 'matching' }, { itemId: 'multiple', correct: false }],
  });
  const resumed = await post('/sessions', '/sessions', { userId: 'learner', bankId: bank.id, mode: 'quiz' });
  expect(resumed).toEqual({ sessionId: 'legacy-session',
    resume: { answeredItemIds: ['number', 'matching', 'multiple'], score: 1, outcomes: [true, null, false] } });
  expect(attempts).toEqual(before);

  const results = document.paths[prefix + '/users/{userId}/results'].get.responses['200'].content['application/json'].schema;
  for (const query of [{}, { bankId: bank.id }]) {
    const response = await auth(app.get(prefix + '/users/learner/results')).query(query).expect(200);
    expect(validateApiPayload(results, response.body, document)).toEqual([]);
    observeOutcome('school.users.userId.results.get', 'positive', response);
  }

  const opened = await post('/flashcards/open', '/flashcards/open', { userId: 'learner', deckId: deck.id, learning });
  const assessment = await post('/flashcards/{deckId}/assessment', '/flashcards/' + deck.id + '/assessment',
    { userId: 'learner', learning, testPlan: { types: ['matching'], count: 1 } });
  expect(assessment.bank.items.map(item => item.id)).toEqual(['matching']);
  const reviewPath = '/flashcards/{sessionId}/review';
  const review = { userId: 'learner', cardId: 'card-1', rating: 'good', direction: 'back_to_front', mode: 'learn' };
  const rated = await post(reviewPath, '/flashcards/' + opened.session.sessionId + '/review', review);
  expect(rated.card.reviews).toBe(1);
  expect(rated.session.reviews).toBe(1);
  expect(flashcardState.events).toContainEqual(expect.objectContaining({ type: 'flashcard_review', rating: 'good', direction: 'back_to_front' }));
  expect(validateRequest(reviewPath, { ...review, rating: 3 }).length).toBeGreaterThan(0);
  expect(validateRequest(reviewPath, { ...review, direction: 'forward' }).length).toBeGreaterThan(0);
  const beforeReview = structuredClone(flashcardState);
  await auth(app.post(prefix + '/flashcards/' + opened.session.sessionId + '/review')).send({ ...review, userId: 'other' }).expect(403);
  const invalidRating = await auth(app.post(prefix + '/flashcards/' + opened.session.sessionId + '/review')).send({ ...review, rating: 3 });
  expect(invalidRating.status).toBeGreaterThanOrEqual(400);
  expect(flashcardState).toEqual(beforeReview);

  expect(document.components.parameters.SchoolQueryGrant.required).toBe(true);
  await auth(app.get(prefix + '/language-reels/media/reel-1')).expect(403);
  expect(reelReads).toEqual([]);
  observeOutcome('school.language-reels.media.reelId.get', 'positive',
    await auth(app.get(prefix + '/language-reels/media/reel-1')).query({ grant: 'reel-grant' }).expect(200));
  expect(reelReads).toEqual(['reel-1']);
  const note = { learnerId: 'learner', note: 'Read chapter 1', from: 'learner' };
  await auth(app.post(prefix + '/teacher-notes')).send(note).expect(403);
  expect(notes).toEqual([]);
  member.roles = ['admin'];
  const written = await auth(app.post(prefix + '/teacher-notes')).send(note).expect(201);
  expect(notes).toEqual([written.body.entry]);
  const noteSchema = compiled.openApi.paths[prefix + '/teacher-notes'].post;
  expect(validateApiPayload(noteSchema.requestBody.content['application/json'].schema, note, compiled.openApi)).toEqual([]);
  expect(validateApiPayload(noteSchema.requestBody.content['application/json'].schema, { note: 10 }, compiled.openApi).length).toBeGreaterThan(0);
  expect(validateApiPayload(noteSchema.responses['201'].content['application/json'].schema, written.body, compiled.openApi)).toEqual([]);
  observeOutcome(noteSchema.operationId, 'positive', written);
  member.roles = ['member'];
  await auth(app.post(prefix + '/teacher-notes')).send(note).expect(403);
  expect(notes).toEqual([written.body.entry]);
  expect(attempts).toEqual(before);
  for (const alias of ['card-ladder', 'word-ladder']) {
    observeOutcome('school.' + alias + '.sittings.sittingId.get', 'positive',
      await auth(app.get(prefix + '/' + alias + '/sittings/s1')).query({ userId: 'learner' }).expect(200, { userId: 'learner', sittingId: 's1' }));
    await auth(app.get(prefix + '/' + alias + '/sittings/s1')).query({ userId: 'other' }).expect(403);
  }
  await auth(app.post(prefix + '/activity')).send({ seatId: 'seat', eventId: 'event' }).expect(403);
  expect(attempts).toEqual(before);
  const postStation = () => app.post(prefix + '/activity').set({ Host: 'station.example', Origin: origin,
    'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=verified' }).send({ seatId: 'seat', eventId: 'event' });
  observeOutcome('school.activity.post', 'invalid-context', await postStation().unset('Origin').expect(403));
  expect(stationEffects).toEqual([]);
  observeOutcome('school.activity.post', 'positive', await postStation().expect(200, { groupReceipt: 'receipt-1' }));
  station.grants.pop();
  observeOutcome('school.activity.post', 'denied', await postStation().expect(403));
  expect(stationEffects).toEqual(['event']);
}, 60000);
