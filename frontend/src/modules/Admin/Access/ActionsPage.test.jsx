import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { invalidateApiResources } from '../../../lib/hooks/useApiResource.js';
import { actionFixture } from './accessFixtures.js';
import AccessLayout, { useAccessShell } from './AccessLayout.jsx';
import ActionsPage from './ActionsPage.jsx';
import { ACTIONS_PATH, mapTo, readMapLocation } from './actionMapLinks.js';

const read = vi.hoisted(() => vi.fn());
const check = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: read, daysideApiResponse: check }));
const explorerCatalog = vi.hoisted(() => ({ openApi: { paths: { '/api/v1/tags/{id}': { post: {
  operationId: 'tags/one%2F', parameters: [{ name: 'id', in: 'path', required: true }],
  'x-dayside-iam': { variants: { wide: { action: 'nfc.tags.map', access: 'protected',
    selector: { in: 'body', name: 'op', value: 'wide' } } } },
} } } }, permissions: [] }));
vi.mock('../Explorer/useExplorerCatalog.js', () => ({ useExplorerCatalog: () => ({ catalog: explorerCatalog }) }));

let fixture;
beforeEach(() => {
  fixture = actionFixture();
  read.mockImplementation(fixture.read);
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  read.mockReset();
  check.mockReset();
  sessionStorage.clear();
});

function Address() {
  const location = useLocation();
  const navigate = useNavigate();
  return <><output data-testid="location">{location.search}</output><button onClick={() => navigate(-1)}>Back</button></>;
}
const address = () => readMapLocation({ search: screen.getByTestId('location').textContent });
const button = name => screen.getByRole('button', { name });
const pick = (name, value) => fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } });
const search = value => fireEvent.change(screen.getByRole('searchbox', { name: /find an action/i }), { target: { value } });
const row = name => screen.getByRole('button', { name: new RegExp('^' + name) });
function RefreshSummary() {
  const { reloadModel } = useAccessShell();
  return <button onClick={reloadModel}>Refresh summary</button>;
}

function mount(state) {
  render(<MemoryRouter initialEntries={[mapTo(state)]}><MantineProvider>
    <Address />
    <Routes>
      <Route element={<AccessLayout />}><Route path={ACTIONS_PATH} element={<><RefreshSummary /><ActionsPage /></>} /></Route>
    </Routes>
  </MantineProvider></MemoryRouter>);
}

async function open(state = {}) {
  mount(state);
  await screen.findByRole('combobox', { name: 'Looking at' }, { timeout: 1500 });
}

it('opens the shared group on a wide screen, with NFC first and a separate page count', async () => {
  await open();
  expect(row('Shared services').getAttribute('aria-expanded')).toBe('true');
  expect(row('Open pages').textContent).toContain('3');
  expect(screen.getByText('NFC tags')).toBeTruthy();
  expect(screen.getByText(/Owner all 3/)).toBeTruthy();
  expect(row('Map a tag').textContent).toContain('See what a tag does');
  expect(row('Remove a tag').textContent).toMatch(/denial/i);
  expect(screen.getByText(/Warn logs what the policy would refuse/)).toBeTruthy();
  fireEvent.keyDown(row('Map a tag'), { key: 'ArrowDown' });
  expect(document.activeElement).toBe(row('See what a tag does'));
});

function press(key, options) {
  return fireEvent.keyDown(document.activeElement, { key, ...options });
}

it('cycles through visible names by initial and skips missing letters without changing the group', async () => {
  await open();
  const shared = row('Shared services');
  const core = row('Station core');
  const calls = read.mock.calls.length;
  core.focus();
  press('S');
  expect(shared).toHaveFocus();
  press('s');
  expect(row('See what a tag does')).toHaveFocus();
  press('s');
  expect(core).toHaveFocus();
  press('n');
  expect(core).toHaveFocus();
  press('z');
  expect(core).toHaveFocus();
  expect(shared).toHaveAttribute('aria-expanded', 'true');
  expect(address()).toMatchObject({ group: '', operation: '', permission: '' });
  expect(read.mock.calls).toHaveLength(calls);
});

it('walks a folded phone group, its action and the exact method, closing only on the branch itself', async () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
  await open();
  const group = row('Shared services');
  group.focus();
  press('ArrowRight');
  expect(group).toHaveAttribute('aria-expanded', 'true');
  expect(group).toHaveFocus();
  const action = row('Map a tag');
  press('ArrowRight');
  expect(action).toHaveFocus();
  press('ArrowRight');
  expect(action).toHaveAttribute('aria-expanded', 'true');
  expect(action).toHaveFocus();
  const method = screen.getByRole('link', { name: /POST wide/ });
  press('ArrowRight');
  expect(method).toHaveFocus();
  press('ArrowRight');
  expect(method).toHaveFocus();
  expect(address()).toMatchObject({ group: 'services', permission: 'nfc.tags.map', operation: '' });
  press('ArrowLeft');
  expect(action).toHaveFocus();
  press('ArrowLeft');
  expect(action).toHaveAttribute('aria-expanded', 'false');
  press('ArrowLeft');
  expect(group).toHaveFocus();
  press('ArrowLeft');
  expect(group).toHaveAttribute('aria-expanded', 'false');
});

it('keeps the expanded group and the selected variant while stepping through the filtered desktop list', async () => {
  await open({ q: 'nfc.tags.read', operation: fixture.variant });
  const group = row('Shared services');
  const action = row('See what a tag does');
  const method = screen.getByRole('link', { name: /POST wide/ });
  const calls = read.mock.calls.length;
  group.focus();
  press('ArrowLeft');
  expect(group).toHaveFocus();
  press('ArrowRight');
  expect(action).toHaveFocus();
  press('ArrowRight');
  expect(screen.getByRole('link', { name: /GET.*tags.read/ })).toHaveFocus();
  press('p');
  expect(method).toHaveFocus();
  press('ArrowLeft');
  expect(action).toHaveFocus();
  press('ArrowLeft');
  expect(group).toHaveFocus();
  expect(method).toHaveAttribute('aria-current', 'page');
  expect(group).toHaveAttribute('aria-expanded', 'true');
  expect(address()).toMatchObject({ q: 'nfc.tags.read', operation: fixture.variant });
  expect(read.mock.calls).toHaveLength(calls);
});

it('leaves search, filters, composing text and modified keys to their own controls', async () => {
  await open();
  const field = screen.getByRole('searchbox', { name: /find an action/i });
  const picker = screen.getByRole('combobox', { name: 'Looking at' });
  for (const control of [field, picker]) {
    control.focus();
    expect(press('s')).toBe(true);
    expect(press('ArrowRight')).toBe(true);
    expect(control).toHaveFocus();
  }
  const group = row('Shared services');
  group.focus();
  for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'isComposing']) {
    expect(press('s', { [modifier]: true })).toBe(true);
    expect(press('ArrowRight', { [modifier]: true })).toBe(true);
    expect(group).toHaveFocus();
  }
  for (const key of ['Tab', 'Enter', ' ']) expect(press(key)).toBe(true);
  expect(group).toHaveFocus();
  press('/');
  expect(field).toHaveFocus();
  search('notes.mine');
  const core = row('Station core');
  core.focus();
  press('s');
  expect(core).toHaveFocus();
  press('ArrowRight');
  expect(row('Read private notes')).toHaveFocus();
});

it('starts folded on a phone and opens a single full-width group with the same figures', async () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
  await open();
  expect(row('Shared services').getAttribute('aria-expanded')).toBe('false');
  expect(row('Shared services').textContent).toContain('Owner all 3');
  expect(screen.queryByText('Map a tag on a phone')).toBeNull();
  fireEvent.click(row('Shared services'));
  expect(row('Map a tag')).toBeTruthy();
  fireEvent.click(row('Station core'));
  expect(screen.queryByText('Map a tag on a phone')).toBeNull();
  expect(row('Read private notes')).toBeTruthy();
});

it('explains a subject restriction, additional authority, and a separate personal rule for services', async () => {
  await open({ group: 'core' });
  expect(row('Read private notes').textContent).toContain('The person themselves, or who they asked to help');
  expect(row('Read private notes').textContent).toContain('An adult administrator or an adult with a role that includes this action');
  expect(row('Receive a note').textContent).toMatch(/a service/i);
  expect(row('Receive a note').textContent).not.toMatch(/themselves|own records/i);
  expect(row('See a secret').textContent).toMatch(/unknown|unavailable/i);
  expect(row('See a secret').textContent).not.toMatch(/no role/i);
});

it('shows a real variant without an Explorer link and keeps an invalid tilde ID opaque', async () => {
  const id = 'unregistered~guess';
  fixture.entries.push({ ...fixture.entries[0], id, operation: 'GET /api/v1/unregistered',
    action: null, alsoNeeds: [], access: 'invalid', invalid: true });
  fixture.model.invalid = 1;
  await open({ mode: 'apis', operation: id });
  const detail = within(screen.getByRole('article'));
  expect(detail.getByText(id)).toBeTruthy();
  expect(detail.queryByRole('link', { name: /Explorer/ })).toBeNull();
  expect(detail.queryByText('guess')).toBeNull();
  expect(screen.getByRole('link', { name: 'GET /unregistered ' + id })).toHaveAttribute('aria-current', 'page');
  fireEvent.click(screen.getByRole('link', { name: /POST small/ }));
  expect(within(screen.getByRole('article')).getByText('small')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Explorer/ })).toBeNull();
});

