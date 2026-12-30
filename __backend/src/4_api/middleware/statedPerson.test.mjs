import express from 'express';
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import { statedPerson } from './statedPerson.mjs';

let who, head, done, app;
beforeEach(() => {
  who = 'owner';
  head = 'owner';
  done = vi.fn();
  app = express();
  app.use((req, _res, next) => { if (who) req.user = { sub: who, roles: [] }; next(); });
  app.use(statedPerson({ headOfHousehold: () => head, logger: { warn() {} } }));
  app.all(['/any', '/auth/session'], (req, res) => { done(req.method, req.user?.sub ?? null); res.json({}); });
});
const send = (method, person, path = '/any') => {
  const call = request(app)[method](path);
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

it('nobody is signed in, and the page is the head of household\'s: the route decides as before, and the name gives nothing', async () => {
  who = null;
  expect((await send('post', 'owner')).status).toBe(200);
  expect(done).toHaveBeenCalledWith('POST', null);
});

it.each([['the head stands in', 'owner'], ['the house has no head', null]])('nobody is signed in, and the page is somebody else\'s: refused before it is saved as another\'s (%s)', async (_what, named) => {
  who = null;
  head = named;
  const res = await send('post', 'visitor');
  expect([res.status, res.body.code]).toEqual([401, 'signed_out']);
  expect(done).not.toHaveBeenCalled();
});

it('nobody is signed in: signing in, reading, and a request that names nobody go on as before', async () => {
  who = null;
  expect((await send('post', 'visitor', '/auth/session')).status).toBe(200);
  expect((await send('get', 'visitor')).status).toBe(200);
  expect((await send('post')).status).toBe(200);
});

it('a read is not a change', async () => {
  expect((await send('get', 'visitor')).status).toBe(200);
});
