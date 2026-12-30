import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, configure, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter, Route } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { useHeldRoute } from '../../Auth/heldRoute.jsx';
import { RoleRoutes } from './ActionRoles.jsx';
import AccessLayout from './AccessLayout.jsx';
import ActionsPage from './ActionsPage.jsx';
import { actionFixture, currentModel, policyNow, resetFixtures, seedGroups } from './accessFixtures.js';
import { inAccess, policyServer } from './accessTestKit.jsx';

const read = vi.hoisted(() => vi.fn());
const write = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: read, daysideApiResponse: write }));
vi.mock('../Explorer/useExplorerCatalog.js', () => ({ useExplorerCatalog: () => ({ catalog: null }) }));

const base = '/admin/access';
const api = 'api/v1/admin/access';
const name = () => screen.findByRole('textbox', { name: 'Name' });
const button = label => screen.getByRole('button', { name: label });
const pick = value => fireEvent.change(screen.getByRole('combobox', { name: 'Looking at' }), { target: { value } });
const open = path => render(inAccess(base + path));
const sent = route => write.mock.calls.filter(([path]) => path === api + '/' + route).map(([, init]) => init.data);
const changeName = async value => fireEvent.change(await name(), { target: { value } });
const review = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Review' }));
  return screen.findByRole('region', { name: 'Review the change' });
};

let fixture, policy;
beforeEach(() => {
  configure({ asyncUtilTimeout: 1500 });
  resetFixtures();
  fixture = actionFixture();
  policy = policyNow();
  policy.roleActions = ['nfc.tags.map'];
  read.mockImplementation(path => {
    if (path === api) return policy;
    if (path === api + '/catalog') {
      return { permissions: fixture.tree.permissions.map(row => ({ ...row, effects: ['read'] })) };
    }
    if (path === api + '/model') {
      const { index, policyRevision } = currentModel();
      return { ...fixture.model, policyRevision, counts: { ...fixture.model.counts, roles: index.roles.length },
        index: { ...fixture.model.index, roles: index.roles } };
    }
    if (path === api + '/permission-tree') return { ...fixture.tree, policyRevision: currentModel().policyRevision };
    return fixture.read(path);
  });
  const server = policyServer();
  write.mockImplementation(async (...args) => {
    const response = await server(...args);
    if (args[0].endsWith('/activate')) policy = policyNow();
    return response;
  });
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })));
  vi.stubGlobal('confirm', vi.fn(() => false));
});
afterEach(() => {
  configure({ asyncUtilTimeout: 15000 });
  cleanup();
  vi.unstubAllGlobals();
  read.mockReset();
  write.mockReset();
  resetFixtures();
  sessionStorage.clear();
});

const roleCells = name => [...screen.getByRole('link', { name }).closest('tr').children].map(cell => cell.textContent);

it.each(['/roles?q=tutor', '/role?q=tutor', '?kind=role&q=tutor', '/RoLeS?q=tutor'])('searches roles on %s and opens an unused role', async path => {
  open(path);
  const search = await screen.findByRole('searchbox', { name: 'Filter roles' });
  expect(search.value).toBe('tutor');
  const tutor = await within(screen.getByRole('table')).findByRole('link', { name: 'Tutor' });
  expect(tutor.closest('tr').textContent).toMatch(/Nobody/i);
  expect(screen.queryByRole('link', { name: 'Helper' })).toBeNull();
  fireEvent.click(tutor);
  expect(await screen.findByRole('button', { name: 'Edit' })).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Looking at' }).value).toBe('role:tutor');
  expect(read.mock.calls.filter(([path]) => path === api)).toHaveLength(1);
});

it.each([
  ['/roles?q=built+in', ['Owner', 'Administrator', 'Member']],
  ['?kind=role&q=custom', ['Helper', 'Tutor', 'Tag keeper', 'Reader', 'Coach', 'Older reader']],
])('keeps the old role-kind search on %s without another column', async (path, names) => {
  open(path);
  const table = await screen.findByRole('table');
  expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Role', 'People', 'Screens', 'Actions']);
  expect([...table.querySelectorAll('tbody th a')].map(link => link.textContent)).toEqual(names);
});

// The tree includes role-targeted grants. The policy expands only definitions.
function roleCountFixture() {
  const builtIns = ['owner', 'admin', 'member'];
  const rows = (group, serviceId, size, scope, roles, how = 'default') =>
    Array.from({ length: size }, (_, index) => ({
      id: serviceId + '.read.' + index, serviceId, group, scope, effects: ['read'], extra: 0, callerKinds: ['account'],
      roles: roles.map(id => ({ id, how })),
    }));
  const regular = rows('core', 'station', 33, 'household', ['owner', 'admin']);
  const restricted = rows('core', 'iam', 6, 'household', ['owner', 'admin']);
  for (const row of restricted) row.authority = 'admin';
  const own = rows('core', 'records', 1, 'person', builtIns, 'direct')[0];
  Object.assign(own, { label: 'Read my records', conditions: { relationship: 'subject', callerKinds: ['account'] } });
  const personal = rows('core', 'notes', 40, 'person', []);
  const other = rows('services', 'library', 230, 'household', ['owner', 'admin']);
  const ownerOnly = rows('services', 'vault', 2, 'household', ['owner']);
  const separate = [own, ...rows('services', 'profiles', 12, 'person', builtIns, 'direct')];
  const shared = fixture.tree.permissions.slice(0, 3);
  for (const row of shared) Object.assign(row, { roles: [], effects: ['read'] });
  shared[0].roles = [{ id: 'member', how: 'default' }];
  const declared = [...regular, ...restricted, own, ...personal, ...other, ...ownerOnly, ...separate.slice(1), ...shared];
  fixture.tree.permissions = declared;
  fixture.tree.groups[0].permissions = 80;
  fixture.tree.groups[1].permissions = 247;
  fixture.model.counts.permissions = declared.length;
  policy.roleActions = regular.map(row => row.id);
  for (const role of policy.roles) {
    role.direct = declared.filter(row => row.roles.some(source => source.id === role.id && source.how === 'default')).map(row => row.id);
    role.inherited = [];
  }
  // An overlapping named grant and a repeated role source must count just once.
  regular[0].roles = [{ id: 'owner', how: 'direct' }, { id: 'owner', how: 'direct' }, { id: 'admin', how: 'default' }];
  const original = read.getMockImplementation();
  read.mockImplementation(path => {
    if (path === api + '/catalog') return { permissions: declared };
    const result = original(path);
    const role = policy.roles.find(row => path === api + '/roles/' + row.id);
    if (!role || !builtIns.includes(role.id)) return result;
    const direct = [...separate.map(row => row.id), ...(role.id === 'owner' ? [regular[0].id] : [])];
    return { ...result, direct, selected: role.direct.filter(id => !direct.includes(id)), inherited: [], covers: { withheld: {} } };
  });
  return { own, regular };
}

it.each([true, false])('explains the group count once with wide layout %s', async wide => {
  roleCountFixture();
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: wide, addEventListener() {}, removeEventListener() {} })));
  open('/actions?group=core');
  const group = await screen.findByRole('button', { name: /^Station core/ });
  const summary = wide ? screen.getByRole('heading', { name: 'Station core' }).parentElement : group;
  expect(summary.textContent).toContain('Owner 40 of 80');
  expect(summary.textContent).toContain('Administrator 40 of 80');
  expect(summary.textContent).toContain('Member 1 of 80');
  expect(screen.queryAllByText('Role counts include separate grants.')).toHaveLength(1);
  expect(read.mock.calls.some(([path]) => path === api || path.startsWith(api + '/roles/'))).toBe(false);
  fireEvent.change(screen.getByRole('searchbox', { name: /Find an action/ }), { target: { value: 'Read my records' } });
  expect(screen.getAllByText('Role counts include separate grants.')).toHaveLength(1);
  expect(screen.getByText(/Member 1 of 1/)).toBeTruthy();
  pick('person:lee');
  expect(screen.queryByText('Role counts include separate grants.')).toBeNull();
});

it('explains the role definition count in All roles even when separate grants are available', async () => {
  roleCountFixture();
  open('/roles');
  const table = await screen.findByRole('table');
  expect(roleCells('Member')[3]).toBe('1');
  expect(roleCells('Owner')[3]).toBe('271');
  const note = within(table.parentElement).getByText('The Actions column counts what the role definition gives.');
  expect(screen.getAllByText(note.textContent)).toHaveLength(1);
  expect(note.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('distinguishes a separate grant when opening its action from the saved role', async () => {
  const { own } = roleCountFixture();
  open('/role/member');
  const saved = within(await screen.findByRole('region', { name: 'Gives 1 of 327 actions' }));
  fireEvent.click(saved.getByRole('link', { name: own.id }));
  const action = await screen.findByRole('button', { name: /^Read my records/ });
  const detail = within(action.closest('.access-map__item'));
  expect(within(action).getByText('Separate grant')).toBeTruthy();
  expect(within(action).queryByText('In this role')).toBeNull();
  expect(detail.getByRole('link', { name: 'Member' }).closest('div').textContent).toContain('Separate grant');
  expect(detail.getByText(/The person themselves/)).toBeTruthy();
  expect(detail.queryByText('Named directly')).toBeNull();
});

it('qualifies a direct source when the map has no role definition', async () => {
  roleCountFixture();
  open('/actions?q=Read+my+records');
  const action = await screen.findByRole('button', { name: /^Read my records/ });
  fireEvent.click(action);
  const detail = within(action.closest('.access-map__item'));
  expect(detail.getByRole('link', { name: 'Member' }).closest('div').textContent).toContain('By name or separate grant');
  expect(detail.queryByText('Named directly')).toBeNull();
});

it('keeps the saved definition separate from role-targeted grants including overlap', async () => {
  const { own, regular } = roleCountFixture();
  open('/roles');
  const owner = await screen.findByRole('link', { name: 'Owner' });
  expect(roleCells('Owner')[3]).toBe('271');
  expect(roleCells('Administrator')[3]).toBe('269');
  expect(roleCells('Member')[3]).toBe('1');
  fireEvent.click(owner);
  const saved = within(await screen.findByRole('region', { name: 'Gives 271 of 327 actions' }));
  const extra = saved.getByRole('link', { name: own.id }).closest('p');
  expect(extra.textContent).toContain('Separate grants outside this role’s definition');
  expect(within(extra).getAllByRole('link')).toHaveLength(13);
  expect(within(extra).queryByRole('link', { name: regular[0].id })).toBeNull();
  expect(new URL(saved.getByRole('link', { name: own.id }).href).searchParams.get('permission')).toBe(own.id);
  expect(saved.getByRole('button', { name: /^Station core/ }).parentElement.textContent).toContain('39');
  expect(saved.queryByText('Actions chosen one by one')).toBeNull();
  expect(saved.queryByText('Named directly')).toBeNull();
  expect(saved.getByRole('button', { name: /^Station core/ }).parentElement.textContent).toContain('through its defaults');
  pick('role:member');
  const member = within(await screen.findByRole('region', { name: 'Gives 1 of 327 actions' }));
  expect(member.queryByRole('button', { name: /^Station core/ })).toBeNull();
  expect(member.queryByText('Actions chosen one by one')).toBeNull();
  expect(member.getByRole('link', { name: own.id })).toBeTruthy();
});

it('explains the draft choices separately from the full count and keeps them stable under a filter', async () => {
  const { own, regular } = roleCountFixture();
  open('/roles/new');
  await screen.findByText('Gives 0 of 327 actions');
  const branch = await screen.findByRole('checkbox', { name: 'Everything in Station core' });
  const row = branch.closest('.access-tree__row');
  expect(row.textContent).toContain('0 of 33 actions held');
  expect(screen.getByText('Branch counts cover actions in this picker. A branch tick includes future actions.')).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: own.id })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Filter actions' }), { target: { value: regular[0].id } });
  expect(branch.disabled).toBe(true);
  expect(row.textContent).toContain('0 of 33 actions held');
  fireEvent.click(screen.getByRole('checkbox', { name: regular[0].id }));
  expect(row.textContent).toContain('1 of 33 actions held');
  expect(screen.getByText('Gives 1 of 327 actions')).toBeTruthy();
});

it('leaves the draft count unknown when a catalog action disagrees on effects', async () => {
  const { regular } = roleCountFixture();
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/catalog'
    ? { permissions: fixture.tree.permissions.map(row => row === regular[0] ? { ...row, effects: ['write'] } : row) }
    : original(path));
  open('/roles/new');
  await screen.findByText('Action count unavailable');
  const branch = await screen.findByRole('checkbox', { name: 'Everything in Station core' });
  expect(branch.closest('.access-tree__row').textContent).toContain('Unknown');
  expect(screen.queryByText(/0 of 33/)).toBeNull();
});

