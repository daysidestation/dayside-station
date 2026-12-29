import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createFinanceRouter } from './finance.mjs';
import { FinanceLayoutService } from '../application/FinanceLayoutService.mjs';

// The status and code pairs clients rely on, whatever words the service uses (SD08.3).
const good = { version: 1, home: 'main', tabs: [{ id: 'main', label: 'Main', fit: true,
  tiles: { savings: { type: 'savings' } }, rows: [{ tiles: ['savings'] }] }] };
const PATH = '/dashboard-layout';

function app({ writes = true, unreadable = false } = {}) {
  let entry = { found: false };
  const repository = {
    read: () => { if (unreadable) throw new Error('store down'); return entry; },
    write: (_scope, value) => { if (writes) entry = { found: true, value }; return writes; },
  };
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    Object.assign(req, { householdId: 'home', financeHouseholdId: 'home', user: { sid: 's', sub: 'sam', hid: 'home' } });
    next();
  });
  server.use(createFinanceRouter({ financeService: {}, layoutService: new FinanceLayoutService(repository) }));
  return server;
}

const revisionOf = async (server) => (await request(server).get(PATH).expect(200)).body.revision;

it('a saved layout answers 200 with the layout and its new revision', async () => {
  const server = app();
  const revision = await revisionOf(server);
  const { status, body } = await request(server).put(PATH).send({ revision, layout: good });
  expect(status).toBe(200);
  expect(Object.keys(body).sort()).toEqual(['household', 'layout', 'owner', 'revision', 'status']);
  expect(body).toMatchObject({ owner: 'sam', household: 'home', status: 'custom', layout: good });
  expect(body.revision).toBe(await revisionOf(server));
  expect(body.revision).not.toBe(revision);
});

it.each([
  ['a malformed request', {}, () => ({ layout: good }), 422, 'invalid_request'],
  ['a layout that does not validate', {}, (revision) => ({ revision, layout: {} }), 422, 'invalid_layout'],
  ['a stale revision', {}, () => ({ revision: 'old', layout: good }), 409, 'dashboard_conflict'],
  ['a write that does not land', { writes: false }, (revision) => ({ revision, layout: good }), 503, 'dashboard_unavailable'],
])('%s', async (_name, options, body, status, code) => {
  const server = app(options);
  const response = await request(server).put(PATH).send(body(await revisionOf(server)));
  expect([response.status, response.body]).toEqual([status, { code }]);
});

it('a store that cannot be read answers 503', async () => {
  const server = app({ unreadable: true });
  for (const response of [await request(server).get(PATH), await request(server).put(PATH).send({ revision: 'x', layout: good })]) {
    expect([response.status, response.body]).toEqual([503, { code: 'dashboard_unavailable' }]);
  }
});
