// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AuthGate from '../modules/Auth/AuthGate.jsx';
import { SetupCheck } from '../modules/Auth/PublicAuthContext.jsx';
import { answer, currentModel, membershipServer, resetFixtures } from '../modules/Admin/Access/accessFixtures.js';
import { policyServer } from '../modules/Admin/Access/accessTestKit.jsx';
import AdminApp from './AdminApp.jsx';

// The real Admin with its own layout, gate and Access pages. Only the server is made up.
const allowed = { needsSetup: false, householdId: 'home', user: { sub: 'first', hid: 'home' }, browserAccess: { signedIn: true, apps: ['admin'] } };
const POLICY = '/api/v1/admin/access';
let asked; let go; let hold;
function Move() { go = useNavigate(); return <output data-testid="address">{useLocation().pathname}</output>; }

beforeEach(() => {
  Element.prototype.scrollIntoView ??= () => {};
  asked = []; hold = null;
  const membership = membershipServer(), policy = policyServer();
  vi.stubGlobal('fetch', vi.fn(async (url, { method = 'GET', body } = {}) => {
    const { pathname, search } = new URL(String(url), 'http://station.test');
    if (pathname === '/api/v1/auth/context') return Response.json(allowed);
    asked.push(`${method} ${pathname}`);
    if (method === 'POST' && pathname.startsWith(POLICY)) {
      if (pathname.endsWith('/activate')) await hold;
      return (pathname.includes('/membership/') ? membership : policy)(pathname, { data: JSON.parse(body) });
    }
    if (pathname === `${POLICY}/model`) return Response.json(currentModel());
    if (!pathname.startsWith(POLICY)) return Response.json({});
    const reply = answer(pathname.slice(1) + search);
    return Response.json(reply.body ?? {}, { status: reply.status });
  }));
});
afterEach(() => { cleanup(); resetFixtures(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const bar = () => screen.getByRole('navigation', { name: 'Access' });
const summaries = () => asked.filter(call => call === `GET ${POLICY}/model`).length;
const click = element => act(async () => { fireEvent.click(element); });
const press = async name => click(await screen.findByRole('button', { name }));
const heading = name => screen.findByRole('heading', { level: 1, name });
const lines = () => document.querySelectorAll('.access-history__day li').length;
async function open(url) {
  render(<MantineProvider><MemoryRouter initialEntries={[url]}><Move />
    <SetupCheck><Routes><Route path="/admin/*" element={<AuthGate app="admin"><AdminApp /></AuthGate>} /></Routes></SetupCheck>
  </MemoryRouter></MantineProvider>);
  await waitFor(() => expect(document.querySelector('.access h1')).toBeTruthy());
}

it.each([
  ['a role', ['Edit', 'Remove role helper']],
  ['a place', ['Edit', 'Make an administrator']],
])('shows %s in the history opened while the publish was still on its way', async (_, steps) => {
  await open('/admin/access/person/adult-three');
  for (const step of steps) await press(step);
  let release;
  hold = new Promise(resolve => { release = resolve; });
  await press('Publish');
  await click(within(bar()).getByRole('link', { name: 'History' }));
  await heading('History');
  await waitFor(() => expect(lines()).toBeGreaterThan(0));
  const before = lines();
  await act(async () => { release(); });
  await waitFor(() => expect(lines()).toBe(before + 1));
});

it('keeps the frame on a move inside Access, reads the summary once, and starts the page at its top', async () => {
  await open('/admin/access/people');
  const kept = bar(), main = screen.getByRole('main');
  await waitFor(() => expect(document.querySelector('.access-index a[href="/admin/access/person/adult-three"]')).toBeTruthy());
  expect(summaries()).toBe(1);
  for (const [name, title] of [['Roles', 'Roles'], ['Overview', 'Access'], ['History', 'History']]) {
    main.scrollTop = 400;
    await click(within(bar()).getByRole('link', { name }));
    await heading(title);
    expect(main.scrollTop).toBe(0);
  }
  main.scrollTop = 400;
  await act(async () => { go('/admin/access/person/adult-three'); });
  await screen.findByRole('region', { name: 'Gets access through' });
  expect(main.scrollTop).toBe(0);
  expect(bar()).toBe(kept);
  expect(screen.getByRole('main')).toBe(main);
  expect(summaries()).toBe(1);
});

it('stays where it was scrolled to when only the search or the hash of the address changes', async () => {
  await open('/admin/access/history');
  const main = screen.getByRole('main');
  main.scrollTop = 400;
  await act(async () => { go('/admin/access/history?rev=receipt-3'); });
  expect(main.scrollTop).toBe(400);
});

it('starts the main area afresh on the way into Access, out of it, and between other sections', async () => {
  await open('/admin/access');
  for (const url of ['/admin/household/members', '/admin/household/devices', '/admin/access/people']) {
    const before = screen.getByRole('main');
    await act(async () => { go(url); });
    await waitFor(() => expect(screen.getByRole('main')).not.toBe(before));
  }
});

it('reads the summary again on a move once it is a minute old', async () => {
  await open('/admin/access/people');
  await waitFor(() => expect(summaries()).toBe(1));
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + 61_000);
  await click(within(bar()).getByRole('link', { name: 'History' }));
  await heading('History');
  await waitFor(() => expect(summaries()).toBe(2));
});