it('omits the grant explanation for a group with missing role evidence', async () => {
  const { own } = roleCountFixture();
  own.roles = null;
  open('/actions?group=core');
  const summary = (await screen.findByRole('heading', { name: 'Station core' })).parentElement;
  expect(summary.textContent).toContain('Role information unavailable');
  expect(summary.textContent).not.toMatch(/of 80|separate grants/);
});

it('does not infer separate grants from stale role definitions', async () => {
  const { own } = roleCountFixture();
  policy.revision -= 1;
  open('/actions?who=role%3Amember&permission=' + own.id);
  await screen.findByRole('button', { name: 'Retry' });
  expect(screen.queryByText('Separate grant')).toBeNull();
  expect(screen.queryByText(/Gives .* actions/)).toBeNull();
  expect(screen.queryByText('Separate grants outside this role’s definition')).toBeNull();
});

it('shows just one table and a compact role filter for eight roles, including unused and built-in roles', async () => {
  const original = read.getMockImplementation();
  read.mockImplementation(path => {
    const result = original(path);
    if (path === api + '/model') {
      result.index.roles.pop();
      result.counts.roles -= 1;
    }
    return result;
  });
  policy.roles.pop();
  open('/roles');
  const table = await screen.findByRole('table');
  expect(screen.getByRole('combobox', { name: 'Looking at' }).value).toBe('roles');
  const heading = screen.getByRole('heading', { level: 1, name: 'Actions' });
  expect(within(heading.parentElement).getByText('All roles')).toBeTruthy();
  expect(screen.getAllByRole('table')).toEqual([table]);
  expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Role', 'People', 'Screens', 'Actions']);
  expect(within(table).getAllByRole('rowheader')).toHaveLength(8);
  expect(screen.queryByRole('complementary', { name: 'About roles' })).toBeNull();
  expect(screen.queryByRole('navigation', { name: 'Groups' })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Show' })).toBeNull();
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Edit Member' })).toBeNull();
  expect(screen.getByRole('link', { name: 'Edit Tutor' })).toBeTruthy();
  expect(read.mock.calls.some(([path]) => path.startsWith(api + '/roles/'))).toBe(false);
  fireEvent.click(button('Filter roles'));
  const search = screen.getByRole('searchbox', { name: 'Filter roles' });
  expect(document.activeElement).toBe(search);
  fireEvent.change(search, { target: { value: 'tag-keeper' } });
  expect(within(table).getAllByRole('rowheader')).toHaveLength(1);
  expect(screen.getByRole('link', { name: 'Tag keeper' })).toBeTruthy();
});

it('retains the map search and branch alongside a separate role filter, including the give shortcut', async () => {
  for (const row of fixture.tree.permissions) row.effects = ['read'];
  open('/actions?who=roles&roleQuery=tu&q=tag&at=services%2Fnfc.tags&group=services');
  const tutor = await screen.findByRole('link', { name: 'Tutor' });
  expect(screen.getByRole('searchbox', { name: 'Filter roles' }).value).toBe('tu');
  expect(screen.queryByRole('searchbox', { name: /Find an action/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Map a tag/ })).toBeNull();
  const give = screen.getByRole('link', { name: 'New role with this' });
  expect(new URL(give.href).searchParams.get('give')).toBe('nfc.tags');
  const params = new URL(tutor.href).searchParams;
  expect(params.get('q')).toBe('tag');
  expect(params.get('at')).toBe('services/nfc.tags');
  expect(params.get('group')).toBe('services');
  fireEvent.click(tutor);
  expect(await screen.findByRole('button', { name: /^Map a tag/ })).toBeTruthy();
  expect(screen.getByRole('searchbox', { name: /Find an action/ }).value).toBe('tag');
  expect(screen.getByRole('combobox', { name: 'Looking at' }).value).toBe('role:tutor');
});

it('uses the same keyboard cursor, sort and filter shortcuts on the role table', async () => {
  open('/roles');
  const table = await screen.findByRole('table');
  const links = () => [...table.querySelectorAll('tbody th a')];
  links()[0].focus();
  fireEvent.keyDown(links()[0], { key: 'End' });
  expect(document.activeElement).toBe(links().at(-1));
  fireEvent.keyDown(links().at(-1), { key: 'ArrowUp' });
  expect(document.activeElement).toBe(links().at(-2));
  fireEvent.keyDown(links().at(-2), { key: 'Home' });
  expect(document.activeElement).toBe(links()[0]);
  const sort = within(table).getByRole('button', { name: 'Sort by actions' });
  fireEvent.click(sort);
  expect(sort.closest('th').getAttribute('aria-sort')).toBe('ascending');
  fireEvent.click(sort);
  expect(sort.closest('th').getAttribute('aria-sort')).toBe('descending');
  fireEvent.click(sort);
  expect(sort.closest('th').getAttribute('aria-sort')).toBe('none');
  fireEvent.keyDown(document.body, { key: '/' });
  const filter = screen.getByRole('searchbox', { name: 'Filter roles' });
  expect(document.activeElement).toBe(filter);
  fireEvent.change(filter, { target: { value: 'nonexistent' } });
  expect(screen.getByText('Nothing matches.')).toBeTruthy();
  fireEvent.change(filter, { target: { value: '' } });
  expect(screen.getAllByRole('rowheader')).toHaveLength(9);
});

it('treats missing person and screen counts as unknown, even with a policy that has no assignments for that role', async () => {
  const original = read.getMockImplementation();
  read.mockImplementation(path => {
    const result = original(path);
    if (path === api + '/model') {
      const tutor = result.index.roles.find(role => role.id === 'tutor');
      delete tutor.peopleCount;
      delete tutor.screenCount;
    }
    return result;
  });
  open('/roles');
  await screen.findByRole('table');
  expect(roleCells('Tutor').slice(1, 3)).toEqual(['Unknown', 'Unknown']);
  expect(screen.getByRole('link', { name: 'Tutor' }).closest('tr').querySelector('.access-index__needs')).toBeNull();
});

it('shows group assignments and preserves unknown or screen-only holdings in All roles', async () => {
  seedGroups();
  policy = policyNow();
  const original = read.getMockImplementation();
  read.mockImplementation(path => {
    const result = original(path);
    if (path === api + '/model') {
      const roles = result.index.roles;
      roles.find(row => row.id === 'reader').peopleCount = 2;
      roles.find(row => row.id === 'coach').peopleCount = null;
      roles.find(row => row.id === 'tag-keeper').screenCount = null;
      roles.find(row => row.id === 'tutor').screenCount = 1;
    }
    return result;
  });
  open('/roles');
  const table = await screen.findByRole('table');
  expect(roleCells('Reader')[1]).toBe('2 people');
  expect(roleCells('Tutor').slice(1, 3)).toEqual(['nobody', '1']);
  expect(roleCells('Coach')[1]).toBe('Unknown');
  expect(roleCells('Tag keeper')[2]).toBe('Unknown');
  expect([...table.querySelectorAll('td.access-index__needs')].map(cell => cell.closest('tr').querySelector('a').textContent)).toEqual(['Older reader']);
  expect(screen.getByRole('link', { name: 'Edit Helper' }).getAttribute('href')).toBe('/admin/access/actions?who=role%3Ahelper&edit=1');
  expect(screen.queryByRole('link', { name: 'Edit Member' })).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'Reader' }));
  const group = await screen.findByRole('link', { name: /Weekend helpers/ });
  expect(group.getAttribute('href')).toBe('/admin/access/group/policy.weekend-helpers');
});

it('keeps a missing roster unknown until the server returns the list on Retry', async () => {
  const original = read.getMockImplementation();
  read.mockImplementation(path => {
    const result = original(path);
    if (path === api + '/model') {
      delete result.index.roles;
      result.counts.roles = null;
    }
    return result;
  });
  open('/roles');
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.queryByText('None')).toBeNull();
  read.mockImplementation(original);
  fireEvent.click(retry);
  expect(await screen.findByRole('link', { name: 'Tutor' })).toBeTruthy();
});

it.each([null, { id: 21 }])('rejects a malformed role roster item %j before sorting the picker and recovers on Retry', async item => {
  const original = read.getMockImplementation();
  read.mockImplementation(path => {
    const result = original(path);
    if (path === api + '/model') result.index.roles[4] = item;
    return result;
  });
  open('/roles');
  const retry = await screen.findByRole('button', { name: 'Retry' });
  const picker = screen.getByRole('combobox', { name: 'Looking at' });
  expect(picker.value).toBe('roles');
  expect(within(picker).queryByRole('option', { name: 'Helper' })).toBeNull();
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('Role information unavailable');
  read.mockImplementation(original);
  fireEvent.click(retry);
  expect(await screen.findByRole('link', { name: 'Tutor' })).toBeTruthy();
  expect(within(screen.getByRole('combobox', { name: 'Looking at' })).getByRole('option', { name: 'Helper' })).toBeTruthy();
});

