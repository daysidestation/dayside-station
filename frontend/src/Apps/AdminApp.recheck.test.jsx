// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AuthGate from '../modules/Auth/AuthGate.jsx';
import { SetupCheck } from '../modules/Auth/PublicAuthContext.jsx';
import AdminApp from './AdminApp.jsx';
import { answer as accessAnswer, currentModel } from '../modules/Admin/Access/accessFixtures.js';

// The real Admin, its own nested gate and its real pages. Only the server is made up, and it
// answers the sign-in check when the test says so.
const allowed = (sub = 'first') => ({ needsSetup: false, householdId: 'home', user: { sub, hid: 'home' }, browserAccess: { signedIn: true, apps: ['admin'] } });
const signedOut = { needsSetup: false, householdId: 'home', browserAccess: { signedIn: false, apps: [] } };
const refused = { ...allowed(), browserAccess: { signedIn: true, apps: [] } };
// One film with one part to judge, for the review page's own keys.
const film = {
  title: 'Fixture film', certification: { level: 'machine' }, audit: { ok: true, fresh: true, failures: [] },
  rows: [{ id: 'cue:w1', peekId: 'w1', kind: 'words', group: 'profanity', label: 'word', modality: 'said', in: 70, out: 70.5, effect: 'mute', card: null, handFixed: false, unsure: [], reviewed: null }],
  reviewed: 0, total: 1, job: null, signOff: { ready: false, missing: [], parent: null },
};
vi.mock('../../../__app_modules/media/media-library/browser/playback.mjs', () => ({ default: () => <div data-testid="player" /> }));
let checks; let asked; let members; let review; let go; let address;

