// @vitest-environment jsdom
// "An app page on an owned device should never show a sign-in form. If one does, it is a fault in the
// device's setup or in this page's subject, not a step for the person to do."
// (__docs/reference/devices/ownership.md)
import React, { useEffect, useState } from 'react';
import { MantineProvider } from '@mantine/core';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildHeaders, DaysideAPI, daysideApiResponse } from '../../lib/api.mjs';
import { getToken, setSessionUser, setToken, subscribeToken } from '../../lib/auth.js';
import { _resetPhoneSignInForTests, phoneRefusedWords } from '../../lib/phoneSignIn.js';
import PhoneServiceAuth from './PhoneServiceAuth.jsx';

vi.mock('./LoginScreen.jsx', () => ({ default: ({ onLogin }) => <button type="button" onClick={onLogin}>Sign-in form</button> }));

const CONTEXT = '/api/v1/auth/context';
let home;
const seen = (part) => home.asks.filter((url) => url.includes(part)).length;
const pass = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const jwt = (exp, sub = 'pat', sid) => `x.${btoa(JSON.stringify({ sub, exp, sid }))}.y`;

beforeEach(() => {
  vi.useFakeTimers();
  window.dayside = { deviceId: 'phone' };
  home = { signedIn: false, who: 'pat', asks: [], always401: false, saved: [] };
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async (url, { headers = {}, method = 'GET' } = {}) => {
    home.asks.push(String(url));
    const typed = headers.Authorization?.slice(7);
    if (String(url).includes(CONTEXT)) {
      if (home.contextDown) return new Response('', { status: 503 });
      const sub = typed ? home.typed : home.signedIn && home.who;
      return Response.json({ ...(home.owned !== undefined && { deviceOwned: home.owned }), ...(sub && { user: { sub, hid: 'home', roles: [] } }) });
    }
    if (method !== 'GET' && home.signedIn && !typed) {
      const says = headers['X-Dayside-Person'];
      if (says && says !== home.who) return Response.json({ code: 'other_person' }, { status: 409 });
      if (!home.always401) home.saved.push(home.who);
    }
    return home.signedIn && !home.always401 && !headers.Authorization ? Response.json({ name: 'Tuesday' }) : new Response('', { status: 401 });
  }));
});
afterEach(() => {
  cleanup();
  _resetPhoneSignInForTests();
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

it('a change pressed while the phone waits looks first whether it is signed in by now, and goes out once', async () => {
  open();
  await pass(40_000);
  home.signedIn = true;
  await act(async () => { await DaysideAPI('/api/v1/health/meal', { eggs: 2 }, 'POST'); });
  expect(seen('/health/meal')).toBe(1);
  expect(screen.getByText('Tuesday')).toBeInTheDocument();
});

it('a change pressed after it failed does the same, and leaves the notice when nobody signed it in', async () => {
  open();
  await pass(100_000);
  await act(async () => { await DaysideAPI('/api/v1/health/meal', { eggs: 2 }, 'POST').catch(() => {}); });
  expect(notice()).toBeInTheDocument();
  home.signedIn = true;
  await act(async () => { await daysideApiResponse('/api/v1/health/meal', { method: 'POST', data: { eggs: 2 } }); });
  expect(notice()).toBeNull();
  expect(seen('/health/meal')).toBe(2);
});

it('looking early does not shorten the wait', async () => {
  open();
  await pass(10_000);
  for (let i = 0; i < 12; i += 1) await act(async () => { await DaysideAPI('/api/v1/health/meal', {}, 'POST').catch(() => {}); });
  await pass(80_000);
  expect(notice()).toBeNull();
  await pass(10_000);
  expect(notice()).toBeInTheDocument();
});

it('when the typed sign-in of somebody else ran out, the owner starts with a fresh page and the draft goes nowhere', async () => {
  const reload = vi.fn();
  setToken(jwt(1, 'sam'));
  function Draft() {
    // A page that saves what was typed as it closes.
    useEffect(() => () => { void DaysideAPI('/api/v1/notes', { body: 'Sam’s words' }, 'POST').catch(() => {}); }, []);
    return <Page />;
  }
  render(<MantineProvider env="test"><PhoneServiceAuth reload={reload}><Draft /></PhoneServiceAuth></MantineProvider>);
  home.signedIn = true;
  await pass();
  expect(reload).toHaveBeenCalledOnce();
  expect(screen.queryByLabelText('Note')).toBeNull();
  expect([seen('/notes'), getToken()]).toEqual([0, null]);
  await act(async () => { expect((await daysideApiResponse('/api/v1/notes', { method: 'POST', data: {} })).status).toBe(401); });
  expect(seen('/notes')).toBe(0);
});

it('a change pressed while the owner takes over from somebody else is never sent as the owner', async () => {
  const reload = vi.fn();
  setSessionUser({ sub: 'sam' });
  render(<MantineProvider env="test"><PhoneServiceAuth reload={reload}><Page /></PhoneServiceAuth></MantineProvider>);
  await pass(10_000);
  setSessionUser(null);
  home.signedIn = true;
  await act(async () => { await DaysideAPI('/api/v1/notes', { body: 'Sam’s words' }, 'POST').catch(() => {}); });
  expect(seen('/notes')).toBe(0);
  expect(reload).toHaveBeenCalledOnce();
});

it.each([
  ['DaysideAPI', () => DaysideAPI('/api/v1/notes', { body: 'Sam’s words' }, 'POST').catch((error) => error)],
  ['daysideApiResponse', () => daysideApiResponse('/api/v1/notes', { method: 'POST', data: {} })],
])('signed in by cookie only, a change after the app renewed as the owner is saved for nobody (%s)', async (_name, save) => {
  const reload = vi.fn();
  home.signedIn = true;
  home.who = 'sam';
  setSessionUser({ sub: 'sam' });
  render(<MantineProvider env="test"><PhoneServiceAuth reload={reload}><Page /></PhoneServiceAuth></MantineProvider>);
  await pass();
  await act(async () => { await save(); });
  expect(home.saved).toEqual(['sam']);
  // No request of this page was refused in between, so it cannot know.
  home.who = 'pat';
  // The page's context was read again meanwhile, by a move to another address.
  setSessionUser({ sub: 'pat' });
  let answer;
  await act(async () => { answer = await save(); });
  expect([home.saved, answer.status]).toEqual([['sam'], 401]);
  expect(reload).toHaveBeenCalledOnce();
  const asks = home.asks.length;
  await act(async () => { await save(); });
  expect(home.asks).toHaveLength(asks);
  // A request that is not sent by DaysideAPI still says whose page this was.
  expect(buildHeaders(null)['X-Dayside-Person']).toBe('sam');
});

it('a page says who it is only in the phone app', async () => {
  setSessionUser({ sub: 'zoë' });
  open(<p>Page</p>);
  expect(buildHeaders(null)['X-Dayside-Person']).toBe('zo%C3%AB');
  delete window.dayside;
  expect(buildHeaders(null)).not.toHaveProperty('X-Dayside-Person');
});

it('a look that gets no answer does not let the change go out', async () => {
  open();
  await pass(10_000);
  home.signedIn = true;
  home.who = 'kim';
  home.contextDown = true;
  let error;
  await act(async () => { error = await DaysideAPI('/api/v1/notes', { body: 'x' }, 'POST').catch((failure) => failure); });
  expect([seen('/notes'), error.transient, error.status]).toEqual([0, true, undefined]);
  await act(async () => { expect((await daysideApiResponse('/api/v1/notes', { method: 'POST', data: {} })).status).toBe(503); });
  expect(seen('/notes')).toBe(0);
});

it('the first refused change of a while looks before it says why', async () => {
  home.signedIn = true;
  home.always401 = true;
  open(<p>Page</p>);
  for (const wait of [0, 61_000]) {
    await pass(wait);
    let status;
    await act(async () => { await DaysideAPI('/api/v1/health/day', { eggs: 2 }, 'POST').catch((error) => { status = error.status; }); });
    expect([status, phoneRefusedWords()]).toEqual([403, 'This phone’s owner isn’t allowed to do that.']);
  }
  await pass(61_000);
  await act(async () => { await daysideApiResponse('/api/v1/health/day', { method: 'POST', data: {} }); });
  expect(phoneRefusedWords()).toBe('This phone’s owner isn’t allowed to do that.');
});

it('signing in as somebody else in the notice starts the page over too', async () => {
  const reload = vi.fn();
  setToken(jwt(4e9, 'sam'));
  render(<MantineProvider env="test"><PhoneServiceAuth reload={reload}><Page /></PhoneServiceAuth></MantineProvider>);
  await pass(100_000);
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await pass(1_000);
  setToken(jwt(4e9, 'kim'));
  fireEvent.click(screen.getByText('Sign-in form'));
  await pass();
  expect(reload).toHaveBeenCalledOnce();
});

it('a typed sign-in that was ended gives way to the phone’s own, when it is the same person', async () => {
  setToken(jwt(4e9, 'pat', 's1'));
  home.signedIn = true;
  open();
  await pass();
  expect([getToken(), notice()]).toEqual([null, null]);
  expect(screen.getByText('Tuesday')).toBeInTheDocument();
});

it('a typed sign-in that still works and is not allowed ends at once as not allowed', async () => {
  setToken(jwt(4e9, 'sam', 's1'));
  home.typed = 'sam';
  home.signedIn = true;
  open(<p>Page</p>);
  let status;
  await act(async () => { await DaysideAPI('/api/v1/admin/x').catch((error) => { status = error.status; }); });
  expect([status, notice()]).toEqual([403, null]);
  await pass(100_000);
  expect([notice(), getToken() !== null]).toEqual([null, true]);
});

it('a refusal under the phone’s own good session is said as not allowed', async () => {
  home.signedIn = true;
  home.always401 = true;
  open(<p>Page</p>);
  let status;
  await act(async () => { await DaysideAPI('/api/v1/admin/x').catch((error) => { status = error.status; }); });
  expect(status).toBe(403);
});

it('a phone that belongs to nobody does not wait, and offers the sign-in in place of advice about pairing', async () => {
  home.owned = false;
  open();
  await pass();
  expect(screen.getByText('Could not load')).toBeInTheDocument();
  expect(notice()).toBeNull();
  expect(screen.getByText('Nobody is signed in on this phone.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  expect(form()).toBeNull();
  expect(home.asks.filter((url) => url.includes('device=phone'))).toHaveLength(1);
});

it('asked once whose the phone is, it does not ask that again', async () => {
  home.owned = true;
  open();
  await pass(100_000);
  expect(notice()).toBeInTheDocument();
  expect(home.asks.filter((url) => url.includes('device=phone'))).toHaveLength(1);
});

function Woken() {
  const [day, setDay] = useState('Loading');
  useEffect(() => {
    const read = () => { if (!document.hidden) DaysideAPI('/api/v1/health/day').then(({ name }) => setDay(name)).catch(() => setDay('Could not load')); };
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, []);
  return <><p>{day}</p><input aria-label="Note" /></>;
}
const wake = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

it('asleep for hours, the first reads are refused, the app renews, and the page goes on', async () => {
  home.signedIn = true;
  open(<Woken />);
  await pass();
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'two eggs' } });
  home.signedIn = false;
  await pass(6 * 3_600_000);
  await wake();
  await pass(30_000);
  expect([notice(), form()]).toEqual([null, null]);
  home.signedIn = true;
  await pass(25_000);
  expect([screen.getByText('Tuesday') !== null, screen.getByLabelText('Note').value, notice()]).toEqual([true, 'two eggs', null]);
});

it('put to sleep with the notice up, it asks again on waking and takes the notice away', async () => {
  open(<Woken />);
  await pass(100_000);
  expect(notice()).toBeInTheDocument();
  await pass(6 * 3_600_000);
  await wake();
  await pass(30_000);
  home.signedIn = true;
  await pass(30_000);
  expect(notice()).toBeNull();
  await wake();
  await pass();
  expect(screen.getByText('Tuesday')).toBeInTheDocument();
});