it('does not show stale saved counts on a mismatched role list read', async () => {
  policy = { ...policy, revision: 3 };
  open('/roles');
  await waitFor(() => expect(read.mock.calls.filter(([path]) => path === api)).toHaveLength(2));
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.queryByRole('table')).toBeNull();
  expect(document.body.textContent).not.toContain('Tutor');
  policy = { ...policy, revision: 4 };
  fireEvent.click(retry);
  expect(await screen.findByRole('link', { name: 'Tutor' }, { timeout: 3500 })).toBeTruthy();
});

it('opens All roles from the map while retaining the Looking at selector', async () => {
  open('/actions');
  const link = await screen.findByRole('link', { name: 'All roles' });
  expect(screen.getByRole('combobox', { name: 'Looking at' }).value).toBe('everyone');
  fireEvent.click(link);
  expect(await screen.findByRole('table')).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Looking at' }).value).toBe('roles');
  expect(screen.getByRole('heading', { name: 'Actions', level: 1 })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'All roles' })).toBeNull();
});

it('keeps a role detail available with an unknown count when policy inspection omits roles', async () => {
  policy = { householdId: 'home', revision: 4, mode: 'warn', canChange: false, catalogAvailable: false };
  open('/role/tutor');
  expect(await screen.findByRole('heading', { name: 'Action count unavailable' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  expect(read.mock.calls.filter(([path]) => path === api + '/roles/tutor')).toHaveLength(1);
  expect(read.mock.calls.filter(([path]) => path === api)).toHaveLength(1);
});

it('does not open Edit for a role excluded by the policy on its direct address', async () => {
  policy.roles.find(role => role.id === 'tutor').canChange = false;
  open('/role/tutor?edit=1');
  await screen.findByRole('heading', { name: 'Tutor' });
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  expect(read.mock.calls.filter(([path]) => path === api + '/catalog')).toHaveLength(0);
});

it('does not open a new draft from a read-only address', async () => {
  policy.canChange = false;
  policy.roleActions = [];
  open('/roles/new');
  expect(await screen.findByText('This sign-in can read the access policy and cannot change it.')).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  expect(read.mock.calls.filter(([path]) => path === api + '/catalog')).toHaveLength(0);
});

it('preserves a built-in default under an overlapping grant in the role and the linked action', async () => {
  const action = 'nfc.tags.map';
  const role = policy.roles.find(row => row.id === 'owner');
  Object.assign(role, { direct: [action], inherited: [], futureActions: [action], covered: [] });
  fixture.tree.permissions[0].roles = [{ id: 'owner', how: 'direct' }];
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/roles/owner'
    ? { ...original(path), direct: [action], selected: [], inherited: [] }
    : original(path));
  open('/role/owner');
  const saved = within(await screen.findByRole('region', { name: 'Gives 1 of 6 actions' }));
  expect(saved.queryByText('Actions chosen one by one')).toBeNull();
  expect(saved.queryByText('Named directly')).toBeNull();
  expect(saved.getByText('through its defaults')).toBeTruthy();
  const link = saved.getByRole('link', { name: action });
  fireEvent.click(link);
  const row = await screen.findByRole('button', { name: /^Map a tag/ });
  const detail = within(row.closest('.access-map__item'));
  expect(detail.getByRole('link', { name: 'Owner' }).closest('div').textContent).toContain('a default of this role');
});

it('keeps an unverified direct grant unknown when expansion evidence is missing', async () => {
  const action = 'nfc.tags.map';
  const role = policy.roles.find(row => row.id === 'tutor');
  delete role.inherited;
  role.direct = [action];
  role.definition.direct = [];
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/roles/tutor'
    ? { ...original(path), direct: [action], selected: [], inherited: [] }
    : original(path));
  open('/role/tutor');
  const saved = within(await screen.findByRole('region', { name: 'Action count unavailable' }));
  expect(saved.getByRole('link', { name: action })).toBeTruthy();
  expect(saved.queryByText('Actions chosen one by one')).toBeNull();
  expect(saved.queryByText('Named directly')).toBeNull();
  expect(saved.getByText('Source unknown')).toBeTruthy();
});

it('shows only the matching patterns from the policy for overlapping reads and writes', async () => {
  const role = policy.roles.find(row => row.id === 'tutor');
  const writeAction = 'nfc.tags.map';
  const readAction = 'nfc.tags.read';
  const path = ['tutor'];
  const narrow = { pattern: 'nfc.tags.*', effects: ['read'] };
  role.definition = { ...role.definition, direct: [], patterns: ['nfc.*', narrow] };
  Object.assign(role, {
    direct: [writeAction, readAction], inherited: [],
    covered: [
      { action: writeAction, path, pattern: 'nfc.*', wide: true },
      { action: readAction, path, pattern: 'nfc.*', wide: true },
      { action: readAction, path, pattern: 'nfc.tags.* (read)', wide: true },
    ],
    future: [{ path, pattern: 'nfc.*' }, { path, ...narrow }],
  });
  for (const row of fixture.tree.permissions) row.effects = [row.id === readAction ? 'read' : 'write'];
  const original = read.getMockImplementation();
  read.mockImplementation(url => url === api + '/roles/tutor' ? {
    ...original(url), direct: [writeAction], selected: [readAction], inherited: [],
    patterns: [
      { pattern: 'nfc.*', label: 'nfc.*', from: 'tutor', inherited: false },
      { ...narrow, label: 'nfc.tags.* (read)', from: 'tutor', inherited: false },
    ],
  } : original(url));
  open('/role/tutor');
  await screen.findByRole('heading', { name: 'Gives 2 of 6 actions' });
  const reason = id => screen.getByRole('link', { name: id }).closest('li').querySelector('.access-tree__through').textContent;
  expect(reason(writeAction)).toBe('through nfc.*');
  expect(reason(readAction)).toBe('through nfc.*, nfc.tags.* (read)');
  expect(screen.queryByText('Actions chosen one by one')).toBeNull();
  expect(screen.queryByText('Named directly')).toBeNull();
  expect(read.mock.calls.filter(([url]) => url === api + '/catalog')).toHaveLength(0);
  fixture.tree.permissions[0].roles.push({ id: 'tutor', how: 'direct' });
  fireEvent.click(screen.getByRole('link', { name: writeAction }));
  const row = await screen.findByRole('button', { name: /^Map a tag/ });
  const detail = within(row.closest('.access-map__item'));
  expect(detail.getByRole('link', { name: 'Tutor' }).closest('div').textContent).toContain('nfc.*');
});

it('leaves an unreported pattern unidentified when only the action is known', async () => {
  const role = policy.roles.find(row => row.id === 'tutor');
  role.direct = ['nfc.tags.map'];
  role.inherited = [];
  role.covered = [];
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/roles/tutor' ? {
    ...original(path), selected: role.direct, direct: [], patterns: [
      { pattern: 'nfc.tags.*', label: 'nfc.tags.* (read)', effects: ['read'], from: 'tutor', inherited: false },
    ],
  } : original(path));
  open('/role/tutor');
  const group = await screen.findByRole('button', { name: 'Shared services' });
  expect(group.closest('li').textContent).toContain('through a pattern');
  expect(group.closest('li').textContent).not.toContain('nfc.tags.* (read)');
});

it('describes the actions in the policy count separately from older grants and patterns', async () => {
  const role = policy.roles.find(row => row.id === 'owner');
  role.direct = ['nfc.tags.map', 'nfc.tags.read'];
  role.inherited = [];
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/roles/owner' ? {
    ...original(path), direct: ['nfc.tags.map', 'archive.read', 'archive.write', 'nfc.tags.remove'], selected: ['nfc.tags.read'],
    inherited: [], patterns: [{ pattern: '*', label: '*', from: 'owner', inherited: false }],
    covers: { total: 5, withheld: { personal: 1 } },
  } : original(path));
  open('/roles');
  const link = await screen.findByRole('link', { name: 'Owner' });
  expect(roleCells('Owner')[3]).toBe('2');
  fireEvent.click(link);
  const gives = within(await screen.findByRole('region', { name: 'Gives 2 of 6 actions' }));
  expect(gives.queryByText(/\d+ actions? by name/)).toBeNull();
  expect(gives.queryByText('Actions chosen one by one')).toBeNull();
  expect(gives.queryByText('Named directly')).toBeNull();
  expect(gives.getByText('*', { selector: '.access-through__value .access__id' })).toBeTruthy();
  expect(gives.getByText(/a person’s own records/)).toBeTruthy();
  expect(gives.getByText(/Not in the action list/).textContent).toContain('archive.read');
  expect(gives.getByText(/Not in the action list/).textContent).toContain('archive.write');
  expect(gives.getByText('A role alone isn’t enough. Each action can have other requirements.')).toBeTruthy();
  expect(gives.getByRole('link', { name: 'nfc.tags.map' })).toBeTruthy();
  expect(gives.getByRole('link', { name: 'nfc.tags.read' })).toBeTruthy();
  const extra = gives.getByRole('link', { name: 'nfc.tags.remove' });
  expect(extra.closest('p').textContent).toContain('Separate grants outside this role’s definition');
  // The action list below has the same groups: this answer to why waits folded.
  const why = gives.getByText('Why this role gives each action').closest('details');
  expect(why.open).toBe(false);
  expect(why.contains(extra)).toBe(true);
  expect(new URL(extra.href).searchParams.get('permission')).toBe('nfc.tags.remove');
  expect(screen.getAllByText(/^built in$/i)).toHaveLength(1);
  expect(screen.getByText(/Nothing is stored for it/)).toBeTruthy();
  expect(read.mock.calls.filter(([path]) => path.startsWith(api + '/roles/')).map(([path]) => path)).toEqual([api + '/roles/owner']);
  expect(read.mock.calls.filter(([path]) => path === api + '/permission-tree')).toHaveLength(1);
});

function inheritanceFixture() {
  const named = 'nfc.tags.map';
  const automatic = 'nfc.tags.read';
  const sources = ['older-reader', 'coach'];
  const define = (id, parents, direct, inherited, patterns = []) => {
    const role = policy.roles.find(row => row.id === id);
    role.definition = { id, name: role.name, parents, direct, patterns };
    Object.assign(role, { parents, direct, inherited });
  };
  define('reader', [], [named, automatic], []);
  for (const id of sources) define(id, ['reader'], [], [named, automatic].map(action => ({ action, path: [id, 'reader'] })));
  const inherited = [named, automatic].flatMap(action => sources.map(parent => ({ action, path: ['tutor', parent, 'reader'] })));
  define('tutor', sources, [named], inherited);
  policy.roleActions = [named, automatic, 'nfc.tags.remove'];
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/roles/tutor' ? {
    ...original(path), parents: sources, direct: [named], selected: [], patterns: [],
    inherited: inherited.map(({ action }) => ({ id: action, from: 'reader' })),
  } : original(path));
  return { named, automatic, inherited };
}