it.each([
  ['nfc.* (read; ordinary only)', 'including future matching actions'],
  ['* (without owner-only actions)', 'including future matching actions'],
  ['nfc.tags.map', 'that one permission'],
  ['nfc.tags.map (read)', 'that one permission'],
])('describes the inherited source %s without promising unrestricted scope', async (pattern, wording) => {
  const permission = fixture.tree.permissions[0];
  permission.roles[1].pattern = pattern;
  await open({ permission: permission.id });
  const source = label => screen.getByText(label, { selector: 'dd code' }).closest('dd').textContent;
  expect(source(pattern)).toContain('Inherited from reader ' + pattern + ' ' + wording);
  expect(source('*')).toContain('includes new actions in this branch');
});

it('steps from the last matching API to the preceding method without changing the filter', async () => {
  await open({ mode: 'apis', q: '/tags/:id' });
  const group = row('Shared services');
  group.focus();
  press('End');
  expect(screen.getByRole('link', { name: /POST small/ })).toHaveFocus();
  press('ArrowUp');
  expect(screen.getByRole('link', { name: /POST wide/ })).toHaveFocus();
  expect(address()).toMatchObject({ mode: 'apis', q: '/tags/:id', operation: '' });
  expect(group).toHaveAttribute('aria-expanded', 'true');
});

it.each([true, false])('enters Pages with Right and returns from a page to its group (wide %s)', async wide => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: wide, addEventListener() {}, removeEventListener() {} })));
  await open();
  const shortcut = row('Open pages');
  shortcut.focus();
  press('ArrowRight');
  expect(address().mode).toBe('pages');
  expect(shortcut.isConnected).toBe(false);
  expect(document.activeElement).toBe(document.body);
  const group = row('Shared services');
  group.focus();
  if (!wide) press('ArrowRight');
  expect(group).toHaveAttribute('aria-expanded', 'true');
  press('ArrowRight');
  expect(row('Tags')).toHaveFocus();
  press('ArrowLeft');
  expect(group).toHaveFocus();
});