function Move() { go = useNavigate(); const { pathname, search, hash } = useLocation(); address = pathname + search + hash; return null; }
beforeEach(() => {
  checks = []; asked = []; review = null;
  members = { household: { name: 'Home' }, members: [{ username: 'one', display_name: 'First Name', type: 'family_member' }] };
  vi.stubGlobal('fetch', vi.fn((url, { method = 'GET' } = {}) => {
    const { pathname: path, search } = new URL(String(url), 'http://station.test');
    if (path === '/api/v1/auth/context') return new Promise(resolve => { checks.push(body => resolve(Response.json(body))); });
    asked.push(`${method} ${path}`);
    if (path === '/api/v1/admin/household') return members ? Promise.resolve(Response.json(members)) : new Promise(() => {});
    if (path === '/api/v1/admin/household/members/one') return Promise.resolve(Response.json({ member: members.members[0] }));
    if (path.startsWith('/api/v1/admin/access')) {
      if (path.endsWith('/model')) return Promise.resolve(Response.json(currentModel()));
      const result = accessAnswer(path.slice(1) + search);
      return Promise.resolve(Response.json(result.body ?? {}, { status: result.status }));
    }
    if (path.endsWith('/review')) return review ? Promise.resolve(review).then(body => Response.json(body)) : new Promise(() => {});
    return Promise.resolve(Response.json({}));
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const answer = body => act(async () => { checks.at(-1)(body); });
const move = url => act(async () => { go(url); });
const frame = () => screen.queryByRole('navigation', { name: 'Primary' });
const page = () => document.querySelector('.admin-content');
const pageReads = () => asked.filter(call => /fleet|content-filter/.test(call));
async function openMembers() {
  render(<MantineProvider><MemoryRouter initialEntries={['/admin/household/members']}><Move />
    <SetupCheck><Routes><Route path="/admin/*" element={<AuthGate app="admin"><AdminApp /></AuthGate>} /></Routes></SetupCheck>
  </MemoryRouter></MantineProvider>);
  await answer(allowed());
  expect(await screen.findByText('First Name')).toBeTruthy();
}

it('keeps the frame, and the old page inert, until the next address is confirmed', async () => {
  await openMembers();
  const before = frame(); const old = page();
  await move('/admin/household/devices');
  expect(frame()).toBe(before);
  expect(page()).toBe(old);
  expect(old.hasAttribute('inert')).toBe(true);
  expect(document.querySelector('#admin-portals').hasAttribute('inert')).toBe(true);
  expect(screen.getByText('First Name')).toBeTruthy();
  expect(pageReads()).toEqual([]);

  await answer(allowed());
  expect(frame()).toBe(before);
  expect(page()).not.toBe(old);
  expect(page().hasAttribute('inert')).toBe(false);
  expect(screen.queryByText('First Name')).toBeNull();
  await waitFor(() => expect(pageReads()).toContain('GET /api/v1/fleet/devices'));
});

it.each([
  ['the devices page, signed out', '/admin/household/devices', signedOut],
  ['the devices page, app withdrawn', '/admin/household/devices', refused],
  ['a film review, signed out', '/admin/content/filter/123', signedOut],
  ['a film review, app withdrawn', '/admin/content/filter/123', refused],
])('a delayed denial opens nothing and sends nothing: %s', async (_name, url, denial) => {
  await openMembers();
  asked = [];
  await move(url);
  await answer(denial);
  expect(frame()).toBeNull();
  expect(screen.queryByText('First Name')).toBeNull();
  expect(asked.filter(call => !/\/logs?\b/.test(call))).toEqual([]);
});

it('a film review does read once it is confirmed', async () => {
  await openMembers();
  await move('/admin/content/filter/123');
  expect(pageReads()).toEqual([]);
  await answer(allowed());
  await waitFor(() => expect(pageReads()).toContain('GET /api/v1/content-filter/123/review'));
});

const writes = () => asked.filter(call => !/^GET|\/logs?\b/.test(call));

it.each(['/admin/content/filter/123', '/admin/Content/FILTER/123', '/admin/content/f%69lter/123'])('a film review still loading when it is left never opens its player: %s', async url => {
  await openMembers();
  let arrive;
  review = new Promise(resolve => { arrive = resolve; });
  await move(url);
  await answer(allowed());
  await waitFor(() => expect(pageReads()).toContain('GET /api/v1/content-filter/123/review'));
  await move('/admin/household/devices');
  await act(async () => { arrive(film); });
  await answer(signedOut);
  expect(writes()).toEqual([]);
  expect(screen.queryByTestId('player')).toBeNull();
  expect(frame()).toBeNull();
});

it('an open film review closes while the next address is checked, and its keys work when it is back', async () => {
  await openMembers();
  review = film;
  await move('/admin/content/filter/123');
  await answer(allowed());
  expect(await screen.findByLabelText('Part under review')).toBeTruthy();
  await waitFor(() => expect(writes()).toEqual(['POST /api/v1/content-filter/123/clips/want']));
  const before = frame();
  asked = [];
  const press = () => act(async () => { fireEvent.keyDown(document.body, { key: 'l', code: 'KeyL' }); });
  await move('/admin/household/devices');
  expect(screen.queryByLabelText('Part under review')).toBeNull();
  expect(frame()).toBe(before);
  await press();
  expect(writes()).toEqual([]);

  await move('/admin/content/filter/123');
  await answer(allowed());
  expect(await screen.findByLabelText('Part under review')).toBeTruthy();
  asked = [];
  await press();
  await waitFor(() => expect(writes()).not.toEqual([]));
});

it('keys pressed during the hold reach neither the held page nor a window listener, and work again after it', async () => {
  await openMembers();
  await move('/admin/household/members/one');
  await answer(allowed());
  fireEvent.change(await screen.findByLabelText('Display Name'), { target: { value: 'Draft' } });
  // As the shared player listens: on the window, in the capture phase, after Admin mounted.
  const player = vi.fn();
  window.addEventListener('keydown', player, true);
  // False when a page took the key for itself.
  const save = () => { let left; act(() => { left = fireEvent.keyDown(document.body, { key: 's', code: 'KeyS', ctrlKey: true }); }); return left; };
  try {
    await move('/admin/household/devices');
    expect(screen.getByLabelText('Display Name').value).toBe('Draft');
    expect(save()).toBe(true);
    expect(player).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);

    await move('/admin/household/members/one');
    await answer(allowed());
    expect(save()).toBe(false);
    expect(player).toHaveBeenCalled();
    await waitFor(() => expect(writes()).toEqual(['PUT /api/v1/admin/household/members/one']));
  } finally { window.removeEventListener('keydown', player, true); }
});

it('moves four seconds apart do not extend the hold', async () => {
  await openMembers();
  vi.useFakeTimers();
  await move('/admin/household/devices');
  await act(async () => { vi.advanceTimersByTime(4000); });
  expect(frame()).not.toBeNull();
  await move('/admin/household/nfc');
  await act(async () => { vi.advanceTimersByTime(900); });
  expect(frame()).not.toBeNull();
  await act(async () => { vi.advanceTimersByTime(200); });
  expect(frame()).toBeNull();
  await move('/admin/household/devices');
  expect(frame()).toBeNull();
  expect(pageReads()).toEqual([]);
});

it('starts afresh for another cookie user, with no names carried over', async () => {
  await openMembers();
  const before = frame();
  members = null;
  await move('/admin/household/devices');
  await move('/admin/household/members');
  await answer(allowed('second'));
  expect(frame()).not.toBeNull();
  expect(frame()).not.toBe(before);
  expect(screen.queryByText('First Name')).toBeNull();
});

it('goes back to an earlier page only once that address is confirmed again', async () => {
  await openMembers();
  await move('/admin/household/devices');
  await answer(allowed());
  await move(-1);
  expect(screen.queryByText('First Name')).toBeNull();
  await answer(allowed());
  expect(await screen.findByText('First Name')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('link', { name: 'Devices' })[0]);
  expect(checks).toHaveLength(4);
});

it.each(['?tab=2', '#people'])('a change of only %s starts no check and no hold', async suffix => {
  await openMembers();
  const old = page();
  await move('/admin/household/members' + suffix);
  expect(address).toBe('/admin/household/members' + suffix);
  expect(checks).toHaveLength(1);
  expect(page()).toBe(old);
  expect(old.hasAttribute('inert')).toBe(false);
  expect(screen.getByText('First Name')).toBeTruthy();
});

it.each([
  ['/admin', '/admin/content/lists/menus'],
  ['/admin/household/access', '/admin/access'],
  ['/admin/no-such-page', '/admin/content/lists/menus'],
])('a redirect at %s lands on %s after the hold, once', async (from, to) => {
  await openMembers();
  await move(from);
  expect(address).toBe(from);
  await answer(allowed());
  expect(address).toBe(to);
  expect(checks).toHaveLength(3);
  await answer(allowed());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  expect(address).toBe(to);
  expect(checks).toHaveLength(3);
  expect(page().hasAttribute('inert')).toBe(false);
});

it.each(['/admin/access/new-role', '/admin/access/roles/new'])('holds %s for one check and opens its role draft in place', async path => {
  await openMembers();
  const old = page();
  const url = path + '?give=school';
  const reads = () => asked.filter(call => call.includes('/api/v1/admin/access'));
  await move(url);
  expect(address).toBe(url);
  expect(checks).toHaveLength(2);
  expect(page()).toBe(old);
  expect(old.hasAttribute('inert')).toBe(true);
  expect(screen.getByText('First Name')).toBeTruthy();
  expect(reads()).toEqual([]);
  await answer(allowed());
  expect(await screen.findByRole('textbox', { name: 'Name' })).toBeTruthy();
  expect(within(screen.getByRole('group', { name: 'What it includes' })).getByText('school.*')).toBeTruthy();
  expect(reads().filter(call => call === 'GET /api/v1/admin/access/model')).toHaveLength(1);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  expect(address).toBe(url);
  expect(checks).toHaveLength(2);
  expect(page().hasAttribute('inert')).toBe(false);
  expect(screen.queryByText('First Name')).toBeNull();
});

it('a page with unsaved changes still asks, and staying leaves no hold behind', async () => {
  await openMembers();
  await move('/admin/household/members/one');
  await answer(allowed());
  const field = await screen.findByLabelText('Display Name');
  fireEvent.change(field, { target: { value: 'Draft' } });
  const devices = () => fireEvent.click(within(frame()).getAllByRole('link', { name: 'Devices' })[0]);

  devices();
  const ask = await screen.findByRole('dialog', { name: 'Discard unsaved changes?' });
  expect(checks).toHaveLength(2);
  fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
  expect(address).toBe('/admin/household/members/one');
  expect(checks).toHaveLength(2);
  expect(page().hasAttribute('inert')).toBe(false);
  expect(field.value).toBe('Draft');

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  devices();
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(checks).toHaveLength(3));
  expect(page().hasAttribute('inert')).toBe(true);
  await answer(allowed());
  expect(address).toBe('/admin/household/devices');
  expect(page().hasAttribute('inert')).toBe(false);
});