function expectPaths(id, own) {
  const row = screen.getByRole('link', { name: id }).closest('li');
  const reason = row.querySelector('.access-tree__through');
  expect(reason.textContent).toBe((own ? 'Named directly. ' : '') + 'From Reader via Older reader. From Reader via Coach.');
  expect([...reason.querySelectorAll('a')].map(link => link.getAttribute('href'))).toEqual(
    ['reader', 'older-reader', 'reader', 'coach'].map(role => base + '/role/' + role));
  expect(within(reason).getAllByRole('link', { name: 'Reader' })).toHaveLength(2);
}

it('shows every inherited path and direct overlap once per action in saved and editing states', async () => {
  const { named, automatic } = inheritanceFixture();
  open('/role/tutor');
  await screen.findByRole('heading', { name: 'Gives 2 of 6 actions' });
  const check = () => {
    expectPaths(named, true);
    expectPaths(automatic, false);
    expect(screen.getByRole('heading', { name: 'Gives 2 of 6 actions' })).toBeTruthy();
    expect(read.mock.calls.filter(([path]) => path.startsWith(api + '/roles/')).map(([path]) => path)).toEqual([api + '/roles/tutor']);
    expect(read.mock.calls.filter(([path]) => path === api)).toHaveLength(1);
  };
  check();
  fireEvent.click(button('Edit'));
  await screen.findByRole('checkbox', { name: automatic });
  check();
  expect(screen.getByRole('checkbox', { name: named }).disabled).toBe(false);
  expect(screen.getByRole('checkbox', { name: automatic }).disabled).toBe(true);
  expect(read.mock.calls.filter(([path]) => path === api + '/catalog')).toHaveLength(1);
});

it('retains inheritance paths when a direct grant overlaps an inherited action', async () => {
  const { named, automatic } = inheritanceFixture();
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/roles/tutor'
    ? { ...original(path), direct: [named, automatic] }
    : original(path));
  fixture.tree.permissions[1].roles.push({ id: 'tutor', how: 'direct' });
  open('/role/tutor');
  await screen.findByRole('heading', { name: 'Gives 2 of 6 actions' });
  expectPaths(named, true);
  expectPaths(automatic, false);
  fireEvent.click(screen.getByRole('link', { name: automatic }));
  const row = await screen.findByRole('button', { name: /^See what a tag does/ });
  const detail = within(row.closest('.access-map__item'));
  const source = detail.getByRole('link', { name: 'Tutor' }).closest('div');
  expect(source.textContent).toContain('From Reader via Older reader');
  expect(source.textContent).toContain('From Reader via Coach');
});

it('uses only the reported source when an intermediate inheritance path is missing', async () => {
  const { automatic, inherited } = inheritanceFixture();
  for (const entry of inherited) if (entry.action === automatic) delete entry.path;
  open('/role/tutor');
  const row = (await screen.findByRole('link', { name: automatic })).closest('li');
  expect(row.querySelector('.access-tree__through').textContent).toBe('From Reader.');
  expect(within(row).getByRole('link', { name: 'Reader' }).getAttribute('href')).toBe(base + '/role/reader');
});

it('distinguishes a selected parent from an unknown origin when its inheritance path is absent', async () => {
  const { automatic } = inheritanceFixture();
  const parent = policy.roles.find(role => role.id === 'older-reader');
  delete parent.inherited.find(row => row.action === automatic).path;
  open('/role/tutor?edit=1');
  const checkbox = await screen.findByRole('checkbox', { name: automatic });
  const reason = checkbox.closest('li').querySelector('.access-tree__through');
  expect(reason.textContent).toBe('Via Older reader (origin unknown). From Reader via Coach.');
  expect(within(reason).getByRole('link', { name: 'Older reader' }).getAttribute('href')).toBe(base + '/role/older-reader');
  expect(checkbox.disabled).toBe(true);
  expect(screen.getByRole('heading', { name: 'Gives 2 of 6 actions' })).toBeTruthy();
});

function inheritedFutureFixture(pattern = { pattern: 'archive.*', effects: ['read'] }, detailLabel = 'archive.* (read)') {
  const { automatic } = inheritanceFixture();
  const role = id => policy.roles.find(row => row.id === id);
  role('reader').definition.patterns = [pattern];
  role('reader').future = [{ ...pattern, path: ['reader'] }];
  for (const id of ['older-reader', 'coach']) role(id).future = [{ ...pattern, path: [id, 'reader'] }];
  role('tutor').future = ['older-reader', 'coach'].map(id => ({ ...pattern, path: ['tutor', id, 'reader'] }));
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/roles/tutor' ? {
    ...original(path), patterns: detailLabel ? [{ ...pattern, label: detailLabel, from: 'reader', inherited: true }] : [],
  } : original(path));
  return automatic;
}

