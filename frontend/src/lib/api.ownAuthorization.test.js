// @vitest-environment jsdom
// A request can bring its own Authorization, such as a take's controller token. It is then not sent as the page's
// person, and what home says to it tells nothing of the page's sign-in (__docs/reference/devices/ownership.md).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statedPerson } from '../../../__backend/src/4_api/middleware/statedPerson.mjs';
import { press } from '../modules/Admin/Director/useRecording.js';
import { DaysideAPI, daysideApiResponse } from './api.mjs';
import { getToken, setSessionUser, setToken } from './auth.js';
import { _resetPhoneSignInForTests } from './phoneSignIn.js';

const jwt = (sub) => `x.${btoa(JSON.stringify({ sub, exp: 4e9, sid: 's1' }))}.y`;
const CONTROL = '/api/v1/recording/control';
const reload = vi.fn();
let live, takeOver, sent, asks;
const check = statedPerson({ headOfHousehold: () => 'pat' });

/** Home: who a bearer or the cookie signs in, then the real check, then a route that takes the controller token only. */
async function home(url, { headers = {}, method = 'GET' } = {}) {
  const has = new Headers(headers);
  const path = new URL(url, 'http://home').pathname.replace('/api/v1', '');
  const bearer = has.get('Authorization')?.replace('Bearer ', '');
  const sub = bearer ? live[bearer] : 'pat';
  asks.push(path);
  if (path === '/auth/context') return Response.json({ needsSetup: false, ...(sub && { user: { sub } }) });
  let refused = null;
  const res = { set() {}, status(status) { return { json(body) { refused = Response.json(body, { status }); } }; } };
  check({ method, path, get: (name) => has.get(name) ?? undefined, user: sub ? { sub } : null }, res, () => {});
  if (refused) return refused;
  sent.push([has.get('Authorization'), has.get('X-Dayside-Person')]);
  if (path === '/recording/control') return bearer === 'take' && !takeOver ? Response.json({ ok: true }) : Response.json({ code: 'signed_out' }, { status: 401 });
  return Response.json({ ok: true });
}

beforeEach(() => {
  window.dayside = { deviceId: 'phone' };
  live = { [jwt('sam')]: 'sam' };
  takeOver = false;
  sent = [];
  asks = [];
  reload.mockClear();
  vi.stubGlobal('location', { ...window.location, origin: window.location.origin, pathname: '/admin', reload });
  vi.stubGlobal('fetch', vi.fn(home));
});
afterEach(() => {
  _resetPhoneSignInForTests();
  vi.unstubAllGlobals();
  delete window.dayside;
  localStorage.clear();
  setSessionUser(null);
});

describe('a request with its own Authorization, in the phone app', () => {
  it("Director's play and pause work for an administrator who is not the head of household", async () => {
    setSessionUser({ sub: 'sam' });
    await expect(press('take', { action: 'pause' })).resolves.toEqual({ ok: true });
    expect(sent).toEqual([['Bearer take', null]]);
  });

  it('refused, it leaves the working typed sign-in and the page alone', async () => {
    setToken(jwt('sam'));
    await expect(press('take', { action: 'pause' })).resolves.toEqual({ ok: true });
    takeOver = true;
    await expect(press('take', { action: 'pause' })).rejects.toMatchObject({ status: 401, code: 'signed_out' });
    await expect(DaysideAPI(CONTROL, { a: 1 }, 'POST', { headers: { Authorization: 'Bearer take' } })).rejects.toMatchObject({ status: 401 });
    expect([getToken(), reload.mock.calls.length]).toEqual([jwt('sam'), 0]);
  });

  it.each([
    ['lower case', { authorization: 'Bearer take' }],
    ['upper case', { AUTHORIZATION: 'Bearer take' }],
    ['Headers', new Headers({ Authorization: 'Bearer take' })],
  ])('in any spelling: %s', async (_name, headers) => {
    setToken(jwt('sam'));
    expect((await daysideApiResponse(CONTROL, { method: 'POST', data: {}, headers })).status).toBe(200);
    await DaysideAPI(CONTROL, { a: 1 }, 'POST', { headers });
    expect(sent).toEqual([['Bearer take', null], ['Bearer take', null]]);
  });

  it('any other request still names the page\'s person, whatever else its caller adds', async () => {
    setToken(jwt('sam'));
    await DaysideAPI('/api/v1/fitness/x', { a: 1 }, 'POST', { headers: { 'x-dayside-device': 'fleet:tv' } });
    await daysideApiResponse('/api/v1/fitness/x', { method: 'POST', data: {}, headers: { Authorization: undefined } });
    expect(sent).toEqual([[`Bearer ${jwt('sam')}`, 'sam'], [`Bearer ${jwt('sam')}`, 'sam']]);
    expect(new Headers(fetch.mock.calls[0][1].headers).get('X-Dayside-Device')).toBe('fleet:tv');
  });
});
