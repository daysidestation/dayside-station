import { expect, it, vi } from 'vitest';
import { createInstructRouter } from '#composition/instruct.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';

const path = '/api/v1/instruct/today';
it('registers GET and HEAD, enforces current administrator access and projects only School day fields', async () => {
  const listLearners = vi.fn(() => [{ id: 'sample', name: 'Sam', birthyear: 2015 }]);
  const execute = vi.fn(async ({ learnerId }) => ({ learnerId, studyDate: '1969-12-31', state: 'complete', sections: [{ subject: 'Math', state: 'obligated', private: true }] }));
  const { grant, revoke, as, valid, state } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 4,
    mount(app) {
      app.use('/api/v1/instruct', createInstructRouter({ householdId: 'home', schoolLearnerDirectory: { listLearners },
        completion: { execute }, clock: () => 1 }));
    },
  });
  expect((await as(null).get(path)).status).toBe(401);
  grant('instruct.today.read', 'member');
  expect((await as('member').get(path + '?teacherId=admin')).status).toBe(403);
  expect((await as('admin').get(path)).status).toBe(403);
  grant('instruct.today.read', 'admin');
  expect((await as('admin').get(path + '?householdId=other')).status).toBe(403);
  expect(listLearners).not.toHaveBeenCalled();
  const response = await as('admin').get(path + '?teacherId=other');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toContain('no-store');
  expect(valid('get', path, response)).toEqual({ studyDay: '1969-12-31', appointments: null, roster: [{ id: 'sample', name: 'Sam', state: 'complete', reviewCount: null, stuck: [], subjects: ['Math'] }] });
  expect(execute).toHaveBeenCalledWith({ learnerId: 'sample' });
  expect((await as('admin').head(path)).status).toBe(200);
  revoke('instruct.today.read', 'admin');
  expect((await as('admin').head(path)).status).toBe(403);
  state.current = false;
  expect((await as('admin').get(path)).status).not.toBe(200);
  expect(listLearners).toHaveBeenCalledTimes(2);
});

it('denies an API bypass under warn with a forged teacher profile and no roster or counts', async () => {
  const { watchRoutes } = await import('#composition/access/accessWarningMode.mjs');
  const { default: express } = await import('express');
  const { default: request } = await import('supertest');
  const listLearners = vi.fn();
  const router = createInstructRouter({ householdId: 'home', schoolLearnerDirectory: { listLearners } });
  const skipped = vi.fn();
  const row = { operation: 'GET ' + path, surfaceId: 'http.instruct' };
  const stop = watchRoutes({ routes: new Map([[router.stack[0], [row]]]), warnings: { skipped }, judge: vi.fn() });
  try {
    const app = express();
    app.use('/api/v1/instruct', (req, res, next) => {
      req.householdId = 'home';
      req.user = { sub: 'teacher', roles: ['admin'] };
      next();
    }, router);
    const response = await request(app).get(path + '?teacherId=teacher').set('X-Teacher', 'teacher');
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: 'Access denied' });
    expect(listLearners).not.toHaveBeenCalled();
    expect(skipped).toHaveBeenCalledWith(row.operation);
  } finally {
    stop();
  }
});

it('requires a separate People grant, validates the target and returns only that learner’s week and notes', async () => {
  const people = '/api/v1/instruct/people';
  const url = people + '?participantId=sample&studyDay=2026-12-28';
  const listLearners = vi.fn(() => [{ id: 'sample', name: 'Sam' }]);
  const learnerOversight = vi.fn(async learnerId => ({
    learnerId,
    feedback: [{ gradedAt: '2026-12-28T12:00Z', gradedBy: 'adult', note: 'Check spelling', secret: true }],
    attestations: [{ at: '2026-12-28T12:00Z', attestedBy: 'adult', reason: 'Finished on paper' }],
  }));
  const { grant, revoke, as, valid } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 4,
    mount(app) {
      app.use('/api/v1/instruct', createInstructRouter({
        householdId: 'home', schoolLearnerDirectory: { listLearners }, clock: () => 1,
        schoolReads: {
          getTeachers: { execute: async () => ({ teachers: [{ id: 'adult', name: 'Jordan' }] }) },
          learnerOversight,
          appointments: async () => [{ day: '2026-12-29', time: '14:00', title: 'Reading', participantName: 'Sam', instructorName: 'Jordan', private: true }],
        },
      }));
    },
  });
  grant('instruct.today.read', 'admin');
  grant('instruct.people.read', 'member');
  expect((await as('member').get(url + '&teacherId=adult')).status).toBe(403);
  expect((await as('admin').get(url)).status).toBe(403);
  expect(listLearners).not.toHaveBeenCalled();
  grant('instruct.people.read', 'admin');
  expect((await as('admin').get(url.replace('sample', 'other'))).status).toBe(404);
  expect((await as('admin').get(url.replace('12-28', '02-31'))).status).toBe(400);
  expect(learnerOversight).not.toHaveBeenCalled();
  const response = await as('admin').get(url);
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toContain('no-store');
  expect(valid('get', people, response)).toEqual({
    participantId: 'sample', studyDay: '2026-12-28', instructors: ['Jordan'],
    week: ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']
      .map(day => ({ day, state: null })),
    appointments: [{ day: '2026-12-29', time: '14:00', title: 'Reading', participantName: 'Sam', instructorName: 'Jordan' }],
    feedback: [{ by: 'Jordan', day: '2026-12-28', text: 'Check spelling' }],
    interventions: [{ by: 'Jordan', day: '2026-12-28', text: 'Finished on paper' }],
  });
  expect((await as('admin').head(url)).status).toBe(200);
  revoke('instruct.people.read', 'admin');
  expect((await as('admin').head(url)).status).toBe(403);
});