it.each(['open', 'refused', 'uncovered'])('recovers the %s filter after an unreadable HTTP group without showing zero results', async show => {
  read.mockImplementation(path => {
    if (path.includes('channel=http') && path.includes('group=services')) throw new Error('Unavailable');
    return fixture.read(path);
  });
  for (const access of ['public', 'refused']) {
    fixture.entries.push({ ...fixture.entries[2], id: 'tags.' + access, operation: 'GET /api/v1/' + access, action: null, access });
    fixture.model.counts.apis += 1;
  }
  const state = { mode: 'apis', show, at: 'services' };
  mount(state);
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getByRole('alert').textContent).toContain('Unknown');
  expect(screen.queryByRole('navigation', { name: 'Groups' })).toBeNull();
  expect(screen.queryByText(/0 results|No matches/)).toBeNull();
  read.mockImplementation(fixture.read);
  fireEvent.click(retry);
  expect(await screen.findByRole('navigation', { name: 'Groups' })).toBeTruthy();
  expect(address()).toMatchObject(state);
  const path = { open: 'public', refused: 'refused', uncovered: 'self' }[show];
  expect(screen.getByRole('link', { name: 'GET /' + path + ' tags.' + path })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each(['cut', 'mixed'])('keeps a %s HTTP catalog unknown until the full filtered branch returns', async problem => {
  const state = { mode: 'apis', q: 'tags', at: 'services/nfc' };
  fixture.entries.push({ ...fixture.entries[2], id: 'notes.mine.get', operation: 'GET /api/v1/notes',
    group: 'core', serviceId: 'notes', area: 'notes', action: 'notes.mine' });
  fixture.model.counts.apis += 1;
  read.mockImplementation(path => {
    const data = fixture.read(path);
    if (path.includes('channel=http') && path.includes('group=services')) {
      if (problem === 'mixed') throw new Error('Unavailable');
      return { ...data, items: data.items.slice(0, 1) };
    }
    return data;
  });
  mount(state);
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getByRole('alert').textContent).toContain('Unknown');
  expect(screen.queryByRole('navigation', { name: 'Groups' })).toBeNull();
  expect(screen.queryByText(/0 results|No matches/)).toBeNull();
  expect(read.mock.calls.filter(([path]) => path.includes('channel=http') && path.includes('group=core'))).toHaveLength(1);
  read.mockImplementation(fixture.read);
  fireEvent.click(retry);
  expect(await screen.findByRole('link', { name: /POST wide/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: /POST small/ })).toBeTruthy();
  expect(address()).toMatchObject(state);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('hides a loaded branch and its callers after a failed HTTP refresh, then restores fresh rows on one Retry', async () => {
  const state = { mode: 'apis', q: '/tags/:id', at: 'services/nfc', operation: fixture.variant };
  const batch = path => path.includes('channel=http') && path.includes('group=services');
  const detail = '/operations/' + encodeURIComponent(fixture.variant);
  const requests = test => read.mock.calls.filter(([path]) => test(path)).length;
  let caller = 'before-refresh';
  let reject;
  const delayed = new Promise((_, fail) => { reject = fail; });
  let refreshing = false;
  read.mockImplementation(path => {
    if (refreshing && batch(path)) return delayed;
    const result = fixture.read(path);
    if (!path.endsWith(detail)) return result;
    return { ...result, callers: { people: [{ id: caller, via: { kind: 'role', id: 'mentor' } }], screens: [], services: [] } };
  });
  await open(state);
  const records = () => within(screen.getByRole('article'));
  fireEvent.click(records().getByRole('button', { name: /Who has it/ }));
  expect(await records().findByRole('link', { name: caller })).toBeTruthy();
  expect(screen.getByRole('link', { name: /POST small/ })).toBeTruthy();
  expect(screen.getByText('3 results')).toBeTruthy();
  expect(requests(batch)).toBe(1);
  const hidden = () => {
    expect(screen.queryByRole('navigation', { name: 'Groups' })).toBeNull();
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.queryByRole('link', { name: /POST small|before-refresh/ })).toBeNull();
    expect(screen.queryByText(/\d+ results|No matches/)).toBeNull();
    expect(address()).toMatchObject(state);
  };
  refreshing = true;
  act(() => invalidateApiResources(batch));
  hidden();
  await act(async () => reject(new Error('Unavailable')));
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getByRole('alert').textContent).toContain('Unknown');
  hidden();
  expect(requests(batch)).toBe(2);
  expect(requests(path => path.endsWith(detail))).toBe(1);
  refreshing = false;
  caller = 'after-refresh';
  fixture.entries.splice(1, 1);
  fixture.model.counts.apis -= 1;
  fixture.tree.permissions[0].extra -= 1;
  fireEvent.click(retry);
  expect(await screen.findByRole('link', { name: caller }, { timeout: 1500 })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(screen.getByText('2 results')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /POST small|before-refresh/ })).toBeNull();
  expect(screen.getByRole('searchbox').value).toBe(state.q);
  expect(address()).toMatchObject(state);
  expect(requests(batch)).toBe(3);
  expect(requests(path => path.endsWith(detail))).toBe(2);
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each(['permission', 'operation'])('keeps unreadable people and screens unknown in %s records without hiding known callers', async kind => {
  fixture.tree.reasons = { people: 'member_list_unreadable', screens: 'pairing_records_unreadable' };
  fixture.tree.permissions[0].holders = { people: null, screens: null, services: 1 };
  const id = kind === 'permission' ? 'nfc.tags.map' : fixture.variant;
  const key = kind === 'permission' ? 'holders' : 'callers';
  read.mockImplementation(path => {
    const data = fixture.read(path);
    if (!path.endsWith('/' + kind + 's/' + encodeURIComponent(id))) return data;
    return { ...data, [key]: { people: [], screens: [], services: [{ id: 'mail', via: { entry: 'POST /api/v1/tags/:id' } }] } };
  });
  await open({ [kind]: id });
  const records = kind === 'operation' ? within(screen.getByRole('article')) : screen;
  fireEvent.click(records.getByRole('button', { name: 'Who has it, warnings and changes' }));
  const list = (await screen.findByRole('link', { name: /Mail/ })).closest('.access__callers');
  expect(within(list).getByRole('link', { name: /Mail/ }).getAttribute('href')).toBe('/admin/access/service/mail');
  expect(list.textContent).toContain('the household’s people could not be read');
  expect(list.textContent).toContain('the pairing records could not be read');
  expect(list.textContent).not.toMatch(/Nobody|No people|No screens/);
});

it('opens the links, inherited pattern, alternatives, and page list from the permission', async () => {
  fixture.tree.permissions.find(p => p.id === 'nfc.tags.map').defaultRoles = [];
  await open();
  expect(row('Map a tag').textContent).toContain('A role alone isn’t enough');
  expect(row('Map a tag').textContent).toContain('The phone’s owner or the phone itself');
  expect(row('Map a tag').textContent).toContain('Requires phone proof or a valid session');
  expect(row('Map a tag').textContent).toContain('Limited assignment');
  fireEvent.click(row('Map a tag'));
  expect(screen.queryByText('A role alone does not establish access for a person.')).toBeNull();
  expect(screen.getByText(/No role is listed by default/)).toBeTruthy();
  expect(screen.getByText('nfc.*').closest('dd').textContent).toMatch(/reader.*nfc\.\*.*new/i);
  expect(screen.getByText(/phone proof or a valid session/i)).toBeTruthy();
  expect(screen.getByText(/also needs/i, { selector: 'h4' })).toBeTruthy();
  fireEvent.click(screen.getByRole('link', { name: /Required to open 1 page/ }));
  expect(address()).toMatchObject({ mode: 'pages', scope: 'nfc.tags.map' });
  expect(row('Tags').textContent).toContain('/tags');
  expect(screen.queryByText('Welcome')).toBeNull();
  fireEvent.click(button('Back'));
  expect(row('Map a tag').getAttribute('aria-expanded')).toBe('true');
});

it('shows the scope of household, personal and system actions beside their own rules', async () => {
  const { permissions, groups } = fixture.tree;
  const core = groups.find(group => group.id === 'core');
  permissions.push({
    id: 'installation.config.read', serviceId: 'installation', group: core.id, label: 'Read configuration',
    scope: 'system', effects: ['read'], roles: [], extra: 0, limited: 0, exceptions: { allow: 0, deny: 0 },
    conditions: { callerKinds: ['service'], proof: ['service'] },
  });
  core.permissions += 1;
  fixture.model.counts.permissions += 1;
  await open({ permission: 'nfc.tags.map' });
  expect(screen.getByText(/Within this household/)).toBeTruthy();
  expect(screen.getByText('nfc.*').closest('dd').textContent).toMatch(/Inherited from reader.*nfc\.\*.*new actions/i);

  fireEvent.click(row('Station core'));
  fireEvent.click(row('Read private notes'));
  expect(screen.getByText(/About one person’s records/)).toBeTruthy();
  expect(screen.getByText(/The person themselves/)).toBeTruthy();
  fireEvent.click(row('Read configuration'));
  expect(screen.getByText(/For this installation/).textContent).toContain('Requires service credentials');
  expect(screen.getByText('No role gives this action')).toBeTruthy();
});

it('explains a restricted API once after opening the exact variant', async () => {
  await open({ mode: 'apis', q: '/tags/:id' });
  const variant = screen.getByRole('link', { name: /wide/ });
  expect(variant.parentElement.textContent).toContain('A role alone isn’t enough');
  fireEvent.click(variant);
  const detail = within(screen.getByRole('article'));
  expect(detail.getAllByText(/A role alone isn’t enough/)).toHaveLength(1);
  expect(detail.getAllByText(/Requires phone proof or a valid session/)).toHaveLength(1);
  expect(detail.getAllByText(/The phone’s owner or the phone itself/)).toHaveLength(1);
  expect(detail.getAllByRole('heading', { name: 'Also needs' })).toHaveLength(1);
});

it('keeps the role warning beside a principal decision without repeating proof or relationship checks', async () => {
  await open({ who: 'person:lee' });
  await waitFor(() => expect(row('Map a tag').textContent).toContain('Depends'));
  expect(row('Map a tag').textContent).toContain('A role alone isn’t enough');
  expect(row('Map a tag').textContent).toContain('Phone A');
  fireEvent.click(row('Map a tag'));
  const expanded = within(row('Map a tag').closest('.access-map__item'));
  expect(expanded.getAllByText(/A role alone isn’t enough/)).toHaveLength(1);
  expect(expanded.getAllByText(/Requires phone proof or a valid session/)).toHaveLength(1);
  expect(expanded.getAllByText(/The phone’s owner or the phone itself/)).toHaveLength(1);
  expect(row('Map a tag').textContent).toContain('Depends');
});

it('states the proof and relationship once when opening a restricted action with no roles', async () => {
  fixture.tree.permissions[0].roles = [];
  await open();
  expect(row('Map a tag').textContent).toContain('Requires phone proof or a valid session');
  expect(row('Map a tag').textContent).toContain('The phone’s owner or the phone itself');
  fireEvent.click(row('Map a tag'));
  const expanded = within(row('Map a tag').closest('.access-map__item'));
  expect(expanded.getAllByText(/Requires phone proof or a valid session/)).toHaveLength(1);
  expect(expanded.getAllByText(/The phone’s owner or the phone itself/)).toHaveLength(1);
  expect(expanded.getByText('No role gives this action')).toBeTruthy();
  expect(expanded.queryByText(/A role alone isn’t enough/)).toBeNull();
});

it('uses declared public and refused page access even with an action in the record', async () => {
  await open({ mode: 'pages' });
  expect(row('Welcome').textContent).toMatch(/open to anyone/i);
  expect(row('Closed').textContent).toMatch(/refused for everyone/i);
  expect(row('Tags').textContent).toContain('Map a tag on a phone');
  fireEvent.click(row('Welcome'));
  expect(screen.getByText(/Opening a page and using/i)).toBeTruthy();
});

it('groups methods by path, preserves both variants, and restores the search and focus on Back', async () => {
  await open({ mode: 'apis', q: '/tags/:id' });
  expect(screen.getAllByText('/tags/:id')).toHaveLength(1);
  const variant = screen.getByRole('link', { name: /wide/ });
  expect(screen.getByRole('link', { name: /small/ })).toBeTruthy();
  variant.focus();
  fireEvent.click(variant);
  expect(address().operation).toBe(fixture.variant);
  const explorer = await screen.findByRole('link', { name: /explorer/i });
  expect(explorer.getAttribute('href')).toBe('/admin/developer/api-explorer?operation=tags%2Fone%252F~wide');
  expect(within(screen.getByRole('article')).getByText('POST')).toBeTruthy();
  expect(variant).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('navigation', { name: 'Groups' })).toBeTruthy();
  fireEvent.click(button('Back'));
  expect(address().q).toBe('/tags/:id');
  expect(document.activeElement).toBe(screen.getByRole('link', { name: /wide/ }));
});

it('opens the primary action for an unqualified operation link in All', async () => {
  await open({ operation: fixture.variant });
  const group = row('Shared services');
  const action = row('Map a tag');
  expect(group).toHaveAttribute('aria-expanded', 'true');
  expect(action).toHaveAttribute('aria-expanded', 'true');
  expect(button('All')).toHaveAttribute('aria-pressed', 'true');
  const parent = within(action.closest('.access-map__item'));
  const variant = parent.getByRole('link', { name: /wide/ });
  expect(variant).toHaveAttribute('aria-current', 'page');
  expect(parent.getByRole('link', { name: /small/ })).not.toHaveAttribute('aria-current');
  expect(document.querySelectorAll('.access-map__body [aria-current="page"]')).toHaveLength(1);
  expect(within(parent.getByRole('article')).getByText(fixture.variant)).toBeTruthy();
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(address()).toMatchObject({ mode: 'all', operation: fixture.variant });
});

it('keeps all uses and the separate requirement on an exact permission search', async () => {
  await open({ q: 'nfc.tags.map', permission: 'nfc.tags.map', operation: fixture.variant });
  const parent = within(row('Map a tag').closest('.access-map__item'));
  expect(parent.getByRole('link', { name: /wide/ })).toHaveAttribute('aria-current', 'page');
  expect(parent.getByRole('link', { name: /small/ })).toBeTruthy();
  expect(parent.getByRole('link', { name: /Required to open 1 page/ })).toBeTruthy();
  const article = within(parent.getByRole('article'));
  expect(article.getByRole('heading', { name: 'Also needs' })).toBeTruthy();
  expect(article.getByRole('link', { name: /See what a tag does/ })).toBeTruthy();
});

it('opens a secondary-only match inline and returns to the visible permission', async () => {
  await open({ q: 'nfc.tags.read', operation: 'tags~small' });
  const action = row('See what a tag does');
  expect(action).toHaveAttribute('aria-expanded', 'true');
  expect(screen.queryByRole('button', { name: /^Map a tag/ })).toBeNull();
  const parent = within(action.closest('.access-map__item'));
  const reverse = within(parent.getByRole('heading', { name: 'Also needed for 2' }).closest('section'));
  const small = reverse.getByRole('link', { name: /small/ });
  expect(small).toHaveAttribute('aria-current', 'page');
  expect(reverse.getByRole('link', { name: /wide/ })).not.toHaveAttribute('aria-current');
  expect(document.querySelectorAll('.access-map__body [aria-current="page"]')).toHaveLength(1);
  const detail = within(reverse.getByRole('article'));
  expect(detail.getByText('tags~small')).toBeTruthy();
  expect(detail.getByRole('heading', { name: 'Main permission' })).toBeTruthy();
  expect(detail.getByRole('link', { name: /Map a tag/ })).toBeTruthy();
  expect(detail.getByRole('heading', { name: 'Also needs' })).toBeTruthy();
  expect(detail.getByRole('link', { name: /See what a tag does/ })).toBeTruthy();
  const calls = read.mock.calls.length;
  fireEvent.click(detail.getByRole('link', { name: 'Back to the list' }));
  expect(address()).toMatchObject({ mode: 'all', q: 'nfc.tags.read', operation: '', permission: 'nfc.tags.read' });
  expect(action).toHaveAttribute('aria-expanded', 'true');
  expect(small).not.toHaveAttribute('aria-current');
  expect(screen.queryByRole('article')).toBeNull();
  expect(read.mock.calls).toHaveLength(calls);
});

it('opens the selected method under its dotted permission branch in All', async () => {
  await open({ at: 'services/nfc.tags', operation: 'tags~small' });
  const action = row('Map a tag');
  expect(row('Shared services')).toHaveAttribute('aria-expanded', 'true');
  expect(action).toHaveAttribute('aria-expanded', 'true');
  const parent = within(action.closest('.access-map__item'));
  const small = parent.getByRole('link', { name: /small/ });
  expect(small).toHaveAttribute('aria-current', 'page');
  expect(parent.getByRole('link', { name: /wide/ })).not.toHaveAttribute('aria-current');
  expect(document.querySelectorAll('.access-map__body [aria-current="page"]')).toHaveLength(1);
  expect(within(parent.getByRole('article')).getByText('tags~small')).toBeTruthy();
  expect(address()).toMatchObject({ at: 'services/nfc.tags', operation: 'tags~small', mode: 'all' });
});

it.each(['', 'nfc.tags.map'])('keeps only the exact variant under an All search with permission "%s"', async permission => {
  await open({ q: 'tags~small', operation: 'tags~small', permission });
  const action = row('Map a tag');
  expect(action).toHaveAttribute('aria-expanded', 'true');
  const parent = within(action.closest('.access-map__item'));
  const small = parent.getByRole('link', { name: /small/ });
  expect(small).toHaveAttribute('aria-current', 'page');
  expect(parent.queryByRole('link', { name: /wide/ })).toBeNull();
  expect(parent.queryByRole('link', { name: /Required to open/ })).toBeNull();
  expect(parent.getByRole('heading', { name: /^APIs/ }).textContent).toContain('1');
  expect(within(parent.getByRole('article')).getByText('tags~small')).toBeTruthy();
  expect(document.querySelectorAll('.access-map__body [aria-current="page"]')).toHaveLength(1);
  fireEvent.click(parent.getByRole('link', { name: 'Back to the list' }));
  expect(address()).toMatchObject({ mode: 'all', q: 'tags~small', operation: '' });
  expect(parent.getByRole('link', { name: /small/ })).not.toHaveAttribute('aria-current');
  expect(parent.queryByRole('link', { name: /wide/ })).toBeNull();
});

it.each(['', 'nfc.tags.read'])('keeps every primary and secondary use for a permission search "%s"', async q => {
  await open({ permission: 'nfc.tags.read', q });
  const parent = within(row('See what a tag does').closest('.access-map__item'));
  const reverse = parent.getByRole('heading', { name: /Also needed for/i }).closest('section');
  const uses = [...reverse.querySelectorAll('.access-map__pair > a')];
  expect(within(reverse).getByRole('link', { name: /Map a tag/ })).toBeTruthy();
  expect(uses.map(link => link.dataset.focus)).toEqual([fixture.variant, 'tags~small']);
  expect(parent.getByRole('link', { name: /GET.*tags.read/ })).toBeTruthy();
  expect(parent.getByRole('link', { name: /tags list/ })).toBeTruthy();
  expect(parent.getByRole('link', { name: /tags.sync/ })).toBeTruthy();
  expect(parent.getByRole('link', { name: /tags:updated/ })).toBeTruthy();
});

it.each(['sensitive', 'execute'])('retains eligible uses when only the permission matches %s', async q => {
  Object.assign(fixture.tree.permissions[0], { sensitive: true, effects: ['execute'] });
  await open({ q, permission: 'nfc.tags.map' });
  const parent = within(row('Map a tag').closest('.access-map__item'));
  expect(parent.getByRole('link', { name: /wide/ })).toBeTruthy();
  expect(parent.getByRole('link', { name: /small/ })).toBeTruthy();
  expect(parent.getByRole('link', { name: /Required to open 1 page/ })).toBeTruthy();
});

it('retains reverse links when the additional permission matches by its display name', async () => {
  await open({ q: 'See what a tag does', permission: 'nfc.tags.read' });
  const parent = within(row('See what a tag does').closest('.access-map__item'));
  const reverse = within(parent.getByRole('heading', { name: 'Also needed for 2' }).closest('section'));
  expect(reverse.getByRole('link', { name: /wide/ })).toBeTruthy();
  expect(reverse.getByRole('link', { name: /small/ })).toBeTruthy();
  expect(reverse.getByRole('link', { name: /Map a tag/ })).toBeTruthy();
  expect(parent.getByRole('link', { name: /tags list/ })).toBeTruthy();
});

it('keeps a filtered-out operation separate from the visible API list', async () => {
  fixture.entries.push({ ...fixture.entries[0], id: 'status.ping', variant: '', selector: undefined, operation: 'GET /api/v1/ping',
    action: null, access: 'public', alsoNeeds: [] });
  fixture.model.counts.apis += 1;
  await open({ mode: 'apis', operation: 'tags.read', show: 'open' });
  expect(screen.getByRole('combobox', { name: 'Rules' })).toHaveValue('open');
  const list = within(screen.getByRole('region', { name: 'Shared services' }));
  expect(list.getByRole('link', { name: 'GET /ping status.ping' })).toBeTruthy();
  expect(list.queryByRole('link', { name: 'GET tags.read' })).toBeNull();
  expect(document.querySelectorAll('.access-map__body [aria-current="page"]')).toHaveLength(0);
  expect(within(screen.getByRole('article')).getByText('tags.read')).toBeTruthy();
  fireEvent.click(screen.getByRole('link', { name: 'Back to the list' }));
  expect(address()).toMatchObject({ mode: 'apis', show: 'open', operation: '' });
  expect(screen.queryByRole('article')).toBeNull();
  expect(list.getByRole('link', { name: 'GET /ping status.ping' })).toBeTruthy();
});

it('keeps the adjacent methods in the same desktop list and moves the current selection without a read', async () => {
  await open({ mode: 'apis', operation: 'tags.read' });
  const groups = screen.getByRole('navigation', { name: 'Groups' });
  const list = screen.getByRole('region', { name: 'Shared services' });
  const get = within(list).getByRole('link', { name: 'GET tags.read' });
  const post = within(list).getByRole('link', { name: /wide/ });
  expect(get).toHaveAttribute('aria-current', 'page');
  expect(post).not.toHaveAttribute('aria-current');
  const calls = read.mock.calls.length;
  post.focus();
  fireEvent.click(post);
  expect(screen.getByRole('navigation', { name: 'Groups' })).toBe(groups);
  expect(screen.getByRole('region', { name: 'Shared services' })).toBe(list);
  expect(post).toHaveFocus();
  expect(post).toHaveAttribute('aria-current', 'page');
  expect(get).not.toHaveAttribute('aria-current');
  expect(within(screen.getByRole('article')).getByText(fixture.variant)).toBeTruthy();
  expect(read.mock.calls).toHaveLength(calls);
});

it.each([
  ['tags.page', 'Tags', 'button', /Tags/],
  ['tags.self', 'self', 'link', /GET.*self/],
])('keeps the All search and row when opening %s', async (id, q, kind, name) => {
  await open({ q });
  const list = screen.getByRole('region', { name: 'Shared services' });
  const control = within(list).getByRole(kind, { name });
  control.focus();
  fireEvent.click(control);
  expect(address()).toMatchObject({ q, mode: 'all', operation: id });
  expect(screen.getByRole('region', { name: 'Shared services' })).toBe(list);
  expect(control).toHaveFocus();
  expect(control).toHaveAttribute('aria-current', 'page');
  expect(within(screen.getByRole('article')).getByText(id)).toBeTruthy();
  fireEvent.click(within(screen.getByRole('article')).getByRole('link', { name: 'Back to the list' }));
  expect(address()).toMatchObject({ q, mode: 'all', operation: '' });
  expect(screen.getByRole('region', { name: 'Shared services' })).toBe(list);
});

it('keeps permission and operation records distinct for the same opened action', async () => {
  const original = fixture.read;
  read.mockImplementation(path => {
    const result = original(path);
    const person = id => ({ people: [{ id, via: { kind: 'role', id: 'owner' } }], screens: [], services: [] });
    if (path.endsWith('/permissions/nfc.tags.map')) return { ...result, holders: person('permission-holder') };
    if (path.endsWith('/operations/' + encodeURIComponent(fixture.variant))) return { ...result, callers: person('api-caller') };
    return result;
  });
  await open({ permission: 'nfc.tags.map' });
  const records = 'Who has it, warnings and changes';
  const permission = button(records);
  fireEvent.click(permission);
  await screen.findByRole('link', { name: 'permission-holder' });
  fireEvent.click(screen.getByRole('link', { name: /wide/ }));
  const detail = within(screen.getByRole('article'));
  const operation = detail.getByRole('button', { name: records });
  expect(operation).toHaveAttribute('aria-expanded', 'false');
  expect(detail.queryByRole('link', { name: 'permission-holder' })).toBeNull();
  fireEvent.click(operation);
  await detail.findByRole('link', { name: 'api-caller' });
  expect(detail.queryByRole('link', { name: 'permission-holder' })).toBeNull();
  fireEvent.click(detail.getByRole('link', { name: 'Back to the list' }));
  expect(screen.queryByRole('link', { name: 'api-caller' })).toBeNull();
  expect(address().permission).toBe('nfc.tags.map');
  expect(screen.getByRole('link', { name: /wide/ })).toBeTruthy();
});

it('searches the catalog locally by name, address and ID, excluding role names', async () => {
  await open();
  search('notes.mine');
  expect(row('Read private notes')).toBeTruthy();
  search('/free');
  expect(row('Welcome')).toBeTruthy();
  search('mentor');
  expect(screen.queryByText('Map a tag on a phone')).toBeNull();
  expect(screen.getByText(/No matches/)).toBeTruthy();
  expect(read.mock.calls.filter(([path]) => path.includes('/operation-tree'))).toHaveLength(6);
});

it('offers empty and built-in roles, role management, and all three kinds of principal', async () => {
  await open();
  const picker = within(screen.getByRole('combobox', { name: 'Looking at' }));
  for (const value of ['everyone', 'roles', 'new', 'role:owner', 'role:empty', 'person:lee', 'screen:hall', 'service:mail']) {
    expect(picker.getAllByRole('option').map(item => item.value)).toContain(value);
  }
  expect(picker.getByRole('option', { name: 'Lee' })).toBeTruthy();
  pick('Looking at', 'role:empty');
  expect(row('Map a tag').textContent).toMatch(/not in this role/i);
  expect(read.mock.calls.some(([path]) => path.includes('/coverage/'))).toBe(false);
});

it('keeps four outcomes distinct and displays the server’s reason for a personal denial', async () => {
  await open({ who: 'person:lee' });
  await waitFor(() => expect(row('Map a tag').textContent).toContain('Depends'));
  expect(row('Map a tag').textContent).toContain('Phone A');
  expect(row('See what a tag does').textContent).toContain('Covered by the policy');
  expect(row('Remove a tag').textContent).toContain('Not covered by the policy');
  expect(row('Remove a tag').textContent).toMatch(/personal denial/i);
  fireEvent.click(row('Station core'));
  expect(row('See a secret').textContent).toContain('Unknown');
});

it('uses the named target, then checks a different target only after both fields are complete', async () => {
  await open({ who: 'person:lee' });
  const target = await screen.findByRole('option', { name: 'Phone A' });
  pick('Target', target.value);
  await waitFor(() => expect(row('Map a tag').textContent).toContain('Covered by the policy'));
  pick('Target', 'custom');
  const before = read.mock.calls.length;
  fireEvent.change(screen.getByLabelText('Target type'), { target: { value: 'device' } });
  fireEvent.change(screen.getByLabelText('Target ID'), { target: { value: 'b' } });
  expect(read.mock.calls).toHaveLength(before);
  fireEvent.click(button('Check target'));
  await waitFor(() => expect(row('Map a tag').textContent).toContain('Not covered by the policy'));
  expect(address()).toMatchObject({ targetType: 'device', targetId: 'b' });
  pick('Looking at', 'screen:hall');
  await waitFor(() => expect(row('Map a tag').textContent).toContain('Depends'));
  expect(address().targetId).toBe('');
  pick('Looking at', 'service:mail');
  await waitFor(() => expect(read.mock.calls.some(([path]) => path.endsWith('/coverage/service/mail'))).toBe(true));
});

it('recovers a previous group, keeps explicit branch filters, and starts at the first available group if needed', async () => {
  await open({ at: 'core/notes' });
  expect(row('Station core').getAttribute('aria-expanded')).toBe('true');
  expect(row('Read private notes')).toBeTruthy();
  cleanup();
  await open({ group: 'core' });
  expect(row('Read private notes')).toBeTruthy();
  cleanup();
  await open();
  expect(row('Station core').getAttribute('aria-expanded')).toBe('true');
  cleanup();
  await open({ group: 'missing' });
  expect(row('Shared services').getAttribute('aria-expanded')).toBe('true');
});

function addLookup() {
  const action = 'fixture.tap';
  const id = 'fixture/tap~wide';
  const original = fixture.tree.permissions[0];
  fixture.tree.permissions.push({ ...original, id: action, label: 'Tap a tag', roles: [{ id: 'member', how: 'default' }],
    extra: 0, conditionalExtra: 1, limited: 0 });
  fixture.entries.push({ ...fixture.entries[0], id, action, operation: 'POST /api/v1/fixture',
    additionalActionConditions: { 'nfc.tags.read': 'tag_lookup' } });
  fixture.model.counts.permissions += 1;
  fixture.model.counts.apis += 1;
  fixture.tree.groups.find(group => group.id === original.group).permissions += 1;
  return id;
}

it('shows the lookup separately in the extra filter, group totals and both directions of the exact link', async () => {
  const id = addLookup();
  await open({ extra: true });
  const group = screen.getByRole('heading', { name: 'Shared services' }).parentElement.textContent;
  expect(group).toContain('1 needs a second action');
  expect(group).toContain('1 may need a second action');
  expect(row('Map a tag').textContent).toContain('Some requests also need');
  expect(row('Tap a tag').textContent).toContain('Looking up a tag first also needs');
  fireEvent.click(button('Extra rules'));
  fireEvent.click(row('Tap a tag'));
  expect(screen.getByRole('heading', { name: 'Looking up a tag first also needs' })).toBeTruthy();
  fireEvent.click(screen.getByRole('link', { name: /See what a tag does/ }));
  expect(address().permission).toBe('nfc.tags.read');
  expect(row('See what a tag does').getAttribute('aria-expanded')).toBe('true');
  const reverse = screen.getByRole('link', { name: new RegExp(id) });
  expect(reverse.closest('.access-map__use').textContent).toContain('Looking up a tag first');
  fireEvent.click(reverse);
  expect(address().operation).toBe(id);
  expect(screen.getByRole('heading', { name: 'Looking up a tag first also needs' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Also needs' })).toBeNull();
});

it('keeps a mandatory and a conditional use of the same permission distinct on variants', async () => {
  fixture.entries[0].additionalActionConditions = { 'nfc.tags.read': 'tag_lookup' };
  Object.assign(fixture.tree.permissions[0], { extra: 1, conditionalExtra: 1, roles: [] });
  await open({ permission: 'nfc.tags.map' });
  expect(row('Map a tag').textContent).toContain('Some requests also need');
  expect(row('Map a tag').textContent).toContain('Looking up a tag first also needs');
  expect(screen.getByText('No role gives this action')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Also needs' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Looking up a tag first also needs' })).toBeTruthy();
});

it('shows an unresolved lookup condition even when the primary tap is covered', async () => {
  const id = addLookup();
  read.mockImplementation(path => {
    const body = fixture.read(path);
    if (!path.includes('/coverage/')) return body;
    const permissions = body.permissions.map(row => row.id === 'fixture.tap' ? { id: row.id, status: 'covered' } : row);
    const operations = [...body.operations, { id, status: 'unknown', reason: 'condition_unverified' }];
    return { ...body, permissions, operations };
  });
  await open({ who: 'person:lee', mode: 'apis', extra: true, scope: 'nfc.tags.read' });
  const tap = screen.getByRole('link', { name: new RegExp(id) }).closest('.access-map__api');
  await within(tap).findByText('The request determines whether another action is required.');
  expect(tap.textContent).toContain('Unknown');
  expect(tap.textContent).not.toContain('Covered by the policy');
});

it('keeps the server decision for a tap separate from a missing read and an unknown answer', async () => {
  const id = addLookup();
  const original = fixture.read;
  read.mockImplementation(path => {
    const body = original(path);
    if (!path.includes('/coverage/')) return body;
    const permissions = body.permissions.map(row => {
      if (row.id === 'fixture.tap') return { id: row.id, status: 'depends', limits: [{ kind: 'owner', of: 'own' }] };
      if (row.id === 'nfc.tags.read') return { id: row.id, status: 'not_covered' };
      return row;
    });
    return { ...body, permissions };
  });
  await open({ who: 'person:lee', mode: 'apis', extra: true, scope: 'nfc.tags.read' });
  const tap = () => screen.getByRole('link', { name: new RegExp(id) }).closest('.access-map__api').textContent;
  await waitFor(() => expect(tap()).toContain('Depends'), { timeout: 1500 });
  expect(tap()).toContain('Looking up a tag first also needs');
  expect(tap()).not.toContain('Not covered');
  expect(screen.getByRole('link', { name: /tags\/one/ }).closest('.access-map__api').textContent).toContain('Not covered');
  pick('Target', 'custom');
  expect(tap()).toContain('Unknown');
  expect(tap()).not.toContain('Depends');
});

it('keeps secondary requirements separate and links back to exact entries', async () => {
  await open({ permission: 'nfc.tags.read' });
  expect(screen.getByText('Also needed for')).toBeTruthy();
  const reverse = screen.getByRole('link', { name: /wide/ });
  fireEvent.click(reverse);
  expect(address().operation).toBe(fixture.variant);
  expect(within(screen.getByRole('article')).getByText(/Main permission/)).toBeTruthy();
  expect(reverse).toHaveAttribute('aria-current', 'page');
  expect(document.querySelectorAll('.access-map__body [aria-current="page"]')).toHaveLength(1);
});

it('keeps the self-check and each non-HTTP channel available', async () => {
  await open();
  expect(screen.getByText('/self').closest('.access-map__api').textContent).toMatch(/checks for itself/i);
  fireEvent.click(row('See what a tag does'));
  for (const entry of ['tags list', 'tags.sync', 'tags:updated']) {
    expect(screen.getByRole('link', { name: new RegExp(entry) })).toBeTruthy();
  }
});

it('does not show a broad result for an incomplete target in a saved address', async () => {
  await open({ who: 'person:lee', targetType: 'device' });
  expect(row('Map a tag').textContent).toContain('Unknown');
  expect(read.mock.calls.some(([path]) => path.includes('/coverage/'))).toBe(false);
  expect(screen.getByLabelText('Target ID')).toBeTruthy();
});

it('keeps the existing permission details behind a disclosure', async () => {
  await open({ permission: 'nfc.tags.map' });
  const details = button('Who has it, warnings and changes');
  expect(details.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(details);
  expect(await screen.findByRole('heading', { name: /Who can use it/ })).toBeTruthy();
  expect(screen.getByRole('heading', { name: /Changes/ })).toBeTruthy();
  expect(screen.getByRole('heading', { name: /Warnings/ })).toBeTruthy();
});

it('refreshes the open detail when the summary advances without a local save', async () => {
  const projection = '/permissions/nfc.tags.map';
  const original = fixture.read;
  read.mockImplementation(path => {
    if (!path.endsWith(projection)) return original(path);
    const id = fixture.model.policyRevision === 7 ? 'previous-person' : 'new-person';
    return { ...original(path), holders: { people: [{ id, via: { kind: 'role', id: 'mentor' } }], screens: [], services: [] } };
  });
  await open({ permission: 'nfc.tags.map' });
  fireEvent.click(button('Who has it, warnings and changes'));
  expect(await screen.findByRole('link', { name: 'previous-person' })).toBeTruthy();
  fixture.model.policyRevision += 1;
  fixture.tree.policyRevision += 1;
  fireEvent.click(button('Refresh summary'));
  expect(await screen.findByRole('link', { name: 'new-person' }, { timeout: 1500 })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'previous-person' })).toBeNull();
  expect(read.mock.calls.filter(([path]) => path.endsWith(projection))).toHaveLength(2);
});

it.each(['permission', 'operation'])('suspends the open %s disclosure under All roles until returning to the map', async kind => {
  const id = kind === 'permission' ? 'nfc.tags.map' : fixture.variant;
  const path = '/' + kind + 's/' + encodeURIComponent(id);
  const original = fixture.read;
  const calls = () => read.mock.calls.filter(([url]) => url.endsWith(path));
  read.mockImplementation(url => {
    if (url === 'api/v1/admin/access') return { ...original(url), revision: fixture.model.policyRevision };
    if (url.endsWith(path) && fixture.model.policyRevision > 7) throw Object.assign(new Error('refused'), { status: 403 });
    return original(url);
  });
  await open({ [kind]: id });
  const records = kind === 'operation' ? within(screen.getByRole('article')) : screen;
  fireEvent.click(records.getByRole('button', { name: 'Who has it, warnings and changes' }));
  await waitFor(() => expect(calls()).toHaveLength(1));
  pick('Looking at', 'roles');
  await screen.findByRole('table');
  expect(address()[kind]).toBe(id);
  expect(screen.queryByRole('button', { name: /Who has it/ })).toBeNull();
  fixture.model.policyRevision += 1;
  fixture.tree.policyRevision += 1;
  fireEvent.click(button('Refresh summary'));
  await waitFor(() => expect(read.mock.calls.filter(([url]) => url === 'api/v1/admin/access')).toHaveLength(2));
  await screen.findByRole('table', {}, { timeout: 1500 });
  expect(calls()).toHaveLength(1);
  expect(check).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(address()[kind]).toBe(id);
  pick('Looking at', 'everyone');
  await waitFor(() => expect(calls()).toHaveLength(2));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
});

it('shows a second requirement for the exact variant and preserves unrelated coverage', async () => {
  await open({ who: 'person:lee', mode: 'apis', q: '/tags/:id' });
  const variant = screen.getByRole('link', { name: /wide/ });
  fireEvent.click(variant);
  const detail = within(screen.getByRole('article'));
  await detail.findByText(/Missing.*See what a tag does/);
  expect(detail.getByText(/Not covered by the policy/)).toBeTruthy();
  expect(detail.getByText('See what a tag does')).toBeTruthy();
});

it('keeps supplementary controls separate from the rule and follows all four API channels', async () => {
  await open({ mode: 'apis', type: 'live' });
  expect(row('tags:updated')).toBeTruthy();
  pick('Type of API', 'job');
  expect(row('tags.sync')).toBeTruthy();
  pick('Type of API', 'command');
  expect(row('tags list')).toBeTruthy();
  pick('Type of API', 'http');
  expect(screen.getByRole('link', { name: /wide/ })).toBeTruthy();
  expect(read.mock.calls.filter(([path]) => path.includes('/operation-tree'))).toHaveLength(6);
});

it('names the Actions destination and each of its old browser entries separately in Pages', async () => {
  const pages = [
    ['actions', 'Actions'], ['roles', 'Roles'], ['role', 'Role list'], ['role/:id', 'Role details'],
    ['roles/new', 'New role'], ['new-role', 'New role shortcut'], ['permissions', 'Permissions'],
    ['permission', 'Permission list'], ['permission/:id', 'Permission details'], ['apis', 'APIs'],
    ['operation', 'API list'], ['operation/:id', 'API details'], ['views', 'Views'],
  ];
  const example = fixture.entries.find(row => row.id === 'tags.page');
  for (const [path] of pages) {
    fixture.entries.push({ ...example, id: 'browser.' + path, operation: '/admin/access/' + path, name: undefined });
  }
  fixture.model.counts.views += pages.length;
  await open({ mode: 'pages', q: '/admin/access/' });
  for (const [path, name] of pages) {
    const entry = screen.getByText('/admin/access/' + path).closest('button');
    expect(within(entry).getByText(name)).toBeTruthy();
  }
});

it('finds a browser entry by its friendly name even when the server sends just an address', async () => {
  fixture.entries.find(row => row.id === 'tags.page').operation = '/admin/developer/api-explorer';
  delete fixture.entries.find(row => row.id === 'tags.page').name;
  await open();
  search('API Explorer');
  expect(row('API Explorer').textContent).toContain('/admin/developer/api-explorer');
});

it('reaches the main and additional actions from a filtered exact API and restores the filter', async () => {
  await open({ operation: fixture.variant, mode: 'apis', q: '/tags/:id' });
  fireEvent.click(screen.getByRole('link', { name: /See what a tag does/ }));
  expect(row('See what a tag does').getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('Also needed for')).toBeTruthy();
  fireEvent.click(button('Back'));
  expect(address()).toMatchObject({ operation: fixture.variant, mode: 'apis', q: '/tags/:id' });
});

it('distinguishes the exact API answer from the action when the primary permission is covered', async () => {
  await open({ permission: 'nfc.tags.map', who: 'person:lee', targetType: 'device', targetId: 'a' });
  await waitFor(() => expect(row('Map a tag').textContent).toContain('Covered by the policy'));
  expect(screen.getByText(/Missing.*See what a tag does/)).toBeTruthy();
  expect(screen.getByRole('link', { name: /wide/ }).closest('.access-map__use').textContent).toContain('Not covered by the policy');
});

it('does not keep showing a decision while a custom target is being entered', async () => {
  await open({ who: 'person:lee' });
  await waitFor(() => expect(row('Map a tag').textContent).toContain('Depends'));
  pick('Target', 'custom');
  expect(row('Map a tag').textContent).toContain('Unknown');
  expect(row('Map a tag').textContent).not.toContain('Depends');
  expect(read.mock.calls.filter(([path]) => path.includes('/coverage/'))).toHaveLength(1);
});

it('uses plain language for the full set of ways into an action', async () => {
  fixture.tree.permissions[0].conditions.surfaces = ['kiosk', 'room'];
  await open({ permission: 'nfc.tags.map' });
  expect(screen.getByText(/Through a kiosk or a room screen/)).toBeTruthy();
});

it('restores the original default group on Back even after remembering a different group', async () => {
  await open();
  expect(row('Shared services').getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(row('Station core'));
  expect(row('Read private notes')).toBeTruthy();
  fireEvent.click(button('Back'));
  expect(row('Shared services').getAttribute('aria-expanded')).toBe('true');
  expect(row('Map a tag')).toBeTruthy();
});

it.each(['permission', 'operation'])('retries a refused %s detail once per click after the frame reopens', async kind => {
  const id = kind === 'permission' ? 'nfc.tags.map' : fixture.variant;
  const detail = '/' + kind + 's/' + encodeURIComponent(id);
  const calls = () => read.mock.calls.filter(([path]) => path.endsWith(detail));
  check.mockResolvedValue({ status: 200, ok: true, json: async () => ({ canChange: true }) });
  read.mockImplementation(path => {
    if (path.endsWith(detail) && calls().length <= 2) throw Object.assign(new Error('refused'), { status: 403 });
    return fixture.read(path);
  });
  await open({ [kind]: id });
  const records = kind === 'operation' ? within(screen.getByRole('article')) : screen;
  fireEvent.click(records.getByRole('button', { name: 'Who has it, warnings and changes' }));
  const retry = () => screen.findByRole('button', { name: 'Retry' }, { timeout: 1200 });
  await waitFor(() => expect(check).toHaveBeenCalledTimes(1), { timeout: 1200 });
  expect(await retry()).toBeTruthy();
  expect(calls()).toHaveLength(1);
  fireEvent.click(button('Retry'));
  await waitFor(() => expect(check).toHaveBeenCalledTimes(2), { timeout: 1200 });
  expect(await retry()).toBeTruthy();
  expect(calls()).toHaveLength(2);
  fireEvent.click(button('Retry'));
  expect(await screen.findByRole('heading', { name: /Who can use it/ }, { timeout: 1200 })).toBeTruthy();
  expect(calls()).toHaveLength(3);
  expect(check).toHaveBeenCalledTimes(2);
});

it('counts actions separately from standalone entries and preserves each distinct classification', async () => {
  fixture.entries.push({ ...fixture.entries[0], id: 'status.ping', variant: '', selector: undefined, operation: 'GET /api/v1/ping', action: null, access: 'public', alsoNeeds: [] });
  fixture.model.counts.apis += 1;
  await open();
  const group = row('Shared services');
  expect(group.querySelector('span:last-of-type').textContent).toBe('3');
  expect(screen.getByText('Owner all 3')).toBeTruthy();
  expect(screen.getByText('2 other APIs')).toBeTruthy();
  expect(screen.getByText('Open to anyone')).toBeTruthy();
  expect(screen.getByText('Checks for itself')).toBeTruthy();
  expect(screen.getByText('NFC tags').parentElement.textContent).toContain('3 actions');
});

it('orders the real NFC actions by task and keeps both phone and household rules', async () => {
  const family = ['nfc.household.map', 'nfc.household.read', 'nfc.household.remove', 'nfc.taps.submit'];
  const nfc = fixture.tree.permissions[0];
  fixture.tree.permissions.unshift(...family.map(id => ({ ...nfc, id, label: id, limited: 0, extra: 0 })));
  fixture.tree.groups[1].permissions += family.length;
  fixture.model.counts.permissions += family.length;
  await open();
  const actions = [...document.querySelectorAll('.access-map__row[data-focus]')].map(el => el.dataset.focus);
  expect(actions).toEqual(['nfc.tags.map', 'nfc.tags.read', 'nfc.tags.remove', 'nfc.taps.submit',
    'nfc.household.map', 'nfc.household.remove', 'nfc.household.read']);
});

it('states ordinary sign-in once in the row and its detail even when a household action has no role', async () => {
  const rowData = fixture.tree.permissions[0];
  rowData.roles = [];
  rowData.conditions = { callerKinds: ['account'], surfaces: ['browser'], proof: ['session'] };
  await open();
  expect(row('Map a tag').textContent).toContain('A signed-in person');
  expect(row('Map a tag').textContent).not.toContain('Requires a valid session');
  expect(row('Map a tag').textContent).not.toContain('No role gives this action');
  fireEvent.click(row('Map a tag'));
  expect(screen.getByText(/Within this household · A signed-in person · Through a browser/)).toBeTruthy();
  expect(screen.queryByText(/Requires a valid session/)).toBeNull();
  expect(screen.getByText('The policy must allow this action.')).toBeTruthy();
});

it.each([
  [['account'], ['session', 'pin'], 'a valid session or a PIN'],
  [['account'], ['biometric_user'], 'a fingerprint'],
  [['account'], ['pin', 'biometric_user'], 'a PIN or a fingerprint'],
  [['device'], ['device'], 'phone proof'],
  [['device', 'account'], ['device', 'session'], 'phone proof or a valid session'],
  [['device', 'account'], ['session'], 'a valid session'],
])('keeps the exact proof for %j with %j in the collapsed row and its detail', async (callerKinds, proof, words) => {
  const permission = fixture.tree.permissions[0];
  permission.roles = [];
  permission.conditions = { callerKinds, proof };
  await open();
  expect(row('Map a tag').textContent).toContain('Requires ' + words);
  fireEvent.click(row('Map a tag'));
  expect(row('Map a tag').textContent).not.toContain('Requires ' + words);
  expect(screen.getByText(/Within this household/).textContent).toContain('Requires ' + words);
});

it('names a single link in its visible order and retains its exact ID', async () => {
  await open({ mode: 'apis', q: '/self' });
  const link = screen.getByRole('link', { name: 'GET /self tags.self' });
  expect(link.dataset.focus).toBe('tags.self');
  expect(within(link).getByText('/self')).toBeTruthy();
  search(fixture.variant);
  const variant = screen.getByRole('link', { name: 'POST wide /tags/:id ' + fixture.variant });
  expect(variant.dataset.focus).toBe(fixture.variant);
  expect(variant.getAttribute('aria-label')).toContain(variant.textContent.trim().replace(/\s+/g, ' '));
  expect(within(variant).getByText('/tags/:id')).toBeTruthy();
});

it('keeps the shared path once and reads each variant with its own rule in keyboard order', async () => {
  await open({ mode: 'apis', q: '/tags/:id', who: 'person:lee' });
  const path = screen.getByText('/tags/:id');
  const group = path.closest('.access-map__api');
  const entries = within(group).getAllByRole('link');
  expect(path.id).toBeTruthy();
  expect(entries.map(link => link.dataset.focus)).toEqual(['tags.read', fixture.variant, 'tags~small']);
  const summaries = ['See what a tag does', 'Map a tag on a phone', 'Map a tag on a phone'];
  const decisions = ['Covered by the policy', 'Not covered by the policy', 'Depends'];
  await waitFor(() => expect(group.textContent).toContain('Depends'));
  for (const [index, link] of entries.entries()) {
    const pair = link.parentElement;
    expect(link.getAttribute('aria-describedby')).toBe(path.id);
    expect(link.getAttribute('aria-label')).toContain(link.textContent.trim().replace(/\s+/g, ' '));
    expect(link.getAttribute('aria-label')).toBe(['GET tags.read', 'POST wide ' + fixture.variant, 'POST small tags~small'][index]);
    expect(pair.querySelectorAll('a')).toHaveLength(1);
    expect(pair.textContent).toContain(summaries[index]);
    expect(pair.textContent).toContain(decisions[index]);
    expect(pair.querySelector('.access-map__rule')).toBeTruthy();
    if (index) {
      fireEvent.keyDown(entries[index - 1], { key: 'ArrowDown' });
      expect(document.activeElement).toBe(link);
    }
  }
  expect(group.textContent).toContain('Missing');
  expect(group.textContent).toContain('Phone A');
});

it('shares identical checks and outcomes between variants for the same person', async () => {
  const original = fixture.read;
  read.mockImplementation(path => {
    const answer = original(path);
    if (!path.includes('/coverage/')) return answer;
    return { ...answer, operations: [...answer.operations, { ...answer.operations[0], id: 'tags~small' }] };
  });
  await open({ permission: 'nfc.tags.map', who: 'person:lee' });
  const group = screen.getByText('/tags/:id').closest('.access-map__use');
  const uses = within(group);
  await waitFor(() => expect(uses.getByText('Not covered by the policy')).toBeTruthy());
  expect(uses.getByRole('heading', { name: 'Also needs' })).toBeTruthy();
  expect(uses.getByRole('link', { name: /wide/ })).toBeTruthy();
  expect(uses.getByRole('link', { name: /small/ })).toBeTruthy();
  expect(uses.getByText(/Missing.*See what a tag does/)).toBeTruthy();
});

it.each(['POST', 'HEAD'])('shares one mandatory check across three methods with a conditional %s', async conditional => {
  const [first, second, third] = fixture.entries;
  const methods = ['POST', 'GET', 'HEAD'];
  const ids = ['tags.post', 'tags.get', 'tags.head'];
  for (const [index, entry] of [first, second, third].entries()) {
    Object.assign(entry, { id: ids[index], variant: '', selector: undefined, operation: methods[index] + ' /api/v1/tags/:id',
      action: 'nfc.tags.map', alsoNeeds: ['nfc.tags.read'] });
    if (methods[index] === conditional) entry.additionalActionConditions = { 'nfc.tags.read': 'tag_lookup' };
  }
  Object.assign(fixture.tree.permissions[0], { extra: 2, conditionalExtra: 1 });
  const original = fixture.read;
  read.mockImplementation(path => {
    const answer = original(path);
    if (!path.includes('/coverage/')) return answer;
    return { ...answer, operations: [
      { id: 'tags.get', status: 'covered' },
      { id: 'tags.head', status: 'not_covered', missing: ['nfc.tags.read'] },
      { id: 'tags.post', status: 'depends', limits: [{ kind: 'target', type: 'device', only: [{ id: 'a', label: 'Phone A' }] }] },
    ] };
  });
  await open({ permission: 'nfc.tags.map' });
  const group = () => within(screen.getByText('/tags/:id').closest('.access-map__use'));
  const links = () => group().getAllByRole('link').filter(link => link.dataset.focus.startsWith('tags.'));
  const ordered = ['tags.get', 'tags.head', 'tags.post'];
  expect(links().map(link => link.dataset.focus)).toEqual(ordered);
  expect(group().getByRole('heading', { name: 'Also needs' })).toBeTruthy();
  expect(group().getByRole('heading', { name: 'Looking up a tag first also needs' })).toBeTruthy();
  expect(group().getByText(conditional === 'POST' ? 'GET, HEAD' : 'GET, POST')).toBeTruthy();
  for (const link of links()) {
    const expected = link.textContent === conditional ? 'Looking up a tag first also needs' : 'Also needs';
    const checks = link.getAttribute('aria-describedby').split(' ').map(id => document.getElementById(id));
    expect(checks.some(check => check.querySelector('h4')?.textContent === expected)).toBe(true);
  }
  pick('Looking at', 'person:lee');
  await screen.findByText(/Missing.*See what a tag does/);
  expect(links().map(link => link.dataset.focus)).toEqual(ordered);
  const [get, head, post] = links();
  expect(get.parentElement.textContent).toContain('Covered by the policy');
  expect(head.parentElement.textContent).toContain('Not covered by the policy');
  expect(post.parentElement.textContent).toContain('Phone A');
});

it('separates outcomes on identical checks when one variant is missing an action', async () => {
  await open({ permission: 'nfc.tags.map', who: 'person:lee' });
  await screen.findByText(/Missing.*See what a tag does/);
  const wide = screen.getByRole('link', { name: /wide/ });
  const small = screen.getByRole('link', { name: /small/ });
  expect(wide.parentElement.textContent).toContain('Not covered by the policy');
  expect(small.parentElement.textContent).toContain('Phone A');
  expect(wide.parentElement.textContent).toContain('Also needs');
  expect(small.parentElement.textContent).toContain('Also needs');
});

it('keeps each variant next to its own checks and decision when expanded under an action', async () => {
  fixture.entries[0].additionalActionConditions = { 'nfc.tags.read': 'tag_lookup' };
  Object.assign(fixture.tree.permissions[0], { extra: 1, conditionalExtra: 1 });
  await open({ permission: 'nfc.tags.map', who: 'person:lee' });
  const wide = screen.getByRole('link', { name: /wide/ });
  const small = screen.getByRole('link', { name: /small/ });
  expect(screen.getAllByText('/tags/:id')).toHaveLength(1);
  await waitFor(() => expect(wide.closest('.access-map__use').textContent).toContain('Not covered by the policy'));
  expect(wide.parentElement.textContent).toContain('Looking up a tag first also needs');
  expect(wide.parentElement.textContent).toContain('Not covered by the policy');
  expect(small.parentElement.textContent).toContain('Also needs');
  expect(small.parentElement.textContent).not.toContain('Looking up a tag first');
  expect(small.parentElement.textContent).toContain('Phone A');
});

it('shows the full path and linked role evidence without reprinting the list summary on an API detail', async () => {
  await open({ mode: 'apis', q: '/tags/:id' });
  const variant = screen.getByRole('link', { name: /wide/ });
  expect(variant.closest('.access-map__api').textContent).toContain('Owner, mentor');
  fireEvent.click(variant);
  const detail = within(screen.getByRole('article'));
  expect(detail.getByRole('heading', { level: 2, name: 'Map a tag on a phone' })).toBeTruthy();
  expect(detail.getByText('/api/v1/tags/:id')).toBeTruthy();
  expect(detail.getByRole('heading', { name: 'Main permission' })).toBeTruthy();
  expect(detail.getByRole('link', { name: /Map a tag on a phone/ })).toBeTruthy();
  expect(detail.getByRole('link', { name: /See what a tag does/ })).toBeTruthy();
  expect(detail.getByRole('link', { name: 'Owner' })).toBeTruthy();
  expect(detail.getByRole('link', { name: 'mentor' })).toBeTruthy();
  expect(detail.getByText('nfc.*').closest('dd').textContent).toContain('reader');
  expect(detail.getByText(/phone proof or a valid session/)).toBeTruthy();
  expect(detail.queryByText('Owner, mentor')).toBeNull();
  expect(detail.getAllByText('Map a tag on a phone')).toHaveLength(2);
});

it('keeps the selected person, role, unknown and self-check evidence on exact details', async () => {
  fixture.entries[0].unchecked = true;
  await open({ operation: fixture.variant, who: 'person:lee' });
  const detail = () => within(screen.getByRole('article'));
  expect(await detail().findByText(/Missing.*See what a tag does/)).toBeTruthy();
  expect(detail().getByText('Its handler checks its own proof, so warnings say nothing about it.')).toBeTruthy();
  expect(detail().getByRole('link', { name: 'Owner' })).toBeTruthy();
  pick('Looking at', 'role:owner');
  expect(detail().getByText('In this role')).toBeTruthy();
  expect(detail().queryByText('Owner, mentor')).toBeNull();
  pick('Looking at', 'person:lee');
  pick('Target', 'custom');
  expect(detail().getByText('Unknown')).toBeTruthy();
  expect(detail().queryByText('Not covered by the policy')).toBeNull();
});

it.each([
  ['role:owner', 'In this role', /^Owner.* 1 of 1$/],
  ['person:lee', 'Covered by the policy', 'Covered 1'],
])('includes the matching page in the group tally when searching All as %s', async (who, outcome, total) => {
  await open({ who, q: 'tags.page', ...(who === 'person:lee' && { targetType: 'device', targetId: 'a' }) });
  await waitFor(() => expect(row('Tags').textContent).toContain(outcome));
  expect(row('Shared services').textContent).toContain('1 of 1');
  expect(screen.getByText(total)).toBeTruthy();
});

it('distinguishes the narrow Show and Type of API selections while keeping the type query', async () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })));
  await open({ mode: 'apis', type: 'http', q: 'tags' });
  expect(screen.getByRole('combobox', { name: 'Show' })).toHaveDisplayValue('APIs');
  const type = screen.getByRole('combobox', { name: 'Type of API' });
  expect(type).toHaveDisplayValue('Over HTTP');
  expect(type.value).toBe('http');
  pick('Type of API', 'command');
  expect(type).toHaveDisplayValue('Command line');
  expect(address().type).toBe('command');
  pick('Type of API', 'http');
  expect(address().type).toBe('http');
});

