import express from 'express';
import { expect, it, vi } from 'vitest';
import { routerFixture } from '../../tests/_lib/api-contract/routerFixture.mjs';
import { createMeetingApprovalsRouter, meetingAskBody } from '#api/v1/routers/meetingApprovals.mjs';

const base = '/api/v1/meeting-approvals/screens', url = 'https://example.zoom.us/j/81234567890';
const askId = '00000000-0000-4000-8000-000000000000';
const route = base + '/{deviceId}/asks', one = route + '/{askId}';

async function mounted() {
  const service = {
    parentsFor: vi.fn(async () => ({ parents: [{ id: 'p', name: 'Pat' }] })),
    ask: vi.fn(async () => ({ askId, expiresAt: 1 })),
    status: vi.fn(async () => ({ state: 'launched', observedInFront: true })),
    cancel: vi.fn(async () => ({ ok: true })),
  };
  const fixture = await routerFixture({ owner: '__capabilities/device-dispatch', count: 6, partial: true, json: false,
    owned: row => row.operation.includes('/api/v1/meeting-approvals/'),
    mount(app) {
      app.use(meetingAskBody);
      app.use(express.json()); // the fixture's own parser is off so the body guard runs first, as installed
      app.use('/api/v1/meeting-approvals', createMeetingApprovalsRouter({ service: () => service, householdId: 'home', screens: () => [{ id: 'tv', label: 'TV' }] }));
    } });
  return { ...fixture, service };
}

it('answers an unsigned browser: the routes are public and grant nothing', async () => {
  const { as, valid, compiled } = await mounted();
  const operations = Object.keys(compiled.openApi.paths).filter(p => p.startsWith('/api/v1/meeting-approvals'));
  expect(operations.sort()).toEqual([base, route, one].sort());
  valid('get', base, await as(null).get(base).expect(200));
  valid('post', route, await as(null).post(base + '/tv/asks').send({ approverId: 'p', url }).expect(201));
  valid('get', one, await as(null).get(base + '/tv/asks/' + askId).expect(200));
  valid('delete', one, await as(null).delete(base + '/tv/asks/' + askId).expect(200));
  valid('post', route, await as(null).post(base + '/tv/asks').send({ approverId: 'p' }).expect(400));
});

it('is not a way around the signed-in meeting route', async () => {
  const { as, service } = await mounted();
  // Nothing about being signed in changes what an ask can do: it only asks.
  await as('member').post(base + '/tv/asks').send({ approverId: 'p', url }).expect(201);
  expect(service.ask).toHaveBeenCalledWith('home', { deviceId: 'tv', approverId: 'p', url });
});
