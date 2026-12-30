// @vitest-environment jsdom
// A sign-in somebody typed on the phone can end while it is stored. Every page of the phone app gets over that by
// itself, whether or not it has PhoneServiceAuth (__docs/reference/devices/ownership.md).
import React from 'react';
import { MantineProvider } from '@mantine/core';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DaysideAPI, daysideApiResponse } from './api.mjs';
import { getToken, setSessionUser, setToken } from './auth.js';
import { _resetPhoneSignInForTests } from './phoneSignIn.js';
import PhoneServiceAuth from '../modules/Auth/PhoneServiceAuth.jsx';

const jwt = (sub, more = {}) => `x.${btoa(JSON.stringify({ sub, exp: 4e9, sid: 's1', ...more }))}.y`;
const reload = vi.fn();
let home;
/** Home as it answers at home in Warn: `cookie` is who the cookie signs in, `live` the typed sign-ins that work. */
beforeEach(() => {
  window.dayside = { deviceId: 'phone' };
  home = { cookie: 'pat', live: {}, saved: [], asks: [] };
  reload.mockClear();
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('location', { ...window.location, origin: window.location.origin, pathname: '/fitness', reload });
  vi.stubGlobal('fetch', vi.fn(async (url, { headers = {}, method = 'GET' } = {}) => {
    home.asks.push(`${method} ${String(url).split('/api/v1')[1]}`);
    const typed = headers.Authorization?.slice(7);
    const sub = typed ? home.live[typed] : home.cookie;
    if (String(url).includes('/auth/context')) return Response.json({ needsSetup: false, ...(sub && !home.sidless && { user: { sub } }) });
    if (home.refuses) return new Response('', { status: 401 });
    const says = headers['X-Dayside-Person'];
    if (method === 'GET') return sub ? Response.json({ sub }) : new Response('', { status: 401 });
    if (says && sub && says !== sub) return Response.json({ code: 'other_person' }, { status: 409 });
    if (says && !sub && says !== 'pat') return Response.json({ code: 'signed_out' }, { status: 401 });
    home.saved.push(sub ?? 'head');
    return Response.json({});
  }));
});
afterEach(() => {
  cleanup();
  _resetPhoneSignInForTests();
  vi.unstubAllGlobals();
  delete window.dayside;
  localStorage.clear();
  setSessionUser(null);
});

const save = () => DaysideAPI('/api/v1/fitness/x', { a: 1 }, 'POST').then(() => 'saved', (error) => error.status);
/** A page is loaded: what SetupCheck does on every page. */
async function load() {
  _resetPhoneSignInForTests();
  setSessionUser(null);
  const answer = await (await daysideApiResponse('/api/v1/auth/context')).json();
  setSessionUser(answer.user);
}

it('a change under a sign-in that is over is not saved; the sign-in is dropped, and the page starts over as the cookie\'s person', async () => {
  setToken(jwt('sam'));
  expect(await save()).toBe(401);
  expect([getToken(), home.saved, reload.mock.calls.length]).toEqual([null, [], 1]);
  const asks = home.asks.length;
  expect(await save()).toBe(401);
  expect(home.asks).toHaveLength(asks);
  await load();
  expect(await save()).toBe('saved');
  expect([home.saved, reload.mock.calls.length]).toEqual([['pat'], 1]);
});

it.each([['ended', {}], ['ran out', { exp: 1 }]])('the owner opens a page over a visitor\'s sign-in that %s: healed as it loads, before anything is pressed', async (_how, more) => {
  setToken(jwt('sam', more));
  await load();
  expect([getToken(), reload.mock.calls.length]).toEqual([null, 1]);
  await load();
  expect(await save()).toBe('saved');
  expect([home.saved, reload.mock.calls.length]).toEqual([['pat'], 1]);
});

it('a page with PhoneServiceAuth is healed as it loads too, and by its own look later', async () => {
  setToken(jwt('sam'));
  await load();
  expect(getToken()).toBeNull();
  await load();
  setToken(jwt('sam', { sid: undefined }));
  const over = vi.fn();
  render(<MantineProvider env="test"><PhoneServiceAuth reload={over}><p>Page</p></PhoneServiceAuth></MantineProvider>);
  await act(async () => { await save(); });
  expect([getToken(), home.saved, over.mock.calls.length, reload.mock.calls.length]).toEqual([null, [], 1, 1]);
});

it('nobody is known by the cookie: after the fresh start no name is sent', async () => {
  home.cookie = null;
  setToken(jwt('sam'));
  expect(await save()).toBe(401);
  await load();
  expect(await save()).toBe('saved');
  expect(home.saved).toEqual(['head']);
  expect(fetch.mock.calls.at(-1)[1].headers).not.toHaveProperty('X-Dayside-Person');
});

it('the cookie is the same person\'s: the page goes on, and a read is asked again', async () => {
  setToken(jwt('pat'));
  expect(await DaysideAPI('/api/v1/fitness/day')).toEqual({ sub: 'pat' });
  expect([getToken(), reload.mock.calls.length]).toEqual([null, 0]);
  setToken(jwt('pat'));
  expect((await daysideApiResponse('/api/v1/fitness/day')).status).toBe(200);
  setToken(jwt('pat'));
  expect((await (await daysideApiResponse('/api/v1/auth/context')).json()).user).toEqual({ sub: 'pat' });
});

it('a sign-in that works is never dropped, whatever is refused', async () => {
  const token = jwt('sam');
  home.live = { [token]: 'sam' };
  setToken(token);
  await load();
  home.refuses = true;
  expect(await save()).toBe(401);
  await DaysideAPI('/api/v1/fitness/day').catch(() => {});
  expect([getToken(), reload.mock.calls.length]).toEqual([token, 0]);
});

it('one from before sessions says nothing of itself: only home\'s own word ends it', async () => {
  const token = jwt('sam', { sid: undefined });
  setToken(token);
  home.live = { [token]: 'sam' };
  home.sidless = true;
  await load();
  home.refuses = true;
  await save();
  expect(getToken()).toBe(token);
  home.refuses = false;
  home.live = {};
  await save();
  expect([getToken(), reload.mock.calls.length]).toEqual([null, 1]);
});

it('home cannot be asked: the sign-in stays', async () => {
  setToken(jwt('sam'));
  const answer = fetch.getMockImplementation();
  fetch.mockImplementation(async (url, init) => (String(url).includes('/auth/context') ? new Response('', { status: 503 }) : answer(url, init)));
  expect(await save()).toBe(401);
  expect([getToken(), reload.mock.calls.length]).toEqual([jwt('sam'), 0]);
});
