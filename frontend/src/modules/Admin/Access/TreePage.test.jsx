import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: async () => new Response('', { status: 503 }) }));
import { policyNow } from './accessFixtures.js';
import { fixtureResource, inAccess } from './accessTestKit.jsx';
import { linkTo } from './accessLinks.js';
import { treeBesideOf } from './AccessLayout.jsx';
import { branchTo, rolesGiving } from './TreePage.jsx';

const media = window.matchMedia;
// A window with room for two panes, or without.
const room = wide => { window.matchMedia = () => ({ matches: wide, media: '', addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }); };
beforeEach(() => { window.sessionStorage.clear(); room(true); });
afterEach(() => { cleanup(); resource.mockReset(); window.matchMedia = media; });
const open = (at, overrides) => { resource.mockImplementation(fixtureResource(overrides)); return render(inAccess(at)); };
const address = () => screen.getByTestId('address').textContent;
const pane = name => within(screen.getByRole('navigation', { name }));
const section = name => within(screen.getByRole('region', { name }));

it('knows which addresses a tree stands beside', () => {
  expect(treeBesideOf('/admin/access/permissions')).toEqual({ kind: 'permission', leaf: null });
  expect(treeBesideOf('/admin/access/permission/media.queue.write')).toEqual({ kind: 'permission', leaf: 'media.queue.write' });
  expect(treeBesideOf('/admin/access/operation/media.queue.post')).toEqual({ kind: 'operation', leaf: 'media.queue.post' });
  expect(treeBesideOf('/admin/access/views')).toEqual({ kind: 'view', leaf: null });
  for (const path of ['/admin/access', '/admin/access/roles', '/admin/access/role/helper', '/admin/access/warnings']) expect(treeBesideOf(path)).toBeNull();
});

it('with room, keeps the tree at the left and says at the right what the groups hold until a row is chosen', () => {
  open('/admin/access/permissions');
  expect(pane('Permissions').getByRole('searchbox').getAttribute('placeholder')).toBe('Filter permissions');
  expect(screen.getByRole('heading', { level: 1, name: 'Permissions' })).toBeTruthy();
  expect(screen.getByText(/^A permission is one thing a caller may do\./)).toBeTruthy();
  const money = [...document.querySelectorAll('.access-tree-about tbody tr')].find(row => row.textContent.startsWith('Money'));
  expect([...money.children].map(cell => cell.textContent)).toEqual(['Money', '24', '12', '12', '12', '0', '88']);
  // Choosing a branch puts its place in the address; the tree stays.
  fireEvent.click(pane('Permissions').getByRole('button', { name: 'finance' }));
  expect(address()).toBe('/admin/access/permissions?at=money%2Ffinance');
  expect(screen.getByRole('heading', { level: 1, name: 'finance.*' })).toBeTruthy();
  expect(pane('Permissions').getByRole('button', { name: 'finance' }).getAttribute('aria-current')).toBe('true');
});

it('shows on a branch’s page what it contains, which roles give it and how, and sends giving it to the role’s Edit', () => {
  open(branchTo('permission', 'money/finance'));
  expect(document.querySelector('.access-head__state').textContent).toMatch(/^24 permissions24 read12 write12 sensitiveopens 88 APIs and views$/);
  // Who has it and the way to give it come first; what is in it follows.
  expect([...document.querySelectorAll('.access__section-head > h2')].map(heading => heading.firstChild.textContent)).toEqual(['Roles that give it', 'Give this to a role', 'Contains']);
  const parts = section('Contains');
  expect(parts.getByRole('link', { name: 'finance.reports.*' }).getAttribute('href')).toBe(branchTo('permission', 'money/finance.reports'));
  // A column is there only when some row has something in it, and nothing is said down a column that the header says once.
  // Half of these are sensitive, so the column says which; where all are, the header says it once.
  expect(parts.getAllByRole('columnheader').map(cell => cell.textContent)).toContain('Sensitive');
  expect(parts.queryByText('no role')).toBeNull();
  expect(parts.queryByText('–')).toBeNull();
  const roles = section('Roles that give it');
  const row = name => [...roles.getByRole('link', { name }).closest('tr').children].map(cell => cell.textContent);
  expect(row('Owner').slice(0, 3)).toEqual(['Owner', '12 of 24', 'comes with the place']);
  expect(roles.getByRole('link', { name: 'Owner' }).getAttribute('href')).toBe(linkTo({ kind: 'role', id: 'owner' }));
  cleanup();
  open(branchTo('permission', 'money/finance.reports'));
  const inside = section('Contains');
  const sensitive = document.querySelector('.access-head__state').textContent.includes('all sensitive');
  expect(inside.getAllByRole('columnheader').map(cell => cell.textContent).includes('Sensitive')).toBe(!sensitive);
  cleanup();
  open(branchTo('permission', 'money/finance'));
  const give = section('Give this to a role');
  expect(give.getByText(/^The role will hold finance\.\*: everything here now, and what is added under it later\./)).toBeTruthy();
  fireEvent.change(give.getByRole('combobox', { name: 'Role' }), { target: { value: 'tutor' } });
  expect(give.getByRole('link', { name: 'Open in the role editor' }).getAttribute('href')).toBe('/admin/access/role/tutor?give=finance');
  expect(give.getByRole('link', { name: 'New role with this' }).getAttribute('href')).toBe('/admin/access/roles/new?give=finance');
});

