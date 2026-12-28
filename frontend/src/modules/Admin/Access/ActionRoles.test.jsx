import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, configure, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter, Route } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';
import { useHeldRoute } from '../shared/heldRoute.js';
import { RoleRoutes } from './ActionRoles.jsx';
import AccessLayout from './AccessLayout.jsx';
import ActionsPage from './ActionsPage.jsx';
import { actionFixture, currentModel, policyNow, resetFixtures } from './accessFixtures.js';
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
  policy.roleActions.push('nfc.tags.map');
  read.mockImplementation(path => {
    if (path === api) return policy;
    if (path === api + '/catalog') {
      const rows = fixture.read(path).permissions;
      return { permissions: [...rows, ...fixture.tree.permissions.map(row => ({ ...row, effects: ['read'] }))] };
    }
    if (path === api + '/model') {
      const { index, policyRevision } = currentModel();
      return { ...fixture.model, policyRevision, index: { ...fixture.model.index, roles: index.roles } };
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

it.each(['/roles?q=tutor', '/role?q=tutor', '?kind=role&q=tutor'])('searches roles on %s and opens an unused role', async path => {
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

it('explains how to assign a new role and how its ID stays fixed', async () => {
  open('/roles/new');
  const field = await name();
  expect(screen.getByText('Save the role, then assign it from a person’s page.')).toBeTruthy();
  expect(screen.getByText('The ID is made from the name.')).toBeTruthy();
  fireEvent.change(field, { target: { value: 'Night watch' } });
  expect(screen.getByText('night-watch').parentElement.textContent).toBe('Its ID will be night-watch and never changes.');
});

it('lists a role without permissions or people and distinguishes unknown counts', async () => {
  const empty = { id: 'empty', name: 'Spare', parents: [], direct: [], patterns: [] };
  policy.roles.push({ ...empty, definition: empty });
  const original = read.getMockImplementation();
  read.mockImplementation(path => {
    if (path !== api + '/model') return original(path);
    const model = original(path);
    model.index.roles.push({ id: 'empty', peopleCount: 0, screenCount: 0, patternCount: 0 });
    model.index.roles.find(row => row.id === 'tutor').peopleCount = null;
    return model;
  });
  open('/actions');
  await screen.findByRole('combobox', { name: 'Looking at' });
  expect(read.mock.calls.filter(([path]) => path === api)).toHaveLength(0);
  pick('roles');
  const spare = within(await screen.findByRole('table')).getByRole('link', { name: 'Spare' });
  expect(spare.closest('tr').textContent).toMatch(/Nobody.*0 permissions/i);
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
