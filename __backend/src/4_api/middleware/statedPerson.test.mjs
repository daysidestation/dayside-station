import express from 'express';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { statedPerson } from './statedPerson.mjs';

let who, done, app;
beforeEach(() => {
  who = 'owner';
  done = vi.fn();
  app = express();
  app.use((req, _res, next) => { if (who) req.user = { sub: who, roles: [] }; next(); });
  app.use(statedPerson({ logger: { warn() {} } }));
  app.all('/any', (req, res) => { done(req.method, req.user?.sub ?? null); res.json({}); });
});
const send = (method, person) => {
  const call = request(app)[method]('/any');
  return person === undefined ? call : call.set('X-Dayside-Person', person);
};

it.each(['post', 'put', 'patch', 'delete'])('a %s from a page that is another person\'s is refused before anything is done', async (method) => {
  const res = await send(method, 'visitor');
  expect([res.status, res.body.code]).toEqual([409, 'other_person']);
  expect(res.headers['cache-control']).toBe('private, no-store');
  expect(JSON.stringify(res.body)).not.toMatch(/owner|visitor/);
  expect(done).not.toHaveBeenCalled();
});

it('the same person goes on, also with a name outside ASCII', async () => {
  expect((await send('post', 'owner')).status).toBe(200);
  who = 'zoë';
  expect((await send('post', encodeURIComponent('zoë'))).status).toBe(200);
});

it.each([['no header', undefined], ['an empty one', '']])('%s: as before', async (_what, person) => {
  expect((await send('post', person)).status).toBe(200);
  expect(done).toHaveBeenCalledWith('POST', 'owner');
});

it('a value that cannot be read is nobody\'s name', async () => {
  expect((await send('post', '%E0%A4%A')).status).toBe(409);
});

it('nobody is signed in: the route decides as before, and the name gives nothing', async () => {
  who = null;
  expect((await send('post', 'owner')).status).toBe(200);
  expect(done).toHaveBeenCalledWith('POST', null);
});

it('a read is not a change', async () => {
  expect((await send('get', 'visitor')).status).toBe(200);
});