it('says how a role holds a branch: by a pattern over it, one by one, or with its place', () => {
  const leaves = ['school.queue.read', 'school.items.read', 'school.items.write'].map(id => ({ id, serviceId: 'school', effects: [id.endsWith('read') ? 'read' : 'write'], scope: 'household', sensitive: false, defaultRoles: [] }));
  const giving = rolesGiving(policyNow().roles, leaves);
  expect(giving.find(row => row.id === 'owner')).toMatchObject({ by: 'comes with the place', pattern: false });
  expect(giving.find(row => row.id === 'reader')).toMatchObject({ held: 2 });
  const made = { id: 'x', name: 'X', direct: leaves.map(row => row.id), inherited: [], definition: { id: 'x', name: 'X', parents: [], direct: [], patterns: ['school.*'] } };
  expect(rolesGiving([made], leaves)).toEqual([{ id: 'x', name: 'X', held: 3, by: 'the pattern school.*', builtIn: false, pattern: true }]);
  const named = { ...made, definition: { ...made.definition, direct: leaves.map(row => row.id), patterns: [] } };
  expect(rolesGiving([named], leaves)[0]).toMatchObject({ by: 'named one by one', pattern: false });
  expect(giving.find(row => row.id === 'tag-keeper')).toBeUndefined();
});

it('opens the role’s Edit with the pattern ticked when sent there to give a branch, and saves nothing by itself', () => {
  open('/admin/access/role/tutor?give=finance');
  expect(address()).toBe('/admin/access/role/tutor');
  expect(screen.getAllByRole('button', { name: 'Cancel' }).length).toBeGreaterThan(0);
  expect(screen.getByRole('group', { name: 'Changes not yet published' }).textContent).toMatch(/^1 change/);
  expect(resource.mock.calls.some(([path]) => /preview|activate/.test(String(path)))).toBe(false);
});

it('shows a service of the APIs as what its APIs need, then the APIs, and marks an API’s place in the tree beside its page', () => {
  open(branchTo('operation', 'media/media'));
  expect(screen.getByRole('heading', { level: 1, name: 'media' })).toBeTruthy();
  const needs = section('Permissions these need');
  expect(needs.getByRole('link', { name: 'media.queue.read' }).getAttribute('href')).toBe(linkTo({ kind: 'permission', id: 'media.queue.read' }));
  expect(section('Contains').getByRole('link', { name: 'GET /api/v1/media/queue' }).getAttribute('href')).toBe(linkTo({ kind: 'operation', id: 'media.queue.get' }));
  cleanup();
  open(linkTo({ kind: 'operation', id: 'media.queue.get' }));
  expect(pane('APIs').getByRole('link', { name: 'GET /api/v1/media/queue' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
});

it('without room, the tree is the page, and a branch chosen in an address is a page of its own with the way back', () => {
  room(false);
  open('/admin/access/permissions');
  // The same one-line tree, as the page: a name opening its own page.
  const tree = within(screen.getByRole('navigation', { name: 'Permissions' }));
  expect(document.querySelector('.access--catalog .access-pane--page')).toBeTruthy();
  // A tree as short as the invented household's is read open; a long one starts closed to its groups.
  expect(document.querySelectorAll('.access-pane--page [aria-expanded="true"]').length).toBeGreaterThan(0);
  expect(tree.getByText('Money')).toBeTruthy();
  cleanup();
  open(branchTo('permission', 'money/finance'));
  expect(screen.getByRole('heading', { level: 1, name: 'finance.*' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'All permissions' }).getAttribute('href')).toBe('/admin/access/permissions');
});

it('says so when the place in the tree is not there', () => {
  open(branchTo('permission', 'money/no-such-part'));
  expect(screen.getByText('There is nothing at this place in the tree. It may have been renamed.')).toBeTruthy();
});
