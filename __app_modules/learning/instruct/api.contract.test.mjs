import { expect, it, vi } from 'vitest';
import { createInstructRouter } from '#composition/instruct.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';

const path = '/api/v1/instruct/today';
it('registers GET and HEAD, enforces current administrator access and projects only School day fields', async () => {
  const listLearners = vi.fn(() => [{ id: 'sample', name: 'Sam', birthyear: 2015 }]);
  const execute = vi.fn(async ({ learnerId }) => ({ learnerId, studyDate: '1969-12-31', state: 'complete', sections: ['private'] }));
  const { grant, revoke, as, valid, state } = await routerFixture({
    owner: '__app_modules/learning/instruct', owned: () => true, count: 2,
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
  expect(valid('get', path, response)).toEqual({ studyDay: '1969-12-31', roster: [{ name: 'Sam', state: 'complete' }] });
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
