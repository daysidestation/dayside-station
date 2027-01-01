import { useEffect, useState } from 'react';
import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { peekApiResource, primeApiResource } from '../../lib/hooks/useApiResource.js';
import AuthGate, { WithoutScopedSignIn } from './AuthGate.jsx';
import { HeldPage } from './heldRoute.jsx';
import { SetupCheck } from './PublicAuthContext.jsx';

const signedIn = (...apps) => ({ needsSetup: false, browserAccess: { signedIn: true, apps } });
const signedOut = { needsSetup: false, browserAccess: { signedIn: false, apps: [] } };
const scoped = { needsSetup: false, sessionMode: 'scoped', householdId: 'home' };
const me = { householdId: 'home', accountId: 'adult', personId: 'sam', sessionId: 'one', apps: ['admin'] };

let checks; let sessions; let mounts; let go;

function Page({ name }) {
  const { pathname } = useLocation();
  useEffect(() => { mounts.push(name); }, [name]);
  return <main key={pathname}><p>{name} at {pathname}</p></main>;
}
/** An app that shows a loading line before its heading. */
function Late() {
  const [here, setHere] = useState(false);
  useEffect(() => { Late.ready?.(setHere); }, []);
  return here ? <h1>Budget</h1> : <div>Loading</div>;
}
function Move() { go = useNavigate(); return null; }

