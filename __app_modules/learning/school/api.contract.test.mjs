import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { ActionCatalog } from '#apps/auth/ActionCatalog.mjs';
import { AccessService } from '#apps/auth/AccessService.mjs';
import { MembershipDirectory } from '#apps/auth/MembershipDirectory.mjs';
import { captureExpressAssembly } from '#composition/access/httpSurfaceCapture.mjs';
import { validateApiPayload } from '#composition/access/openApiValidation.mjs';
import { verifyRegisteredOwnerContract } from '../../../tests/_lib/api-contract/verifyOwnerContract.mjs';
import { roomAccess } from '#api/middleware/screenIdentityResolver.mjs';
import { RecordTeacherNote } from './server/application/usecases/RecordTeacherNote.mjs';
import { createSchoolRouter } from './server/api/school.mjs';
import { createLanguageRouter } from './server/api/language.mjs';
import { createLanguageReelsRouter } from './server/api/languageReels.mjs';
import { createRubiksCubeRouter } from './server/api/rubiksCube.mjs';
import { createGuidedLessonRouter } from './server/api/guidedLesson.mjs';
import { createMeasuresRouter } from './server/api/measures.mjs';

const owner = '__app_modules/learning/school';
const prefix = '/api/v1/school';
it('reconciles mounted School handlers and preserves registered subject and teacher authorization', async () => {
  const catalog = new ActionCatalog();
  const effects = [];
  const stationEffects = [];
  const notes = [];
  const teacherGate = { assert: ({ userId }) => { expect(userId).toBe('learner'); } };
  const noteWriter = new RecordTeacherNote({ teacherGate, notes: { append: entry => notes.push(entry) },
    idGen: () => 'note-1', clock: () => new Date('2026-12-14T12:00:00Z'), logger: {} });
  const station = { id: 'den', kind: 'device', householdId: 'home',
    grants: ['room.view', 'activity.record'].map(action => ({ action, scope: 'resource', resource: { type: 'app', id: 'school' } })) };
  const origin = 'https://station.example';
  const member = { householdId: 'home', personId: 'p', storageKey: 'learner', accountId: 'a', roles: ['member'], ageClass: 'adult', active: true };
  const directory = new MembershipDirectory({ memberships: { read: () => ({ members: [member] }) } });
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
      app.use('/api/v1', roomAccess({ registry: { verifyStation: () => station }, stationOrigin: origin,
        installationHousehold: 'home', scopedAuth: runtime,
        activitySeats: { issueRoomSeat: () => 'seat', recordActivity: async (input, _screen, current) => {
          if (input.seatId !== 'seat' || !await current()) return null;
          stationEffects.push(input.eventId); return { groupReceipt: 'receipt-1' };
        } } }));
      const router = createSchoolRouter({
        schoolService: { sessionLearner: id => id === 'mine' ? 'learner' : 'other',
          answer: ({ sessionId }) => { effects.push(sessionId); return { ok: true }; } },
        cardLadderStudy: { get: ({ userId, sittingId }) => ({ userId, sittingId }) },
        recordTeacherNote: noteWriter,
      });
      const language = () => createLanguageRouter({ languageAudioResource: {} });
      router.use('/language', language());
      router.use('/sentence-ladder', language());
      router.use('/language-reels', createLanguageReelsRouter());
      router.use('/rubiks-cube', createRubiksCubeRouter({ revision: 1 }));
      router.use('/guided-lesson', createGuidedLessonRouter({ exchange: {} }));
      app.use(prefix, router);
      app.use('/api/v1/measures', createMeasuresRouter({ weeklyMeasures: { execute: () => ({ learners: [] }) } }));
      return app;
    } });
  const compiled = verifyRegisteredOwnerContract({ catalog, capture, owner, count: 400,
    owned: row => ['http.school', 'http.measures'].includes(row.surfaceId) });
  expect(compiled.permissions).toHaveLength(9);
  expect(compiled.permissions.every(p => !p.defaultRoles.length)).toBe(true);
  expect(catalog.action('school.teacher.write').authority).toBe('admin');
  expect(catalog.action('school.participant.write').relationship).toBe('subject');
  expect(catalog.action('school.station-activity.write').callerKinds).toEqual(['device']);
  const app = request(capture.result);
  const auth = call => call.set('Authorization', 'Bearer verified');
  await auth(app.post(prefix + '/sessions/mine/answer')).send({ itemId: 'q' }).expect(200);
  const before = [...effects];
  await auth(app.post(prefix + '/sessions/foreign/answer')).send({ itemId: 'q' }).expect(403);
  await app.post(prefix + '/sessions/mine/answer').send({ itemId: 'q' }).expect(401);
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
  member.roles = ['member'];
  await auth(app.post(prefix + '/teacher-notes')).send(note).expect(403);
  expect(notes).toEqual([written.body.entry]);
  expect(effects).toEqual(before);
  for (const alias of ['card-ladder', 'word-ladder']) {
    await auth(app.get(prefix + '/' + alias + '/sittings/s1')).query({ userId: 'learner' }).expect(200);
    await auth(app.get(prefix + '/' + alias + '/sittings/s1')).query({ userId: 'other' }).expect(403);
  }
  await auth(app.post(prefix + '/activity')).send({ seatId: 'seat', eventId: 'event' }).expect(403);
  expect(effects).toEqual(before);
  const postStation = () => app.post(prefix + '/activity').set({ Host: 'station.example', Origin: origin,
    'X-Forwarded-Proto': 'https', Cookie: '__Host-dayside_station=verified' }).send({ seatId: 'seat', eventId: 'event' });
  await postStation().expect(200, { groupReceipt: 'receipt-1' });
  station.grants.pop();
  await postStation().expect(403);
  expect(stationEffects).toEqual(['event']);
}, 60000);
