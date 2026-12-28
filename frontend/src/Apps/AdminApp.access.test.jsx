// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AuthGate from '../modules/Auth/AuthGate.jsx';
import { SetupCheck } from '../modules/Auth/PublicAuthContext.jsx';
import { answer, currentModel, membershipServer, resetFixtures, seedGroups } from '../modules/Admin/Access/accessFixtures.js';
import { policyServer } from '../modules/Admin/Access/accessTestKit.jsx';
import AdminApp from './AdminApp.jsx';

// The real Admin with its own layout, gate and Access pages. Only the server is made up.
const allowed = { needsSetup: false, householdId: 'home', user: { sub: 'first', hid: 'home' }, browserAccess: { signedIn: true, apps: ['admin'] } };
const POLICY = '/api/v1/admin/access';
const ACCESS = '/admin/access';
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
  for (const [name, title] of [['Actions', 'Actions'], ['Overview', 'Access'], ['History', 'History']]) {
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

it('uses the shared draft confirmation once on a sidebar move', async () => {
  const prompt = vi.fn(() => false);
  vi.stubGlobal('confirm', prompt);
  await open('/admin/access/role/helper');
  await press('Edit');
  const field = await screen.findByRole('textbox', { name: 'Name' });
  fireEvent.change(field, { target: { value: 'Unsaved role' } });
  const menus = screen.getByRole('link', { name: 'Menus' });
  await click(menus);
  const dialog = await screen.findByRole('dialog');
  await click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(field.value).toBe('Unsaved role');
  await click(menus);
  await click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard' }));
  expect(prompt).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByTestId('address').textContent).toBe('/admin/content/lists/menus'), { timeout: 1500 });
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

/** A handover to adult-two, sent and not yet answered. Gives the way to let it through. */
async function handingOver() {
  await open(`${ACCESS}/person/adult-two`);
  for (const step of ['Edit', 'Hand over ownership', 'Hand over']) await press(step);
  let release;
  hold = new Promise(resolve => { release = resolve; });
  await press('Hand over');
  return async () => { await act(async () => { release(); }); await screen.findByText(/The ownership was handed over\./); };
}
const area = () => document.querySelector('.access-shell');
const move = url => act(async () => { go(url); });
/** No place read before, nothing to change, and the way to sign in. */
function nothingOld() {
  expect(area().textContent).toContain('Sign in again to see the places.');
  expect(within(area()).getByRole('link', { name: 'Sign in again' })).toBeTruthy();
  expect(area().textContent).not.toMatch(/\b(Owner|Administrator|Member)\b/);
  expect(within(area()).queryAllByRole('link', { name: /^(Edit|New role|New group)\b/ })).toEqual([]);
  expect(within(area()).queryAllByRole('button')).toEqual([]);
  expect(within(area()).queryByRole('searchbox')).toBeNull();
}

it('shows no old owner on the list of people opened before a handover was answered', async () => {
  const release = await handingOver();
  await click(within(bar()).getByRole('link', { name: 'People' }));
  await waitFor(() => expect(document.querySelector('.access-index a[href="/admin/access/person/adult-one"]')?.closest('tr').textContent).toContain('Owner'));
  await release();
  nothingOld();
});

// One address for each route the Admin app has under Access. A route without one here fails the first of these.
const EXAMPLES = {
  '': '', people: '/people', screens: '/screens', services: '/services', actions: '/actions', roles: '/roles', 'roles/new': '/roles/new', groups: '/groups', 'groups/new': '/groups/new',
  permissions: '/permissions', apis: '/apis', views: '/views', warnings: '/warnings', history: '/history', system: '/system',
  'operation/:id': '/operation/browser.admin.access', 'permission/:id': '/permission/finance.reports.read', 'role/:id': '/role/helper', 'group/:id': '/group/policy.weekend-helpers',
  'person/:id': '/person/adult-one', 'screen/:id': '/screen/screen-a', 'service/:id': '/service/relay-one',
  operation: '/operation', permission: '/permission', role: '/role', person: '/person', screen: '/screen', service: '/service', group: '/group',
  'new-role': '/new-role', '*': '/no-such-page',
};
it('shows Actions in the Admin breadcrumbs, page title and active tab on every map address', async () => {
  await open(ACCESS + '/actions');
  const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
  for (const path of ['actions', 'roles', 'role', 'roles/new', 'new-role', 'role/helper', 'permissions',
    'permission', 'permission/finance.reports.read', 'apis', 'operation', 'operation/browser.admin.access', 'views']) {
    await act(async () => { go(ACCESS + '/' + path); });
    const section = path.split('/')[0];
    const label = {
      'roles/new': 'New role', 'role/helper': 'Helper',
      'permission/finance.reports.read': 'Finance.reports.read', 'operation/browser.admin.access': 'Browser.admin.access',
    }[path];
    await waitFor(() => {
      expect(crumbs.textContent).toBe(['Admin', 'Access', 'Actions', label].filter(Boolean).join('/'));
      expect(crumbs.querySelector('[aria-current="page"]').textContent).toBe(label ?? 'Actions');
      if (label) expect(within(crumbs).getByRole('link', { name: 'Actions' }).getAttribute('href')).toBe(ACCESS + '/' + section);
    }, { timeout: 1500 });
    expect(within(bar()).getByRole('link', { name: 'Actions' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('combobox', { name: 'Access page' }).value).toBe(ACCESS + '/actions');
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1, name: 'Actions' })).toBeTruthy();
  }
}, 25000);