beforeEach(() => {
  checks = []; sessions = []; mounts = [];
  vi.stubGlobal('fetch', vi.fn((url, { signal } = {}) => new Promise((resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    (String(url).includes('/auth/me') ? sessions : checks).push((body, status = 200) => resolve(Response.json(body, { status })));
  })));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const open = url => render(<MantineProvider><MemoryRouter initialEntries={[url]}><Move />
  <SetupCheck fallback={<p>Starting</p>}><Routes>
    <Route path="/admin/*" element={<AuthGate app="admin"><Page name="Admin" /></AuthGate>} />
    <Route path="/budget" element={<AuthGate app="finance"><Page name="Finance" /></AuthGate>} />
    <Route path="/auto/*" element={<AuthGate app="auto"><Page name="Auto" /></AuthGate>} />
    <Route path="/late" element={<AuthGate app="finance"><Late /></AuthGate>} />
    <Route path="/invite/:token" element={<p>Invite</p>} />
    <Route path="/setup" element={<p>Setup</p>} />
  </Routes></SetupCheck></MemoryRouter></MantineProvider>);
const answer = (body, status) => act(async () => { checks.at(-1)(body, status); });
const move = url => act(async () => { go(url); });
const shows = text => expect(screen.queryByText(text), text).not.toBeNull();
const hides = text => expect(screen.queryByText(text), text).toBeNull();
const waits = () => { hides(/ at \//); expect(document.querySelector('[aria-busy="true"], [role="status"]')).not.toBeNull(); };
const admitted = async () => { open('/admin/one'); await answer(signedIn('admin')); shows('Admin at /admin/one'); };

it('waits for the first answer', async () => {
  open('/admin/one');
  shows('Starting');
  expect(mounts).toEqual([]);
  await answer(signedIn('admin'));
  expect(mounts).toEqual(['Admin']);
});

it('keeps the admitted app mounted while its next address is checked', async () => {
  await admitted();
  await move('/admin/two');
  expect(checks).toHaveLength(2);
  await answer(signedIn('admin'));
  shows('Admin at /admin/two');
  expect(mounts).toEqual(['Admin']);
});

it.each([['/budget', 'Finance'], ['/auto/cars', 'Auto']])('waits before opening another app at %s', async (url, name) => {
  await admitted();
  await move(url);
  waits();
  expect(mounts).toEqual(['Admin']);
  await answer(signedIn('admin', 'finance'));
  shows(`${name} at ${url}`);
});

it('refuses another app without mounting it', async () => {
  await admitted();
  await move('/budget');
  await answer(signedIn('admin'));
  shows('Access denied');
  expect(mounts).toEqual(['Admin']);
});

it('does not take the answer for an earlier address as the current one', async () => {
  await admitted();
  await move('/admin/two');
  await move('/admin/one');
  expect(checks).toHaveLength(3);
  await answer(signedOut);
  hides('Admin at /admin/one');
  expect(screen.getByLabelText('Username')).toBeTruthy();
});

it.each([['signed out', signedOut], ['no longer allowed', signedIn('finance')]])('acts at once on %s and forgets the admission', async (_name, next) => {
  await admitted();
  await move('/admin/two');
  await answer(next);
  hides(/ at \//);
  await move('/admin/three');
  hides(/ at \//);
  await answer(signedIn('admin'));
  shows('Admin at /admin/three');
  expect(mounts).toEqual(['Admin', 'Admin']);
});

it('shows a failed recheck with Retry, and waits after it', async () => {
  await admitted();
  await move('/admin/two');
  await answer({}, 500);
  hides(/ at \//);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  waits();
  await answer(signedIn('admin'));
  shows('Admin at /admin/two');
});

describe('the keyboard after Retry', () => {
  const retry = () => screen.getByRole('button', { name: 'Retry' });
  const press = () => { retry().focus(); fireEvent.click(retry()); expect(document.activeElement).toBe(document.body); };

  it('stands on the main content once the check succeeds', async () => {
    await admitted();
    await move('/admin/two');
    await answer({}, 500);
    press();
    await answer(signedIn('admin'));
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });

  it('comes back to Retry when the check fails again, each time', async () => {
    await admitted();
    await move('/admin/two');
    await answer({}, 500);
    for (let time = 0; time < 2; time += 1) {
      press();
      await answer({}, 500);
      expect(document.activeElement).toBe(retry());
    }
  });

  it('does the same for the second check of scoped mode', async () => {
    open('/admin/one');
    await answer(scoped);
    await act(async () => { sessions.at(-1)({}, 500); });
    press();
    await act(async () => { sessions.at(-1)({}, 500); });
    expect(document.activeElement).toBe(retry());
    press();
    await act(async () => { sessions.at(-1)(me); });
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });

  it('waits for the second check when it was the first that failed', async () => {
    open('/admin/one');
    await answer({}, 500);
    press();
    await answer(scoped);
    expect(document.activeElement).toBe(document.body);
    await act(async () => { sessions.at(-1)(me); });
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });

  it('is not moved by a later gate when the retried check was left behind', async () => {
    open('/admin/one');
    await answer({}, 500);
    press();
    await move('/invite/fixture');
    shows('Invite');
    await move('/budget');
    await answer(signedIn('finance'));
    shows('Finance at /budget');
    expect(document.activeElement).toBe(document.body);
  });

  it('is not moved on the next address of the same app', async () => {
    open('/admin/one');
    await answer({}, 500);
    press();
    await move('/admin/two');
    await answer(signedIn('admin'));
    shows('Admin at /admin/two');
    expect(document.activeElement).toBe(document.body);
  });

  it('stays on the main content when the app redirects inside itself', async () => {
    vi.useFakeTimers();
    open('/admin/one');
    await answer({}, 500);
    press();
    await answer(signedIn('admin'));
    const first = screen.getByRole('main');
    await act(async () => { go('/admin/two', { replace: true }); });
    await answer(signedIn('admin'));
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole('main')).not.toBe(first);
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });

  it('stands on the heading of a refusal', async () => {
    await admitted();
    await move('/admin/two');
    await answer({}, 500);
    press();
    await answer(signedIn('finance'));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Access denied' }));
  });

  describe('with a page that is still loading', () => {
    let arrive;
    const later = async (first = 200) => {
      vi.useFakeTimers();
      open('/late');
      await answer({}, 500);
      press();
      await answer(signedIn('finance'));
      shows('Loading');
      await act(async () => { vi.advanceTimersByTime(first); });
      expect(document.activeElement).toBe(document.body);
    };
    const arrives = async ms => { await act(async () => { arrive(true); }); await act(async () => { vi.advanceTimersByTime(ms); }); };
    beforeEach(() => { Late.ready = set => { arrive = set; }; });

    it('stands on its heading when that comes', async () => {
      await later();
      await arrives(200);
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Budget' }));
    });

    it('is left alone after a few seconds', async () => {
      await later(6000);
      await arrives(1000);
      expect(document.activeElement).toBe(document.body);
    });

    it.each([['a key', () => fireEvent.keyDown(document.body, { key: 'Tab' })], ['the pointer', () => fireEvent.pointerDown(document.body)]])('is left alone once somebody used %s', async (_what, use) => {
      await later();
      use();
      await arrives(200);
      expect(document.activeElement).toBe(document.body);
    });

    it('is left alone once somebody went to another address', async () => {
      await later();
      await move('/invite/fixture');
      await move('/budget');
      await answer(signedIn('finance'));
      await act(async () => { vi.advanceTimersByTime(1000); });
      expect(document.activeElement).toBe(document.body);
    });
  });

  it('is left where it is when nobody pressed Retry, or when it was moved meanwhile', async () => {
    await admitted();
    expect(document.activeElement).toBe(document.body);
    await move('/admin/two');
    await answer({}, 500);
    expect(document.activeElement).toBe(document.body);
    press();
    const other = document.body.appendChild(document.createElement('button'));
    other.focus();
    await answer(signedIn('admin'));
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});

it('stops keeping the app when the recheck hangs', async () => {
  vi.useFakeTimers();
  await admitted();
  await move('/admin/two');
  await act(async () => { vi.advanceTimersByTime(5000); });
  hides(/ at \//);
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
});

it('does not keep the app for a reread that no navigation asked for', async () => {
  await admitted();
  await act(async () => { window.dispatchEvent(new Event('dayside:feature-off')); });
  waits();
  await move('/admin/two');
  waits();
  await answer(signedIn('admin'));
  shows('Admin at /admin/two');
});

it.each([['/auto/one', '/auto/two', 'Auto']])('waits on every address of an app that does not hold its last page: %s', async (first, second, name) => {
  open(first);
  await answer(signedIn('admin'));
  shows(`${name} at ${first}`);
  await move(second);
  waits();
  await answer(signedIn('admin'));
  shows(`${name} at ${second}`);
});

it('mounts Admin afresh when the answer is for another person or household', async () => {
  const as = (householdId, sub) => ({ ...signedIn('admin'), householdId, user: { sub, hid: householdId } });
  open('/admin/1');
  await answer(as('home', 'sam'));
  await move('/admin/2');
  await answer(as('home', 'sam'));
  expect(mounts).toHaveLength(1);
  await move('/admin/3');
  await answer(as('home', 'kim'));
  expect(mounts).toHaveLength(2);
  await move('/admin/4');
  await answer(as('away', 'kim'));
  expect(mounts).toHaveLength(3);
});

describe('Instruct, which moves between two addresses', () => {
  const as = (sub, ...apps) => ({ ...signedIn(...apps), householdId: 'home', user: { sub, hid: 'home' } });
  const Tools = () => <HeldPage><Page name="Tools" /></HeldPage>;
  const gate = <AuthGate app="instruct" scopedOnly><HeldPage><Page name="Instruct" /></HeldPage></AuthGate>;
  const start = () => render(<MantineProvider><MemoryRouter initialEntries={['/instruct']}><Move />
    <SetupCheck><WithoutScopedSignIn.Provider value={{ instruct: Tools }}><Routes>
      <Route path="/instruct" element={gate} /><Route path="/school/teacher/*" element={gate} />
    </Routes></WithoutScopedSignIn.Provider></SetupCheck>
  </MemoryRouter></MantineProvider>);

  it.each([['Instruct', as('sam', 'instruct')], ['Tools', as('sam')]])('keeps %s, out of use, until the next address is checked', async (name, access) => {
    start();
    await answer(access);
    await move('/school/teacher/queue');
    expect(screen.getByText(name + ' at /instruct').closest('[inert]')).not.toBeNull();
    await answer(access);
    expect(screen.getByText(name + ' at /school/teacher/queue').closest('[inert]')).toBeNull();
    expect(mounts).toEqual([name]);
  });

  it('starts afresh for another person, and removes the page of one no longer admitted', async () => {
    start();
    await answer(as('sam', 'instruct'));
    await move('/school/teacher/queue');
    await answer(as('kim', 'instruct'));
    expect(mounts).toEqual(['Instruct', 'Instruct']);
    await move('/instruct');
    await answer(as('kim'));
    hides('Instruct at /instruct');
    shows('Tools at /instruct');
  });

  it('removes the page when the check fails', async () => {
    start();
    await answer(as('sam', 'instruct'));
    await move('/school/teacher/queue');
    await answer({}, 500);
    hides(/ at \//);
  });
});

it('reads again after an invite page', async () => {
  await admitted();
  await move('/invite/fixture');
  shows('Invite');
  await move('/admin/two');
  waits();
  expect(mounts).toEqual(['Admin']);
});

it('sends an open app to setup only once the answer for its address says so', async () => {
  await admitted();
  await move('/admin/two');
  hides('Setup');
  await answer({ needsSetup: true });
  hides(/ at \//);
  await answer({ needsSetup: true });
  shows('Setup');
});

it('still waits in scoped mode and reads the session again', async () => {
  open('/admin/one');
  await answer(scoped);
  await act(async () => { sessions.at(-1)(me); });
  shows('Admin at /admin/one');
  await move('/admin/two');
  waits();
  await answer(scoped);
  waits();
  expect(sessions).toHaveLength(2);
  await act(async () => { sessions.at(-1)({}, 401); });
  hides(/ at \//);
  expect(screen.getByLabelText('Username')).toBeTruthy();
});

it('forgets the admission when the household moves to scoped mode', async () => {
  await admitted();
  await move('/admin/two');
  await answer(scoped);
  waits();
  await move('/admin/three');
  waits();
  expect(mounts).toEqual(['Admin']);
});

it('still waits when the server sends no live access', async () => {
  open('/admin/one');
  await answer({ needsSetup: false });
  await move('/admin/two');
  waits();
});

it('keeps a typed sign-in through the recheck', async () => {
  open('/admin/one');
  await answer(signedOut);
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'sam' } });
  await move('/admin/two');
  expect(screen.getByLabelText('Username').value).toBe('sam');
  await answer({ ...signedOut });
  expect(screen.getByLabelText('Username').value).toBe('sam');
});

it('reuses a confirmed scoped session but retires snapshots on replacement and refusal', async () => {
  open('/admin/one');
  await answer(scoped);
  await act(async () => { sessions.at(-1)(me); });
  const path = '/session-profile';
  primeApiResource(path, 'first');
  const recheck = async (body, status) => {
    await act(async () => { window.dispatchEvent(new Event('pageshow')); });
    await act(async () => { sessions.at(-1)(body, status); });
  };
  await recheck(me);
  expect(peekApiResource(path)).toBe('first');
  await recheck({ ...me, sessionId: 'two' });
  expect(peekApiResource(path)).toBeUndefined();
  primeApiResource(path, 'second');
  await recheck({}, 403);
  expect(peekApiResource(path)).toBeUndefined();
  shows('Access denied');
});

const info = vi.hoisted(() => vi.fn());
vi.mock('../../lib/ui/createAppLogger.js', () => ({ createAppLogger: () => ({ info }) }));
it('settles setup, held and forced checks, then the scoped read', async () => {
  info.mockClear();
  await admitted();
  await move('/admin/two');
  await answer(signedIn('admin'));
  await act(async () => window.dispatchEvent(new Event('dayside:feature-off')));
  await answer({}, 503);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await answer(scoped);
  await act(async () => sessions.at(-1)(me));
  expect(info.mock.calls.filter(([e]) => e === 'ui.loading.complete')
    .map(([, d]) => [d.componentId, d.waitType, d.outcome])).toEqual([
    ['SetupCheck', 'api', 'loaded'],
    ['BrowserAuthGate', 'refresh', 'loaded'],
    ['BrowserAuthGate', 'api', 'failed'],
    ['BrowserAuthGate', 'api', 'loaded'],
    ['ScopedGate', 'api', 'loaded'],
  ]);
});

it('cancels a replaced held address and settles the next one', async () => {
  await admitted();
  info.mockClear();
  await move('/admin/two');
  await move('/admin/three');
  await answer(signedIn('admin'));
  expect(info.mock.calls.filter(([e]) => e === 'ui.loading.complete')
    .map(([, d]) => [d.waitType, d.outcome, d.visibleMs])).toEqual([
    ['refresh', 'cancelled', 0], ['refresh', 'loaded', 0],
  ]);
});