function checkInheritedFuture(label = 'archive.* (read)', wording = 'including future matching actions') {
  const holds = within(screen.getByRole('group', { name: 'What it includes' }));
  const row = holds.getByText(label).closest('li');
  expect(row.querySelector('.access-through__state').textContent).toBe(wording);
  expect(row.textContent).toContain('From Reader via Older reader. From Reader via Coach.');
  expect([...row.querySelectorAll('a')].map(link => link.getAttribute('href'))).toEqual(
    ['reader', 'older-reader', 'reader', 'coach'].map(role => base + '/role/' + role));
  expect(within(row).queryByRole('button')).toBeNull();
  expect(within(row).queryByRole('checkbox')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Gives 2 of 6 actions' })).toBeTruthy();
  expect(read.mock.calls.filter(([path]) => path === api)).toHaveLength(1);
  expect(read.mock.calls.filter(([path]) => path.startsWith(api + '/roles/')).map(([path]) => path)).toEqual([api + '/roles/tutor']);
}

it('traces a future-only reads wildcard through both parents before and during editing', async () => {
  const automatic = inheritedFutureFixture();
  open('/role/tutor');
  await screen.findByRole('heading', { name: 'Gives 2 of 6 actions' });
  checkInheritedFuture();
  fireEvent.click(button('Edit'));
  await screen.findByRole('checkbox', { name: automatic });
  checkInheritedFuture();
  expect(read.mock.calls.filter(([path]) => path === api + '/catalog')).toHaveLength(1);
});

it.each([
  [{ pattern: '*' }, '*', 'everything a role can hold, and whatever is declared later'],
  [{ pattern: '*', effects: ['read'] }, '* (read)', 'including future matching actions'],
  [{ pattern: '*', ordinary: true }, '* (ordinary only)', 'including future matching actions'],
  [{ pattern: '*', effects: ['read'], ordinary: true }, '* (read; ordinary only)', 'including future matching actions'],
])('describes the inherited root wildcard %s in saved and editing views', async (pattern, label, wording) => {
  // The policy alone carries the future pattern and its two inheritance paths.
  const automatic = inheritedFutureFixture(pattern, null);
  open('/role/tutor');
  await screen.findByRole('heading', { name: 'Gives 2 of 6 actions' });
  checkInheritedFuture(label, wording);
  fireEvent.click(button('Edit'));
  await screen.findByRole('checkbox', { name: automatic });
  checkInheritedFuture(label, wording);
  expect(read.mock.calls.filter(([path]) => path === api + '/catalog')).toHaveLength(1);
});

it('keeps inherited future paths visible to a read-only viewer without edit controls', async () => {
  inheritedFutureFixture();
  policy.canChange = false;
  policy.roleActions = [];
  for (const role of policy.roles) role.canChange = false;
  open('/roles');
  const link = await screen.findByRole('link', { name: 'Tutor' });
  expect(roleCells('Tutor')[3]).toBe('2');
  expect(screen.queryByRole('link', { name: 'New role' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'New role' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Edit Tutor' })).toBeNull();
  fireEvent.click(link);
  await screen.findByRole('heading', { name: 'Gives 2 of 6 actions' });
  checkInheritedFuture();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Duplicate' })).toBeNull();
  expect(read.mock.calls.filter(([path]) => path === api + '/catalog')).toHaveLength(0);
});

it('keeps a malformed inheritance summary unknown and uses only the reported source', async () => {
  const { automatic } = inheritanceFixture();
  policy.roles.find(role => role.id === 'tutor').inherited = {};
  policy.roles.find(role => role.id === 'coach').name = '';
  open('/role/tutor');
  expect(await screen.findByRole('heading', { name: 'Action count unavailable' })).toBeTruthy();
  const parents = within(screen.getByRole('region', { name: 'Made of' }));
  expect(parents.getByRole('link', { name: 'Older reader' }).getAttribute('href')).toBe(base + '/role/older-reader');
  expect(parents.getByRole('link', { name: 'coach' }).getAttribute('href')).toBe(base + '/role/coach');
  const row = screen.getByRole('link', { name: automatic }).closest('li');
  expect(row.querySelector('.access-tree__through').textContent).toBe('From Reader.');
});

it('names direct grants completely on a collapsed Actions branch', async () => {
  const role = policy.roles.find(row => row.id === 'tutor');
  role.direct = role.definition.direct = ['nfc.tags.map', 'nfc.tags.read'];
  role.inherited = [];
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/roles/tutor' ? { ...original(path), direct: role.direct } : original(path));
  open('/role/tutor');
  const group = await screen.findByRole('button', { name: 'Shared services' });
  fireEvent.click(group);
  expect(group.closest('li').textContent).toContain('Named directly');
  expect(group.closest('li').textContent).not.toContain('through named');
});

it('counts the server expansion once per declared action, including parents and patterns, on the table and the role', async () => {
  const tutor = policy.roles.find(role => role.id === 'tutor');
  Object.assign(tutor, { direct: ['nfc.tags.map', 'nfc.tags.map', 'old.id'], inherited: [
    { action: 'nfc.tags.read', path: ['tutor', 'reader'] }, { action: 'nfc.tags.map', path: ['tutor', 'reader'] },
  ] });
  const coach = policy.roles.find(role => role.id === 'coach');
  coach.direct = ['nfc.tags.read', 'nfc.tags.remove'];
  delete policy.roles.find(role => role.id === 'helper').inherited;
  open('/roles');
  const link = await screen.findByRole('link', { name: 'Tutor' });
  expect(roleCells('Tutor')[3]).toBe('2');
  expect(roleCells('Coach')[3]).toBe('2');
  expect(roleCells('Helper')[3]).toBe('Unknown');
  expect(read.mock.calls.some(([path]) => path.startsWith(api + '/roles/'))).toBe(false);
  fireEvent.click(link);
  expect(await screen.findByText('Gives 2 of 6 actions')).toBeTruthy();
  expect(screen.queryByText(/Gives 2 permissions/)).toBeNull();
  expect(read.mock.calls.filter(([path]) => path.startsWith(api + '/roles/')).map(([path]) => path)).toEqual([api + '/roles/tutor']);
  pick('role:helper');
  expect(await screen.findByText('Action count unavailable')).toBeTruthy();
});

function mixedCatalog(omit = []) {
  const { permissions, groups } = fixture.tree;
  for (const row of permissions) row.effects = ['read'];
  const listed = permissions.filter(row => !omit.includes(row.id));
  const excluded = [
    { id: 'station.inspect', scope: 'system', effects: ['read'] },
    ...['impersonate', 'inject', 'clock', 'provision'].map(effect => ({
      id: 'station.' + effect, scope: 'household', effects: ['read', effect],
    })),
  ];
  const core = groups.find(group => group.id === 'core');
  for (const row of excluded) {
    permissions.push({ ...row, serviceId: 'station', group: core.id, roles: [], extra: 0 });
  }
  core.permissions += excluded.length;
  fixture.model.counts.permissions = permissions.length;
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/catalog'
    ? { permissions: listed }
    : original(path));
  return permissions.length;
}

it('rejects an extra household action from a service without a catalog size', async () => {
  const original = read.getMockImplementation();
  read.mockImplementation(path => {
    const result = original(path);
    if (path === api + '/catalog') result.permissions.push({ id: 'archive.read', scope: 'household', effects: ['read'] });
    return result;
  });
  open('/roles/new');
  await screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
});

it('counts a new draft against the full tree when the household catalog omits system and special actions', async () => {
  const total = mixedCatalog();
  open('/roles/new');
  expect(await screen.findByText(`Gives 0 of ${total} actions`)).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Map a tag on a phone' }));
  expect(screen.getByText(`Gives 1 of ${total} actions`)).toBeTruthy();
  expect(read.mock.calls.filter(([path]) => path === api + '/catalog')).toHaveLength(1);
});

it.each([
  ['household action', 'nfc.tags.read', { scope: 'household', effects: ['read'] }],
  ['person action', 'notes.receive', { scope: 'person', effects: ['read'] }],
  ['action without a scope', 'nfc.tags.read', { scope: undefined, effects: ['clock'] }],
  ['action without effects', 'nfc.tags.read', { scope: 'system', effects: undefined }],
])('keeps the draft count unknown for a missing %s', async (_label, id, metadata) => {
  mixedCatalog([id]);
  Object.assign(fixture.tree.permissions.find(row => row.id === id), metadata);
  open('/roles/new');
  await screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
});

it('keeps the draft count unknown when the selected parent has no inherited summary', async () => {
  const total = mixedCatalog();
  delete policy.roles.find(role => role.id === 'reader').inherited;
  open('/roles/new');
  expect(await screen.findByText(`Gives 0 of ${total} actions`)).toBeTruthy();
  fireEvent.click(screen.getByRole('textbox', { name: 'Parent roles' }));
  fireEvent.click(within(screen.getByRole('listbox', { hidden: true })).getByRole('option', { name: 'Reader', hidden: true }));
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
});

function scopedCatalog(catalogVersion = 'mounted') {
  const { permissions, groups } = fixture.tree;
  for (const row of permissions) {
    row.effects = ['read'];
    row.callerKinds = row.conditions.callerKinds;
  }
  const listed = [...permissions];
  const core = groups.find(group => group.id === 'core');
  for (const id of ['archive.read', 'archive.write']) {
    permissions.push({ id, scope: 'household', effects: ['read'], serviceId: 'archive', group: core.id, roles: [], operations: 0, extra: 0 });
    core.permissions += 1;
  }
  fixture.model.counts.permissions = permissions.length;
  for (const role of policy.roles) {
    role.direct = [];
    role.inherited = [];
  }
  policy.roleCatalogSize = listed.length;
  policy.roleCatalogVersion = 'mounted';
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/catalog'
    ? { permissions: listed, roleCatalogVersion: catalogVersion }
    : original(path));
  return listed;
}

function roleDraftFixture({ filter = false } = {}) {
  const { permissions, groups } = fixture.tree;
  const add = (id, serviceId, callerKinds, details = {}) => {
    permissions.push({ id, serviceId, group: 'core', scope: 'household', effects: ['read'], roles: [], extra: 0,
      sensitive: false, defaultRoles: [], conditions: { callerKinds }, ...details });
    groups[0].permissions += 1;
  };
  const reviewed = 'school.curriculum.read';
  const device = 'school.station-activity.write';
  add('admin.enter', 'iam', ['account'], { defaultRoles: ['admin', 'owner'], conditions: { callerKinds: ['account'], authority: 'admin' } });
  add(reviewed, 'school', ['account', 'device'], { defaultRoles: ['admin', 'owner'] });
  add('school.read', 'school', ['account', 'device'], { sensitive: true });
  add(device, 'school', ['device'], { sensitive: true, effects: ['write', 'execute'] });
  // The picker offers its search above fourteen visible actions.
  const tasks = filter ? ['sync', 'index', 'copy', 'move', 'scan', 'list', 'check', 'store', 'restore', 'trim'] : ['sync', 'index'];
  for (const task of tasks) add('archive.' + task, 'archive', ['service']);
  add('library.read', 'library', ['account'], { defaultRoles: ['member'] });
  fixture.model.counts.permissions = permissions.length;
  const rows = permissions.map(row => {
    row.effects ??= ['read'];
    const { conditions, ...entry } = row;
    return { ...entry, callerKinds: conditions.callerKinds, authority: conditions.authority };
  });
  for (const role of policy.roles) {
    role.direct = [];
    role.inherited = [];
    if (role.id === 'admin' || role.id === 'owner') {
      role.direct = ['admin.enter', reviewed, 'school.read', 'library.read', 'nfc.tags.map', 'nfc.tags.read', 'nfc.tags.remove'];
      role.asParent = [reviewed];
    }
    if (role.id === 'member') {
      role.direct = ['library.read'];
      role.asParent = [];
    }
    if (role.id === 'reader') role.direct = ['school.read'];
  }
  policy.roleActions = [reviewed, 'school.read', 'library.read', device, ...tasks.map(task => 'archive.' + task)];
  policy.roleCatalogSize = rows.length;
  policy.roleCatalogVersion = 'mounted';
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/catalog'
    ? { permissions: rows, roleCatalogVersion: 'mounted' }
    : original(path));
  return { rows, reviewed, device };
}

function selectParent(name) {
  fireEvent.click(screen.getByRole('textbox', { name: 'Parent roles' }));
  fireEvent.click(within(screen.getByRole('listbox', { hidden: true })).getByRole('option', { name, hidden: true }));
}

it('counts the full saved built-ins and only the actions their child inherits, including overlapping parents', async () => {
  const { reviewed, rows } = roleDraftFixture({ filter: true });
  open('/roles');
  await screen.findByRole('link', { name: 'Administrator' });
  expect(roleCells('Administrator')[3]).toBe('7');
  expect(roleCells('Owner')[3]).toBe('7');
  expect(roleCells('Member')[3]).toBe('1');
  fireEvent.click(await screen.findByRole('link', { name: 'New role' }));
  await screen.findByText(`Gives 0 of ${rows.length} actions`);
  fireEvent.click(button('Expand all'));
  selectParent('Member');
  expect(screen.getByText(`Gives 0 of ${rows.length} actions`)).toBeTruthy();
  selectParent('Administrator');
  expect(screen.getByText(`Gives 1 of ${rows.length} actions`)).toBeTruthy();
  selectParent('Owner');
  const tick = screen.getByRole('checkbox', { name: reviewed });
  expect(tick.checked).toBe(true);
  expect(tick.disabled).toBe(true);
  expect(tick.closest('li').textContent).toContain('From Administrator. From Owner.');
  expect(screen.queryByRole('link', { name: 'admin.enter' })).toBeNull();
  expect(screen.getByRole('checkbox', { name: 'school.read' }).checked).toBe(false);
  expect(screen.getByRole('checkbox', { name: 'library.read' }).checked).toBe(false);
  selectParent('Reader');
  expect(screen.getByText(`Gives 2 of ${rows.length} actions`)).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Filter actions' }), { target: { value: 'school.read' } });
  expect(screen.getByRole('checkbox', { name: 'school.read' }).closest('li').textContent).toContain('From Reader.');
  expect(screen.getByText(`Gives 2 of ${rows.length} actions`)).toBeTruthy();
});

it('counts a School blanket once and keeps the device action separately nameable under a filter', async () => {
  const { reviewed, device, rows } = roleDraftFixture({ filter: true });
  open('/roles/new');
  await screen.findByText(`Gives 0 of ${rows.length} actions`);
  fireEvent.click(button('Expand all'));
  const branch = screen.getByRole('checkbox', { name: 'Everything in school' });
  fireEvent.click(branch);
  expect(screen.getByText(`Gives 2 of ${rows.length} actions`)).toBeTruthy();
  expect(branch.closest('.access-tree__row').textContent).toContain('2 of 3 actions held');
  expect(screen.getByRole('checkbox', { name: reviewed }).closest('li').textContent).toContain('school.*');
  expect(screen.getByRole('checkbox', { name: 'school.read' }).checked).toBe(true);
  fireEvent.change(screen.getByRole('searchbox', { name: 'Filter actions' }), { target: { value: 'station-activity' } });
  const tick = screen.getByRole('checkbox', { name: device });
  expect(tick.checked).toBe(false);
  expect(tick.disabled).toBe(false);
  fireEvent.click(tick);
  expect(tick.closest('li').textContent).toContain('Named directly');
  expect(screen.getByText(`Gives 3 of ${rows.length} actions`)).toBeTruthy();
});

it('does not offer a blanket shortcut on a service-only branch', async () => {
  roleDraftFixture();
  open('/permissions?at=core/archive');
  await screen.findByText(/No role can be given this/);
  expect(screen.queryByRole('link', { name: 'New role with this' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Open in the role editor' })).toBeNull();
});

it.each([[undefined], [['admin.enter', 'missing.read']], [['school.curriculum.read', 'school.curriculum.read']]])(
  'does not copy a built-in role when its parent projection is missing or inconsistent (%j)', async asParent => {
    const { rows } = roleDraftFixture();
    policy.roles.find(row => row.id === 'admin').asParent = asParent;
    open('/roles/new');
    await screen.findByText(`Gives 0 of ${rows.length} actions`);
    selectParent('Administrator');
    expect(screen.getByText('Action count unavailable')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'admin.enter' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'school.read' }).checked).toBe(false);
  });

it.each([[undefined], [['account']], [['device', 'device']], [[]]])(
  'leaves a patterned count unknown for missing or inconsistent device callers (%j)', async callerKinds => {
    const { rows, device } = roleDraftFixture();
    rows.find(row => row.id === device).callerKinds = callerKinds;
    open('/roles/new?give=school');
    const tick = await screen.findByRole('checkbox', { name: device });
    expect(screen.getByText('Action count unavailable')).toBeTruthy();
    expect(tick.checked).toBe(false);
  });

it('counts a scoped draft with unmounted declarations against every declared action', async () => {
  scopedCatalog();
  const total = fixture.tree.permissions.length;
  open('/roles/new');
  expect(await screen.findByText(`Gives 0 of ${total} actions`)).toBeTruthy();
  const mark = screen.getByRole('checkbox', { name: 'Map a tag on a phone' });
  fireEvent.click(mark);
  expect(screen.getByText(`Gives 1 of ${total} actions`)).toBeTruthy();
  fireEvent.click(mark);
  expect(screen.getByText(`Gives 0 of ${total} actions`)).toBeTruthy();
});

it('rejects a same-size exchange of unreferenced actions across installations', async () => {
  const rows = scopedCatalog('different installation');
  rows[1] = fixture.tree.permissions.find(row => row.id === 'archive.read');
  open('/roles/new?give=nfc');
  await screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
});

it.each([
  ['policy version missing', {}, { roleCatalogVersion: 'mounted' }],
  ['catalog version missing', { roleCatalogVersion: 'mounted' }, {}],
  ['both versions missing despite a size', {}, {}],
  ['empty versions', { roleCatalogVersion: '' }, { roleCatalogVersion: '' }],
  ['blank versions', { roleCatalogVersion: ' ' }, { roleCatalogVersion: ' ' }],
  ['numeric versions', { roleCatalogVersion: 1 }, { roleCatalogVersion: 1 }],
  ['null versions', { roleCatalogVersion: null }, { roleCatalogVersion: null }],
])('rejects scoped counts with %s', async (_label, inspection, catalog) => {
  const rows = scopedCatalog();
  delete policy.roleCatalogVersion;
  Object.assign(policy, inspection);
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/catalog' ? { permissions: rows, ...catalog } : original(path));
  open('/roles/new');
  await screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
});

it('rejects a versioned catalog from an older policy even when all declarations are present', async () => {
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/catalog' ? { ...original(path), roleCatalogVersion: 'mounted' } : original(path));
  open('/roles/new');
  await screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
});

it.each([null, '6', -1, 1.5, NaN, Infinity, 0, 7])('rejects an inconsistent or malformed role catalog size of %s', async size => {
  scopedCatalog();
  policy.roleCatalogSize = size;
  open('/roles/new');
  await screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
});

it('rejects a malformed size even if the catalog contains every declared action', async () => {
  policy.roleCatalogSize = null;
  open('/roles/new');
  await screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
});

it.each([
  ['a duplicate', { id: 'nfc.tags.map' }],
  ['an unknown ID', { id: 'unlisted.read' }],
  ['a missing ID', { id: undefined }],
  ['a different scope', { scope: 'person' }],
  ['different effects', { effects: ['write'] }],
  ['a system row', { scope: 'system' }],
  ['a special effect', { effects: ['clock'] }],
  ['malformed effects', { effects: null }],
])('rejects a scoped catalog with %s at the expected size', async (_label, change) => {
  const rows = scopedCatalog();
  rows[1] = { ...rows[1], ...change };
  open('/roles/new');
  await screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
});

it.each([
  ['tree', ['read', 'read'], ['read', 'write']],
  ['catalog', ['read', 'write'], ['read', 'read']],
  ['both', ['read', 'read'], ['read', 'read']],
])('rejects duplicate effects in the %s for a wildcard draft', async (_label, treeEffects, catalogEffects) => {
  const rows = scopedCatalog();
  rows[1] = { ...rows[1], effects: catalogEffects };
  fixture.tree.permissions[1].effects = treeEffects;
  open('/roles/new?give=nfc');
  await screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Reads only, for nfc.*' }));
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
});

it.each(['roleActions', 'direct', 'inherited'])('rejects a missing scoped action known from %s', async source => {
  scopedCatalog();
  const role = policy.roles.find(row => row.id === 'reader');
  if (source === 'roleActions') policy.roleActions.push('archive.read');
  if (source === 'direct') role.direct = ['archive.read'];
  if (source === 'inherited') role.inherited = [{ action: 'archive.read', path: ['reader', 'member'] }];
  open('/roles/new');
  await screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
});

it('rejects a missing nameable action even when a different declared action fills its place', async () => {
  const rows = scopedCatalog();
  rows[0] = fixture.tree.permissions.find(row => row.id === 'archive.read');
  open('/roles/new');
  await screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
});

it('counts a draft’s inherited and patterned actions once, including overlap with an explicitly named action', async () => {
  const parent = policy.roles.find(role => role.id === 'reader');
  parent.direct = ['nfc.tags.map', 'notes.mine'];
  parent.inherited = [{ action: 'nfc.tags.map', path: ['reader', 'member'] }];
  open('/roles/new?give=nfc');
  expect(await screen.findByText('Gives 3 of 6 actions')).toBeTruthy();
  fireEvent.click(screen.getByRole('textbox', { name: 'Parent roles' }));
  fireEvent.click(within(screen.getByRole('listbox', { hidden: true })).getByRole('option', { name: 'Reader', hidden: true }));
  expect(screen.getByText('Gives 4 of 6 actions')).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: 'notes.mine' }).disabled).toBe(true);
  expect(screen.getByRole('checkbox', { name: 'notes.mine' }).closest('li').textContent).toContain('From Reader.');
  expect(within(screen.getByRole('group', { name: 'What it includes' })).getByText('nfc.*')).toBeTruthy();
  expect(screen.queryByText(/permissions held, of/)).toBeNull();
  expect(screen.queryByText('Covers today')).toBeNull();
});