it('shows variant discrepancies with the declaring owner and withholds details after refusal', async () => {
  const entry = fixture.entries[0];
  entry.owner = '__capabilities/fixture';
  fixture.model.unchecked = { routes: 1, withoutRule: 1, undeclared: 1,
    withoutRuleRoutes: [{ id: entry.id, method: 'GET', path: '/sample' }],
    undeclaredRoutes: [{ id: null, method: 'GET', path: '/unknown' }] };
  await open();
  fireEvent.click(button(/Review domains/));
  fireEvent.click(button(/^Discrepancies/));
  const panel = document.querySelector('.access-catalog-review');
  expect(panel.textContent).toContain(entry.id);
  expect(panel.textContent).toContain(entry.owner);
  expect(panel.textContent).toContain('No warning rule');
  expect(panel.textContent).toContain('Check the route binding');
  expect(panel.textContent).toContain('Undeclared route');
  expect(panel.textContent).toContain('GET /unknown');
  read.mockRejectedValue(Object.assign(new Error('refused'), { status: 403 }));
  fireEvent.click(button('Refresh summary'));
  await waitFor(() => expect(document.querySelector('.access-catalog-review')).toBeNull());
  expect(document.body.textContent).not.toContain(entry.owner);
});

it('keeps two unresolved selectors on one route distinct and flags the partial review', async () => {
  for (const row of fixture.entries) row.owner = 'fixture';
  const selectors = ['first', 'second'].map(variant => ({ surfaceId: 'http.fixture', owner: 'fixture', variant, id: null }));
  const route = { id: null, method: 'POST', path: '/pick', selectorCount: 2, selectors };
  fixture.model.unchecked = { routes: 1, withoutRule: 1, undeclared: 1, undeclaredRoutes: [route], withoutRuleRoutes: [route] };
  await open();
  fireEvent.click(button(/Review domains/));
  fireEvent.click(button(/^Discrepancies/));
  const panel = document.querySelector('.access-catalog-review');
  expect(panel.textContent).toContain('Partial review');
  for (const selector of selectors) {
    const article = within(panel).getByText(new RegExp('~' + selector.variant)).closest('article');
    expect(article.textContent).toContain('No warning rule');
    expect(article.textContent).toContain('Undeclared route');
  }
  expect(within(panel).getAllByText('POST /pick')).toHaveLength(2);
});