it('has an example of every route under Access', () => {
  const routes = [...readFileSync(fileURLToPath(import.meta.url).replace(/access\.test\.jsx$/, 'jsx'), 'utf8').matchAll(/path="access(?:\/([^"]*))?"/g)].map(([, rest]) => rest ?? '');
  expect(routes.length).toBeGreaterThan(20);
  expect(Object.keys(EXAMPLES).sort()).toEqual(routes.sort());
});
it.each(Object.values(EXAMPLES))('shows no old place and offers no change after a handover: %s, open before it and opened after it', async url => {
  const release = await handingOver();
  await move(ACCESS + url);
  await waitFor(() => expect(document.querySelector('.access h1')).toBeTruthy());
  await release();
  nothingOld();
  await move(`${ACCESS}/warnings?again`);
  const reads = asked.filter(call => call.includes(POLICY)).length;
  await move(ACCESS + url);
  await waitFor(() => expect(screen.getByTestId('address').textContent).toContain(ACCESS));
  nothingOld();
  expect(asked.filter(call => call.includes(POLICY))).toHaveLength(reads);
});

it('takes away the results of a search that were open', async () => {
  const release = await handingOver();
  await move(`${ACCESS}/history`);
  fireEvent.change(await screen.findByRole('searchbox', { name: 'Search access' }), { target: { value: 'adult' } });
  await screen.findByRole('region', { name: /result/i });
  await release();
  nothingOld();
  expect(screen.queryByRole('region', { name: /result/i })).toBeNull();
});

it.each([
  ['a new role', '/roles/new', async () => { fireEvent.change(await screen.findByRole('textbox', { name: /^Name/ }), { target: { value: 'Gardener' } }); }, () => screen.getByRole('textbox', { name: /^Name/ }), field => field.value === 'Gardener'],
  ['a role', '/role/helper', async () => { await press('Edit'); fireEvent.change(await screen.findByRole('textbox', { name: /^Name/ }), { target: { value: 'Gardener' } }); }, () => screen.getByRole('textbox', { name: /^Name/ }), field => field.value === 'Gardener'],
  ['a new group', '/groups/new', async () => { fireEvent.change(await screen.findByRole('textbox', { name: /^Name/ }), { target: { value: 'Garden crew' } }); }, () => screen.getByRole('textbox', { name: /^Name/ }), field => field.value === 'Garden crew'],
  ['the people of a group', '/group/policy.weekend-helpers', async () => { await press('Edit'); await click(await screen.findByRole('checkbox', { name: /adult-two/ })); }, () => screen.getByRole('checkbox', { name: /adult-two/ }), field => field.checked],
  ['the areas of a screen', '/screen/screen-a', async () => { await press('Edit'); await click(await screen.findByRole('checkbox', { name: 'Fitness' })); }, () => screen.getByRole('checkbox', { name: 'Fitness' }), field => field.checked],
])('locks %s being edited, keeps what was typed, and opens it again after a new sign-in', async (_, url, type, field, holds) => {
  seedGroups();
  const release = await handingOver();
  await move(ACCESS + url);
  await type();
  await release();
  expect(area().textContent).toContain('Sign in again to see the places.');
  expect(area().textContent).not.toMatch(/\b(Owner|Administrator)\b/);
  expect(holds(field())).toBe(true);
  expect(field().disabled).toBe(true);
  expect(within(area()).queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Review' }).disabled).toBe(true);
  await press('Retry');
  await waitFor(() => expect(field().disabled).toBe(false));
  expect(holds(field())).toBe(true);
  expect(screen.queryByText(/The ownership was handed over\./)).toBeNull();
});