async function openFilteredPicker(reads = ['nfc.tags.read', 'nfc.tags.list']) {
  const { permissions, groups } = fixture.tree;
  const shared = groups.find(group => group.id === 'services');
  permissions.push({ id: 'nfc.tags.list', group: shared.id, serviceId: 'nfc', scope: 'household', roles: [], extra: 0, callerKinds: ['account'] });
  for (const action of ['press', 'release', 'add', 'remove', 'rename', 'save', 'reset', 'pair', 'show', 'hide', 'test']) {
    permissions.push({ id: 'buttons.' + action, group: shared.id, serviceId: 'buttons', scope: 'household', roles: [], extra: 0, callerKinds: ['account'] });
  }
  for (const row of permissions) row.effects = reads.includes(row.id) ? ['read'] : ['write'];
  shared.permissions = 15;
  fixture.model.counts.permissions = permissions.length;
  policy.roleActions = permissions.filter(row => row.scope === 'household').map(row => row.id);
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/catalog' ? { permissions } : original(path));

  open('/actions?who=new&give=nfc.tags');
  await changeName('Tag editor');
  const filter = await screen.findByRole('searchbox', { name: 'Filter actions' });
  expect(filter.placeholder).toBe('Filter actions');
  const tree = within(filter.closest('.access-tree'));
  fireEvent.click(tree.getByRole('button', { name: 'Expand all' }));
  const tick = name => tree.getByRole('checkbox', { name });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Reads only, for nfc.tags.*' }));
  fireEvent.click(tick('buttons.press'));
  return { tree, tick, search: value => fireEvent.change(filter, { target: { value } }) };
}

const tagPreview = (direct, patterns) => [{ revision: 4, candidate: { kind: 'saveRole', householdId: 'home',
  role: { name: 'Tag editor', id: 'tag-editor', direct, parents: [], patterns } } }];

it('protects hidden actions and a reads-only pattern when filtering the role picker', async () => {
  const { tree, tick, search } = await openFilteredPicker();
  const branches = ['Everything in nfc.tags', 'Everything in Shared services'];
  const checkBranches = disabled => {
    for (const [name, count] of [[branches[0], '2 of 4'], [branches[1], '3 of 15']]) {
      const box = tick(name);
      expect(box.getAttribute('data-state')).toBe('some');
      expect(box.indeterminate).toBe(true);
      expect(box.checked).toBe(false);
      expect(box.disabled).toBe(disabled);
      expect(box.closest('.access-tree__row').textContent).toContain(count);
    }
  };
  checkBranches(false);
  search('read');
  expect(tree.queryByRole('checkbox', { name: 'buttons.press' })).toBeNull();
  expect(tree.queryByRole('checkbox', { name: 'nfc.tags.map' })).toBeNull();
  checkBranches(true);
  expect(screen.getByText('Clear the filter to change a whole branch.')).toBeTruthy();
  for (const name of branches) act(() => tick(name).click());

  search('nfc.tags write');
  expect(tree.queryByRole('checkbox', { name: 'nfc.tags.read' })).toBeNull();
  checkBranches(true);
  for (const name of branches) act(() => tick(name).click());
  expect(tick('nfc.tags.map').disabled).toBe(false);
  fireEvent.click(tick('nfc.tags.map'));
  await review();
  expect(sent('preview')).toEqual(tagPreview(['buttons.press', 'nfc.tags.map'], [{ pattern: 'nfc.tags.*', effects: ['read'] }]));
});

it('protects hidden direct actions under a fully held branch during a filtered bulk change', async () => {
  const { tree, tick, search } = await openFilteredPicker();
  const branch = () => tick('Everything in nfc.tags');
  fireEvent.click(tick('nfc.tags.map'));
  fireEvent.click(tick('nfc.tags.remove'));
  expect(branch().checked).toBe(true);
  expect(branch().disabled).toBe(false);
  search('nfc.tags.read');
  expect(tree.queryByRole('checkbox', { name: 'nfc.tags.map' })).toBeNull();
  expect(tree.queryByRole('checkbox', { name: 'nfc.tags.remove' })).toBeNull();
  expect(branch().checked).toBe(true);
  expect(branch().disabled).toBe(true);
  act(() => branch().click());
  search('');
  expect(tick('nfc.tags.map').checked).toBe(true);
  expect(tick('nfc.tags.remove').checked).toBe(true);
  await review();
  expect(sent('preview')).toEqual(tagPreview(['buttons.press', 'nfc.tags.map', 'nfc.tags.remove'],
    [{ pattern: 'nfc.tags.*', effects: ['read'] }]));
});