it.each([['ws', 'live'], ['cli', 'command'], ['job', 'job']])(
  'shows the %s dispatch reference under the permission', async (channel, type) => {
    const entry = fixture.entries.find(row => row.channel === channel);
    Object.assign(entry, { owner: 'fixture', surfaceId: 'sample', installed: 'when-configured',
      dispatch: { authority: 'sample-auth', effectTarget: 'sample-target',
        reference: { source: 'example.mjs', input: 'sample-input', output: 'sample-output', errors: 'sample-error' } } });
    await open({ mode: 'apis', type, operation: entry.id });
    const detail = within(screen.getByRole('article'));
    expect(detail.getByText('sample-auth')).toBeVisible();
    expect(detail.getByText('sample-target')).toBeVisible();
    for (const field of Object.values(entry.dispatch.reference)) expect(detail.getByText(field)).toBeVisible();
    expect(detail.getByText(/Only when configured/)).toBeVisible();
    expect(detail.queryByRole('link', { name: /Explorer/ })).toBeNull();
  });

it('closes the review when an additional survey page refuses access', async () => {
  fixture.model.unchecked = { discrepancyCount: 1, routes: 1, withoutRule: 0, undeclared: 1 };
  read.mockImplementation(async path => {
    if (path.includes('survey=1')) throw Object.assign(new Error('refused'), { status: 403 });
    return fixture.read(path);
  });
  await open();
  fireEvent.click(button(/Review domains/));
  await waitFor(() => expect(document.querySelector('.access-catalog-review')).toBeNull());
});
