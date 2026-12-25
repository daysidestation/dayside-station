import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createMeetingApprovalsRouter, meetingAskBody } from '#api/v1/routers/meetingApprovals.mjs';

const URL_ = 'https://us02web.zoom.us/j/81234567890?pwd=abc123';
const known = (code, status) => Object.assign(new Error(code), { code, status });
const id = '00000000-0000-4000-8000-000000000000';

function fixture(over = {}) {
  const service = {
    parentsFor: vi.fn(async (_h, { deviceId }) => ({ parents: deviceId === 'tv' ? [{ id: 'p', name: 'Pat' }] : [] })),
    ask: vi.fn(async () => ({ askId: id, expiresAt: 9 })),
    status: vi.fn(async () => ({ state: 'pending' })),
    cancel: vi.fn(async () => ({ ok: true })),
    ...over,
  };
  const logs = [];
  const app = express();
  app.use(meetingAskBody);
  app.use(express.json());
  app.use('/api/v1/meeting-approvals', createMeetingApprovalsRouter({
    service: () => service, householdId: 'h', logger: { warn: (...a) => logs.push(a) },
    screens: () => [{ id: 'tv', label: 'Living Room TV' }, { id: 'den', label: 'Den' }],
  }));
  return { http: request(app), service, logs };
}
const base = '/api/v1/meeting-approvals/screens';

it('lists only screens that have a parent who can approve', async () => {
  const { http } = fixture();
  const res = await http.get(base).expect(200);
  expect(res.body).toEqual({ screens: [{ id: 'tv', label: 'Living Room TV', parents: [{ id: 'p', name: 'Pat' }] }] });
  expect(res.headers['cache-control']).toContain('no-store');
});

it('asks one parent for one invitation and answers 201 with only an ask id', async () => {
  const { http, service } = fixture();
  const res = await http.post(`${base}/tv/asks`).send({ approverId: 'p', url: URL_ }).expect(201);
  expect(res.body).toEqual({ ok: true, askId: id, expiresAt: 9 });
  expect(JSON.stringify(res.body)).not.toContain('abc123');
  expect(service.ask).toHaveBeenCalledWith('h', { deviceId: 'tv', approverId: 'p', url: URL_ });
});

it.each([
  ['extra field', { approverId: 'p', url: URL_, deviceId: 'tv' }],
  ['no url', { approverId: 'p' }],
  ['no parent', { url: URL_ }],
  ['non-string url', { approverId: 'p', url: 5 }],
  ['huge url', { approverId: 'p', url: 'https://x.zoom.us/j/81234567890?' + 'a'.repeat(3000) }],
  ['odd parent id', { approverId: '../x', url: URL_ }],
  ['array', [1]],
])('refuses %s before anything is asked', async (_name, body) => {
  const { http, service } = fixture();
  await http.post(`${base}/tv/asks`).send(body).expect(400);
  expect(service.ask).not.toHaveBeenCalled();
});

it('refuses a query string, a non-JSON body and an odd screen id without asking', async () => {
  const { http, service } = fixture();
  await http.post(`${base}/tv/asks?url=${encodeURIComponent(URL_)}`).send({ approverId: 'p', url: URL_ }).expect(400);
  await http.post(`${base}/tv/asks`).set('Content-Type', 'text/plain').send('x').expect(400);
  await http.post(`${base}/-bad/asks`).send({ approverId: 'p', url: URL_ }).expect(400);
  expect(service.ask).not.toHaveBeenCalled();
});

it('a malformed body never echoes the invitation', async () => {
  const { http } = fixture();
  const res = await http.post(`${base}/tv/asks`).set('Content-Type', 'application/json').send(`{"url":"${URL_}"`).expect(400);
  expect(JSON.stringify(res.body)).not.toContain('abc123');
});

it.each([['NOT_ACCEPTED', 400], ['NO_PHONE', 403], ['JUST_ASKED', 429], ['ALREADY_OPEN', 409], ['PHONE_UNAVAILABLE', 503]])('maps %s to %i', async (code, status) => {
  const { http } = fixture({ ask: vi.fn(async () => { throw known(code, status); }) });
  const res = await http.post(`${base}/tv/asks`).send({ approverId: 'p', url: URL_ }).expect(status);
  expect(res.body).toEqual({ ok: false, code });
});

it('an unexpected failure answers 503 and logs no invitation', async () => {
  const { http, logs } = fixture({ ask: vi.fn(async () => { throw new Error('boom ' + URL_); }) });
  const res = await http.post(`${base}/tv/asks`).send({ approverId: 'p', url: URL_ }).expect(503);
  expect(JSON.stringify([res.body, logs])).not.toContain('abc123');
});

it('reports and withdraws an ask by its id', async () => {
  const { http, service } = fixture();
  expect((await http.get(`${base}/tv/asks/${id}`).expect(200)).body).toEqual({ state: 'pending' });
  expect(service.status).toHaveBeenCalledWith('h', { deviceId: 'tv', askId: id });
  await http.delete(`${base}/tv/asks/${id}`).expect(200);
  expect(service.cancel).toHaveBeenCalledWith('h', { deviceId: 'tv', askId: id });
  await http.get(`${base}/tv/asks/x`).expect(400);
});

it('is unavailable when the household has no such service', async () => {
  const app = express();
  app.use('/api/v1/meeting-approvals', createMeetingApprovalsRouter({ service: () => null, screens: () => [], householdId: 'h' }));
  await request(app).get(base).expect(503);
});