it('shows zero held under a future reads-only wildcard over a write-only branch', async () => {
  const { tick, search } = await openFilteredPicker([]);
  search('nfc.tags.map');
  const branch = tick('Everything in nfc.tags');
  expect(branch.checked).toBe(false);
  expect(branch.indeterminate).toBe(false);
  expect(branch.getAttribute('data-state')).toBe('none');
  expect(branch.disabled).toBe(true);
  const row = branch.closest('.access-tree__row');
  expect(row.textContent).toContain('0 of 4');
  expect(row.textContent).toContain('nfc.tags.* (read), including future matching actions');
  expect(within(screen.getByRole('group', { name: 'What it includes' })).getByText('including future matching actions')).toBeTruthy();
  expect(tick('nfc.tags.map').checked).toBe(false);
  await review();
  expect(sent('preview')).toEqual(tagPreview(['buttons.press'], [{ pattern: 'nfc.tags.*', effects: ['read'] }]));
});

it.each([
  ['nfc.tags', ['buttons.press'], ['nfc.tags.*']],
  ['Shared services', [], ['buttons.*', 'nfc.*']],
])('restores the future grant for %s after clearing a local filter', async (branch, direct, patterns) => {
  const { tick, search } = await openFilteredPicker();
  search('nfc.tags.read');
  expect(tick('Everything in ' + branch).disabled).toBe(true);
  search('  ');
  expect(tick('Everything in ' + branch).disabled).toBe(false);
  search('');
  const box = tick('Everything in ' + branch);
  expect(box.disabled).toBe(false);
  fireEvent.click(box);
  await review();
  expect(sent('preview')).toEqual(tagPreview(direct, patterns));
});

it('keeps a failed picker unknown until Retry without losing the draft', async () => {
  const original = read.getMockImplementation();
  read.mockImplementation(path => {
    if (path === api + '/catalog') throw Object.assign(new Error('Unavailable'), { status: 503 });
    return original(path);
  });
  open('/roles/new');
  await changeName('Night watch');
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.getByText('Action count unavailable')).toBeTruthy();
  expect(screen.queryByText(/Gives 0 of/)).toBeNull();
  read.mockImplementation(original);
  fireEvent.click(retry);
  expect(await screen.findByText('Gives 0 of 6 actions')).toBeTruthy();
  expect((await name()).value).toBe('Night watch');
});

it('hides the table and its saved counts when policy access fails, then restores the fresh names on Retry', async () => {
  const original = read.getMockImplementation();
  read.mockImplementation(path => {
    if (path === api) throw Object.assign(new Error('Unavailable'), { status: 503 });
    return original(path);
  });
  open('/roles');
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(screen.queryByRole('table')).toBeNull();
  expect(document.body.textContent).not.toContain('Tutor');
  policy.roles.find(role => role.id === 'tutor').name = 'New tutor';
  read.mockImplementation(original);
  fireEvent.click(retry);
  expect(await screen.findByRole('link', { name: 'New tutor' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Tutor' })).toBeNull();
});

it('keeps a dirty draft on a cancelled return to All roles', async () => {
  open('/role/tutor?edit=1');
  await changeName('New draft');
  pick('roles');
  expect(window.confirm).toHaveBeenCalledTimes(1);
  expect((await name()).value).toBe('New draft');
  expect(screen.queryByRole('table')).toBeNull();
  window.confirm.mockReturnValue(true);
  pick('roles');
  expect(await screen.findByRole('table')).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
});

it('explains how to assign a new role and how its ID stays fixed', async () => {
  open('/roles/new');
  const field = await name();
  expect(await screen.findByText('Gives 0 of 6 actions')).toBeTruthy();
  expect(screen.queryByText('What it includes')).toBeNull();
  expect(screen.queryByText('Covers today')).toBeNull();
  expect(screen.queryByText(/permissions held, of/)).toBeNull();
  expect(screen.getByText('Save the role, then assign it from a person’s page.')).toBeTruthy();
  expect(screen.getByText('The ID is made from the name.')).toBeTruthy();
  fireEvent.change(field, { target: { value: 'Night watch' } });
  expect(screen.getByText('night-watch').parentElement.textContent).toBe('Its ID will be night-watch and never changes.');
});

it('lists a role without permissions or people and distinguishes unknown counts', async () => {
  const empty = { id: 'empty', name: 'Spare', parents: [], direct: [], patterns: [] };
  policy.roles.push({ ...empty, inherited: [], definition: empty });
  const original = read.getMockImplementation();
  read.mockImplementation(path => {
    if (path !== api + '/model') return original(path);
    const model = original(path);
    model.index.roles.push({ id: 'empty', peopleCount: 0, screenCount: 0, patternCount: 0 });
    model.counts.roles += 1;
    model.index.roles.find(row => row.id === 'tutor').peopleCount = null;
    return model;
  });
  open('/actions');
  await screen.findByRole('combobox', { name: 'Looking at' });
  expect(read.mock.calls.filter(([path]) => path === api)).toHaveLength(0);
  pick('roles');
  const spare = within(await screen.findByRole('table')).getByRole('link', { name: 'Spare' });
  expect(spare.closest('tr').textContent).toMatch(/Nobody/i);
  expect(roleCells('Spare').slice(1, 4)).toEqual(['nobody', '0', '0']);
  expect(roleCells('Tutor')[1]).toBe('Unknown');
  expect(within(screen.getByRole('table')).getByRole('link', { name: 'Tutor' }).closest('tr').textContent).not.toMatch(/Nobody/i);
  expect(within(screen.getByRole('table')).getByRole('link', { name: 'Helper' }).closest('tr').textContent).toMatch(/2 people/i);
  expect(screen.getByRole('link', { name: 'New role' })).toBeTruthy();
});

it('ticks the permission in the map and the same draft, preserving the filters and the role on detail links', async () => {
  open('/role/tutor?edit=1');
  await changeName('Draft');
  const mark = await screen.findByRole('checkbox', { name: 'Map a tag on a phone' });
  fireEvent.click(mark);
  expect(mark.checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Map a tag/ }));
  expect((await name()).value).toBe('Draft');
  expect(window.confirm).not.toHaveBeenCalled();
  await review();
  expect(sent('preview')[0].candidate.role.direct).toEqual(['school.items.write', 'school.notes.write', 'nfc.tags.map']);
});

it('walks from a role tree to its action and exact API by keyboard', async () => {
  const direct = ['nfc.tags.map', 'nfc.tags.read'];
  const tutor = policy.roles.find(role => role.id === 'tutor');
  tutor.direct = tutor.definition.direct = direct;
  for (const row of fixture.tree.permissions) {
    if (direct.includes(row.id)) row.roles.push({ id: tutor.id, how: 'direct' });
  }
  const original = read.getMockImplementation();
  read.mockImplementation(path => path === api + '/roles/tutor' ? { ...original(path), direct } : original(path));
  open('/actions?who=role%3Atutor');
  const group = await screen.findByRole('button', { name: 'Shared services' });
  const key = key => fireEvent.keyDown(document.activeElement, { key });
  group.focus();
  key('ArrowRight');
  expect(document.activeElement).toBe(button('nfc.tags'));
  key('ArrowRight');
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'nfc.tags.map' }));
  // The DOM test environment leaves native link activation to the caller.
  fireEvent.click(document.activeElement);

  const action = await screen.findByRole('button', { name: /^Map a tag/ });
  expect(action.getAttribute('aria-expanded')).toBe('true');
  expect(action.textContent).toContain('In this role');
  expect(button(/^Shared services 2 of 3/)).toBeTruthy();
  expect(button(/^Remove a tag/).textContent).toContain('Not in this role');
  expect(within(action.closest('.access-map__item')).getByText('Named directly')).toBeTruthy();
  action.focus();
  key('ArrowDown');
  expect(document.activeElement).toBe(screen.getByRole('link', { name: /wide/ }));
  fireEvent.click(document.activeElement);
  const detail = within(await screen.findByRole('article'));
  expect(detail.getByText(fixture.variant)).toBeTruthy();
  expect(detail.getByText('/api/v1/tags/:id')).toBeTruthy();
  expect(detail.getByRole('link', { name: /nfc.tags.map/ })).toBeTruthy();
  expect(detail.getByText('Named directly')).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Looking at' }).value).toBe('role:tutor');
});

it('keeps the role definition, assignment links, warnings and history beside the map', async () => {
  open('/role/helper');
  expect(await screen.findByRole('link', { name: 'adult-three' })).toBeTruthy();
  expect(screen.getByRole('link', { name: /member/i })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'adult-three' }).getAttribute('href')).toBe(base + '/person/adult-three');
  expect(screen.getByRole('region', { name: /Warnings/ })).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'Changes' })).getByRole('link', { name: 'History' }).getAttribute('href')).toBe(base + '/history?kind=role&id=helper');
  expect(read.mock.calls.filter(([path]) => path === api + '/roles/helper')).toHaveLength(1);
  expect(read.mock.calls.filter(([path]) => path === api + '/permission-tree')).toHaveLength(1);
});

it('keeps a built-in role read-only even with edit and give in the address', async () => {
  open('/role/admin?edit=1&give=school.*');
  expect(await screen.findByText('Built in', { selector: '.access-head__fixed' })).toBeTruthy();
  expect(screen.getByText('Gives 0 of 6 actions')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retire this role' })).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
});

it.each([
  ['/roles/new?give=school', ['school.*']],
  ['/new-role?give=school.*', ['school.*']],
  ['/roles/new?give=*', []],
  ['/new-role?give=.%2A', []],
  ['/roles/new?give=school..*', []],
  ['/roles/new?give=', []],
])('previews only the intended prefix for %s', async (path, patterns) => {
  open(path);
  await changeName('Story reader');
  await review();
  expect(sent('preview')).toEqual([{ revision: 4, candidate: { kind: 'saveRole', householdId: 'home',
    role: { name: 'Story reader', id: 'story-reader', direct: [], parents: [], patterns } } }]);
});

it.each(['school', 'school.*'])('opens a role with one pattern from %s, previews and publishes the exact candidate', async give => {
  open('/role/tutor?give=' + give);
  await changeName('Reading tutor');
  const dock = await review();
  expect(sent('preview')).toEqual([{ revision: 4, candidate: { kind: 'saveRole', householdId: 'home',
    role: { id: 'tutor', name: 'Reading tutor', direct: [], parents: [], patterns: ['school.*'] } } }]);
  const digest = 'digest-4-' + JSON.stringify(sent('preview')[0].candidate).length;
  fireEvent.click(within(dock).getByRole('button', { name: 'Publish' }));
  await waitFor(() => expect(sent('activate')).toEqual([{ revision: 4, digest }]));
  expect(await screen.findByText(/Published as revision 5/)).toBeTruthy();
});

it('shows saved and inherited limits in the role editor and reviews a change to the rating', async () => {
  open('/role/older-reader?edit=1');
  const limits = await screen.findByRole('group', { name: 'Content limits' });
  expect(limits.textContent).toMatch(/Reader.*PG/);
  expect(limits.textContent).toMatch(/warn/i);
  const rating = within(limits).getByRole('textbox', { name: /rating/i });
  fireEvent.click(rating);
  fireEvent.click(screen.getByRole('option', { name: 'PG, TV-Y7, TV-PG', hidden: true }));
  await review();
  expect(sent('preview')[0].candidate.role).toEqual({
    id: 'older-reader', name: 'Older reader', parents: ['reader'], direct: [], patterns: [], content: { maxRating: 'PG' },
  });
});

it('copies an inherited role and its own limits without changing its source or copying assignments', async () => {
  open('/role/older-reader');
  fireEvent.click(await screen.findByRole('button', { name: 'Duplicate' }));
  await changeName('Another reader');
  expect(screen.getByRole('group', { name: 'Content limits' }).textContent).toMatch(/Reader.*PG/);
  await review();
  expect(sent('preview')[0].candidate).toEqual({ kind: 'saveRole', householdId: 'home',
    role: { name: 'Another reader', id: 'another-reader', parents: ['reader'], direct: [], patterns: [], content: { maxRating: 'PG-13' } } });
});

it('opens the copy on the first Duplicate right after a save, and still opens the copy once it is published', async () => {
  const publish = async () => {
    fireEvent.click(within(await review()).getByRole('button', { name: 'Publish' }));
  };
  open('/role/tutor?edit=1');
  await changeName('Reading tutor');
  await publish();
  expect(await screen.findByText(/Published as revision 5/)).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: 'Duplicate' }));
  expect((await name()).value).toBe('Reading tutor copy');
  await changeName('Second tutor');
  await publish();
  expect(await screen.findByRole('heading', { name: 'Second tutor' })).toBeTruthy();
});

