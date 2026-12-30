// @vitest-environment jsdom
// "An app page on an owned device should never show a sign-in form. If one does, it is a fault in the
// device's setup or in this page's subject, not a step for the person to do."
// (__docs/reference/devices/ownership.md)
import React, { useEffect, useState } from 'react';
import { MantineProvider } from '@mantine/core';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DaysideAPI, daysideApiResponse } from '../../lib/api.mjs';
import { getToken, setSessionUser, setToken, subscribeToken } from '../../lib/auth.js';
import PhoneServiceAuth from './PhoneServiceAuth.jsx';

vi.mock('./LoginScreen.jsx', () => ({ default: () => <p>Sign-in form</p> }));

const CONTEXT = '/api/v1/auth/context';
let home;
const seen = (part) => home.asks.filter((url) => url.includes(part)).length;
const pass = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const jwt = (exp) => `x.${btoa(JSON.stringify({ sub: 'pat', exp }))}.y`;

beforeEach(() => {
  vi.useFakeTimers();
  window.dayside = { deviceId: 'phone' };
  home = { signedIn: false, asks: [], always401: false };
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async (url, { headers = {} } = {}) => {
    home.asks.push(String(url));
    if (String(url).includes(CONTEXT)) return Response.json(home.signedIn ? { user: { sub: 'pat', hid: 'home', roles: [] } } : {});
    return home.signedIn && !home.always401 && !headers.Authorization ? Response.json({ name: 'Tuesday' }) : new Response('', { status: 401 });
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete window.dayside;
  localStorage.clear();
  setSessionUser(null);
});

function Page({ path = '/api/v1/health/day' }) {
  const [name, setName] = useState('Loading');
  useEffect(() => { DaysideAPI(path).then((day) => setName(day.name)).catch(() => setName('Could not load')); }, [path]);
  return <><p>{name}</p><input aria-label="Note" /></>;
}
const open = (page = <Page />) => render(<MantineProvider env="test"><PhoneServiceAuth>{page}</PhoneServiceAuth></MantineProvider>);
const notice = () => screen.queryByText(/Couldn’t sign this phone in/);
const form = () => screen.queryByText('Sign-in form');

it('waits for the app to sign the phone in, then shows what was refused, with what was typed still there', async () => {
  open(<><Page /><Page path="/api/v1/health/week" /></>);
  await pass();
  fireEvent.change(screen.getAllByLabelText('Note')[0], { target: { value: 'two eggs' } });
  await pass(70_000);
  expect(screen.getAllByText('Loading')).toHaveLength(2);
  expect([notice(), form()]).toEqual([null, null]);
  const asks = seen(CONTEXT);
  expect(asks).toBeLessThanOrEqual(8);
  home.signedIn = true;
  await pass(25_000);
  expect(screen.getAllByText('Tuesday')).toHaveLength(2);
  expect(screen.getAllByLabelText('Note')[0].value).toBe('two eggs');
  expect([notice(), form()]).toEqual([null, null]);
});

it('says so beside the page when nobody signs it in within a minute and a half, and Retry reads again', async () => {
  open();
  await pass(90_000);
  expect(notice()).toBeNull();
  await pass(10_000);
  expect(notice()).toBeInTheDocument();
  expect(screen.getByText(/Close the app and open it again/)).toBeInTheDocument();
  expect(screen.getByText('Could not load')).toBeInTheDocument();
  expect([form(), screen.queryByRole('button', { name: 'Sign in' })]).toEqual([null, null]);
  const again = vi.fn();
  const stop = subscribeToken(again);
  home.signedIn = true;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await pass();
  expect(notice()).toBeNull();
  expect(again).toHaveBeenCalledOnce();
  stop();
});

it('failed, it asks nothing for further refusals, and tries again when somebody comes back to the page', async () => {
  open();
  await pass(100_000);
  const asks = seen(CONTEXT);
  await act(async () => { await DaysideAPI('/api/v1/health/week').catch(() => {}); });
  await pass(100_000);
  expect(seen(CONTEXT)).toBe(asks);
  home.signedIn = true;
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await pass();
  expect(notice()).toBeNull();
});

it('a change is refused at once and not sent a second time', async () => {
  open(<p>Page</p>);
  let status;
  await act(async () => { await DaysideAPI('/api/v1/health/day', { eggs: 2 }, 'POST').catch((error) => { status = error.status; }); });
  expect(status).toBe(401);
  home.signedIn = true;
  await pass(10_000);
  expect(seen('/health/day')).toBe(1);
});

it('a refusal that is not about the session ends as a failed read, with no notice and no round of asking', async () => {
  home.signedIn = true;
  home.always401 = true;
  const again = vi.fn();
  const stop = subscribeToken(again);
  open();
  await pass(200_000);
  expect(screen.getByText('Could not load')).toBeInTheDocument();
  expect([seen('/health/day'), seen(CONTEXT), notice()]).toEqual([2, 1, null]);
  await act(async () => { await DaysideAPI('/api/v1/health/day').catch(() => {}); });
  await pass();
  expect(again).toHaveBeenCalledOnce();
  stop();
});

it('a caller that reads the status itself also has the phone signed in', async () => {
  open(<p>Page</p>);
  const again = vi.fn();
  const stop = subscribeToken(again);
  await act(async () => { expect((await daysideApiResponse('/api/v1/device/activities')).status).toBe(401); });
  home.signedIn = true;
  await pass(3_000);
  expect(again).toHaveBeenCalled();
  stop();
});

it('a typed sign-in that ran out gives way to the owner', async () => {
  setToken(jwt(1));
  home.signedIn = true;
  open();
  await pass();
  expect(getToken()).toBeNull();
  expect(screen.getByText('Tuesday')).toBeInTheDocument();
});

it('somebody who signed in by hand here may do so again, over the page', async () => {
  setToken(jwt(4e9));
  open();
  await pass(100_000);
  expect(form()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await pass(1_000);
  expect(form()).toBeInTheDocument();
  expect(screen.getByLabelText('Note')).toBeInTheDocument();
});

it('elsewhere than in the phone app a refused read fails at once', async () => {
  delete window.dayside;
  open();
  await pass();
  expect(screen.getByText('Could not load')).toBeInTheDocument();
  expect(seen(CONTEXT)).toBe(0);
});