it('reviews retirement only for a role without holders', async () => {
  open('/role/helper?edit=1');
  await name();
  expect(button('Retire this role').disabled).toBe(true);
  pick('role:tutor');
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  fireEvent.click(button('Retire this role'));
  expect(await screen.findByText('Retire the role “Tutor”.')).toBeTruthy();
  expect(sent('preview')).toEqual([{ revision: 4, candidate: { kind: 'retireRole', roleId: 'tutor', householdId: 'home' } }]);
});

it('protects typed changes on reload, a picker move and a link, while filters keep the same draft', async () => {
  open('/role/tutor?edit=1');
  await changeName('Unsaved name');
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  fireEvent.change(screen.getByRole('searchbox', { name: /Find an action/ }), { target: { value: 'tag' } });
  expect((await name()).value).toBe('Unsaved name');
  expect(window.confirm).not.toHaveBeenCalled();
  pick('role:helper');
  expect((await name()).value).toBe('Unsaved name');
  expect(screen.getByRole('combobox', { name: 'Looking at' }).value).toBe('role:tutor');
  fireEvent.click(screen.getByRole('link', { name: 'People' }));
  expect((await name()).value).toBe('Unsaved name');
  expect(window.confirm).toHaveBeenCalledTimes(2);
  window.confirm.mockReturnValue(true);
  pick('role:helper');
  expect(await screen.findByRole('button', { name: 'Edit' })).toBeTruthy();
  expect(window.confirm).toHaveBeenCalledTimes(3);
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
});

it('cancels browser Back with a dirty role, then accepts the same move just once', async () => {
  window.history.replaceState({ idx: 0 }, '', base + '/actions');
  render(inAccess(base + '/actions', { Router: BrowserRouter }));
  await screen.findByRole('combobox', { name: 'Looking at' });
  pick('role:tutor');
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await changeName('Unsaved name');
  window.history.back();
  await waitFor(() => expect(window.confirm).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(location.search).toContain('role%3Atutor'));
  expect((await name()).value).toBe('Unsaved name');
  window.confirm.mockReturnValue(true);
  window.history.back();
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Looking at' }).value).toBe('everyone'));
  expect(window.confirm).toHaveBeenCalledTimes(2);
  window.history.forward();
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Looking at' }).value).toBe('role:tutor'));
  expect(window.confirm).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
});

function CheckedRoutes() {
  const route = useHeldRoute();
  return <RoleRoutes route={route}>
    <Route element={<AccessLayout />}>
      <Route path="/admin/access/roles" element={<ActionsPage />} />
      <Route path="/admin/access/actions" element={<ActionsPage />} />
    </Route>
  </RoleRoutes>;
}

it.each(['back', 'forward'])('cancels %s only once when the restored entry is still being checked', async direction => {
  const draft = { key: 'draft', idx: direction === 'back' ? 1 : 0 };
  const list = { key: 'list', idx: 1 - draft.idx };
  const draftUrl = base + '/actions?who=new';
  const listUrl = base + '/roles';
  const entries = direction === 'back' ? [[list, listUrl], [draft, draftUrl]] : [[draft, draftUrl], [list, listUrl]];
  const [[first, firstUrl], [second, secondUrl]] = entries;
  window.history.replaceState(first, '', firstUrl);
  window.history.pushState(second, '', secondUrl);
  if (direction === 'forward') {
    window.history.back();
    await waitFor(() => expect(window.history.state.key).toBe('draft'));
  }
  let hold;
  function Check() {
    const [pending, setPending] = React.useState(false);
    hold = setPending;
    return <PublicAuthContext.Provider value={{ pending }}><CheckedRoutes /></PublicAuthContext.Provider>;
  }
  render(<BrowserRouter><MantineProvider><Check /></MantineProvider></BrowserRouter>);
  await changeName('Draft name');
  const replace = vi.spyOn(window.history, 'replaceState');
  try {
    window.confirm.mockImplementationOnce(() => {
      hold(true);
      return false;
    });
    window.history[direction]();
    await waitFor(() => expect(window.confirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(window.history.state).toEqual(draft));
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
    expect((await name()).value).toBe('Draft name');
    await act(async () => { hold(false); });
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(window.history.state).toEqual(draft);
    window.confirm.mockReturnValue(true);
    window.history[direction]();
    await waitFor(() => expect(window.history.state).toEqual(list));
    expect(await screen.findByRole('searchbox', { name: 'Filter roles' })).toBeTruthy();
    expect(window.confirm).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  } finally {
    replace.mockRestore();
  }
});

it('guards Back from a new role with a branch to a new role without it', async () => {
  window.history.replaceState({ idx: 0, key: 'plain' }, '', base + '/actions?who=new');
  window.history.pushState({ idx: 1, key: 'branch' }, '', base + '/actions?who=new&give=school');
  render(inAccess(base + '/actions', { Router: BrowserRouter }));
  await changeName('Weekend teacher');
  window.history.back();
  await waitFor(() => expect(window.confirm).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(location.search).toContain('give=school'));
  expect((await name()).value).toBe('Weekend teacher');
  expect(screen.getAllByText('school.*').length).toBeGreaterThan(0);
  window.confirm.mockReturnValue(true);
  window.history.back();
  await waitFor(() => expect(location.search).toBe('?who=new'));
  expect((await name()).value).toBe('');
  expect(screen.queryByText('school.*')).toBeNull();
  expect(window.confirm).toHaveBeenCalledTimes(2);
});

it.each([
  ['services', 'nfc.tags'],
  ['services/nfc.tags', 'nfc.tags'],
  ['services/notes', null],
  ['core', null],
])('derives the grant shortcut from the selected branch %s', async (at, path) => {
  for (const row of fixture.tree.permissions) {
    row.effects = ['read'];
    row.scope = 'household';
  }
  // A group with two apps must offer their separate branches only.
  fixture.tree.permissions.find(row => row.id === 'notes.secret').serviceId = 'other';
  open('/permissions?at=' + at);
  await screen.findByRole('combobox', { name: 'Looking at' });
  await waitFor(() => expect(read.mock.calls.filter(([url]) => url === api)).toHaveLength(1));
  if (!path) {
    expect(screen.queryByRole('link', { name: 'New role with this' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open in the role editor' })).toBeNull();
    return;
  }
  const create = await screen.findByRole('link', { name: 'New role with this' });
  expect(new URL(create.href).searchParams.get('give')).toBe(path);
  fireEvent.change(screen.getByRole('combobox', { name: 'Role' }), { target: { value: 'tutor' } });
  const existing = screen.getByRole('link', { name: 'Open in the role editor' });
  expect(new URL(existing.href).searchParams.get('give')).toBe(path);
  expect(new URL(existing.href).searchParams.get('who')).toBe('role:tutor');
});

it('keeps a dirty form through a refused catalog read and restores it on Retry', async () => {
  open('/role/tutor?edit=1');
  await changeName('Draft name');
  const original = read.getMockImplementation();
  // A refusal from another section closes the whole frame, including the role editor.
  read.mockImplementation(path => {
    if (path.includes('/permissions/nfc.tags.map')) throw Object.assign(new Error('Sign in'), { status: 401 });
    return original(path);
  });
  fireEvent.click(button(/Map a tag/));
  fireEvent.click(button(/Who has it/));
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name' }).disabled).toBe(true));
  const retry = await screen.findByRole('button', { name: 'Retry' });
  expect(document.body.textContent).not.toContain('Tutor');
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
  read.mockImplementation(original);
  fireEvent.click(retry);
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name' }).disabled).toBe(false));
  expect((await name()).value).toBe('Draft name');
});

it('takes the role name only from the matching policy', async () => {
  const previous = read.getMockImplementation();
  read.mockImplementation(path => {
    if (path === api + '/roles/tutor') return { ...previous(path), name: 'Former tutor' };
    return previous(path);
  });
  open('/role/tutor');
  expect(await screen.findByRole('heading', { name: 'Tutor' })).toBeTruthy();
  expect(document.body.textContent).not.toContain('Former tutor');
});

it('hides stale role names and the editor when a policy revision does not match the model', async () => {
  policy = { ...policy, revision: 3 };
  open('/role/tutor?edit=1');
  await screen.findByRole('combobox', { name: 'Looking at' });
  await waitFor(() => expect(read.mock.calls.filter(([path]) => path === api).length).toBeGreaterThanOrEqual(2));
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  expect(document.body.textContent).not.toContain('Tutor');
  expect(screen.queryByText(/Gives \d+ of/)).toBeNull();
});

it('locks the editor after a refused policy read', async () => {
  read.mockImplementation(path => {
    if (path === api) throw Object.assign(new Error('Forbidden'), { status: 403 });
    return fixture.read(path);
  });
  open('/role/tutor?edit=1');
  await waitFor(() => expect(read.mock.calls.some(([path]) => path === api)).toBe(true));
  expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(document.body.textContent).not.toContain('Tutor');
});
