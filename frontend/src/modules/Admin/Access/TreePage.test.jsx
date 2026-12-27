import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: async () => new Response('', { status: 503 }) }));
import { answer, permissionTreeFixture, policyNow } from './accessFixtures.js';
import { fixtureResource, inAccess } from './accessTestKit.jsx';
import { linkTo } from './accessLinks.js';
import { treeBesideOf } from './AccessLayout.jsx';
import { branchTo, rolesGiving } from './TreePage.jsx';
import { TREE } from './words.js';

const media = window.matchMedia;
// A window with room for two panes, or without.
const room = wide => { window.matchMedia = () => ({ matches: wide, media: '', addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }); };
beforeEach(() => { window.sessionStorage.clear(); room(true); });
afterEach(() => { cleanup(); resource.mockReset(); window.matchMedia = media; });
const open = (at, overrides) => { resource.mockImplementation(fixtureResource(overrides)); return render(inAccess(at)); };
const address = () => screen.getByTestId('address').textContent;
const pane = name => within(screen.getByRole('navigation', { name }));
const section = name => within(screen.getByRole('region', { name }));

it.each(['permissions', 'apis', 'views'])('orders and identifies the same domains in the %s tree and summary', path => {
  open('/admin/access/' + path);
  const names = [...document.querySelectorAll('.access-pane--tree .access-tree__group-name')];
  const summary = [...document.querySelectorAll('.access-tree-about tbody tr th[scope="row"]')];
  expect(names.length).toBeGreaterThan(0);
  expect(names.map(row => row.textContent)).toEqual(summary.map(row => row.textContent));
  expect(names.map(row => row.textContent)).toEqual(['Station core', 'Shared services', 'Media', 'Learning', 'Wellness', 'Money']);
  for (const name of [...names, ...summary]) {
    expect(name.querySelector('svg[aria-hidden="true"]'), name.textContent).toBeTruthy();
  }
});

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
  expect(screen.getByText(/^A permission is one thing a person, screen or service may do\./)).toBeTruthy();
  const money = [...document.querySelectorAll('.access-tree-about tbody tr')].find(row => row.textContent.startsWith('Money'));
  expect([...money.children].map(cell => cell.textContent)).toEqual(['Money', '24', '12', '24', '24', '0', '88']);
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
  expect(row('Owner').slice(0, 3)).toEqual(['Owner', 'all 24', 'comes with the place']);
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

it('answers which APIs are open to anyone: a choice beside the tree lists them under their groups, and the groups count them', () => {
  open('/admin/access/apis');
  const show = pane('APIs').getByRole('combobox', { name: 'Show' });
  expect([...show.options].map(option => option.textContent)).toEqual(['All APIs', 'Open to anyone', 'Refused for everyone', 'Not covered']);
  // Each group says how many of its APIs stand in each state, the count the way to them.
  expect([...document.querySelectorAll('.access-tree-about thead th')].map(cell => cell.textContent).slice(-3)).toEqual(['Open to anyone', 'Refused for everyone', 'Not covered']);
  fireEvent.change(show, { target: { value: 'open' } });
  expect(address()).toBe('/admin/access/apis?show=open');
  expect(screen.getByRole('heading', { level: 1, name: 'Open to anyone' })).toBeTruthy();
  const listed = [...document.querySelectorAll('.access-shown tbody tr:not(.access-shown__group) th a')];
  const ping = listed.find(link => link.getAttribute('aria-label') === 'GET /api/v1/ping');
  expect(ping.getAttribute('href')).toBe(linkTo({ kind: 'operation', id: 'status.ping' }));
  expect(ping.querySelector('.access-request__method').textContent).toBe('GET');
  expect(ping.querySelector('.access-request__path').innerHTML).toBe('/ping');
  expect(ping.title).toBe('GET /api/v1/ping');
});

it('lists every permission of a short pattern on its page, with who can use each', () => {
  open('/admin/access/permissions?at=money%2Ffinance');
  const contains = section('Contains');
  expect(contains.getByRole('columnheader', { name: 'Who can use it' })).toBeTruthy();
  expect(contains.getAllByRole('link').some(link => /^\/admin\/access\/permission\//.test(link.getAttribute('href')))).toBe(true);
});

it('walks the tree from the keyboard: arrows between rows, right and left to open and close, a letter to the next name', () => {
  open('/admin/access/permissions');
  const tree = document.querySelector('.access-pane--tree .access-tree__rows');
  const names = () => [...tree.querySelectorAll('.access-tree__name')];
  const key = name => fireEvent.keyDown(document.activeElement, { key: name });
  fireEvent.click(pane('Permissions').getByRole('button', { name: 'Collapse all' }));
  names()[0].focus();
  key('ArrowDown');
  expect(document.activeElement).toBe(names()[1]);
  key('ArrowUp');
  expect(document.activeElement).toBe(names()[0]);
  key('End');
  expect(document.activeElement).toBe(names().at(-1));
  key('Home');
  // Right opens a closed group and then steps into it; left steps out and closes it.
  expect(names()[0].getAttribute('aria-expanded')).toBe('false');
  key('ArrowRight');
  expect(names()[0].getAttribute('aria-expanded')).toBe('true');
  key('ArrowRight');
  expect(document.activeElement).toBe(names()[1]);
  key('ArrowLeft');
  expect(document.activeElement).toBe(names()[0]);
  key('ArrowLeft');
  expect(names()[0].getAttribute('aria-expanded')).toBe('false');
  // A letter goes to the next row whose name starts with it.
  const target = names().find((row, index) => index > 0 && row.textContent.trim().toLowerCase().startsWith('m'));
  key('m');
  expect(document.activeElement).toBe(target);
});

it('names the top rows of a tree one way: groups, in the words beside it and in its count', () => {
  for (const kind of ['permission', 'operation', 'view']) expect(TREE.about[kind]).toMatch(/They are filed by group, then by /);
});

it('counts for a branch what each built-in role gives the same way in the tree, on the branch\u2019s page and on the role\u2019s page', () => {
  // The role page is the server's expanded role: what the role holds by name, by its rule and through its parents.
  const held = id => { const role = answer(`api/v1/admin/access/roles/${id}`).body; return new Set([...role.direct, ...role.selected, ...role.inherited.map(row => row.id)]); };
  const under = permissionTreeFixture().permissions.filter(row => row.serviceId === 'finance');
  const expected = ['owner', 'admin', 'member'].map(id => under.filter(row => held(id).has(row.id)).length);
  // The fixture is shaped like the server: the owner gives all of it, a member not all.
  expect(expected[0]).toBe(under.length);
  expect(expected[2]).toBeLessThan(under.length);
  // The role page's own count for the service.
  ['owner', 'admin', 'member'].forEach((id, index) => {
    const app = answer(`api/v1/admin/access/roles/${id}`).body.covers.apps.find(row => row.serviceId === 'finance');
    expect(app?.count ?? 0).toBe(expected[index]);
  });
  // The tree's figures beside the group that holds only this service.
  open('/admin/access/permissions');
  const money = [...document.querySelectorAll('.access-tree-about tbody tr')].find(row => row.textContent.startsWith('Money'));
  expect([...money.children].slice(3, 6).map(cell => Number(cell.textContent))).toEqual(expected);
  cleanup();
  // The branch's page.
  open(branchTo('permission', 'money/finance'));
  const roles = within(screen.getByRole('region', { name: 'Roles that give it' }));
  const said = name => [...roles.getByRole('link', { name }).closest('tr').children][1].textContent;
  expect(said('Owner')).toBe(`all ${under.length}`);
  expect(said('Administrator')).toBe(expected[1] === under.length ? `all ${under.length}` : `${expected[1]} of ${under.length}`);
  if (expected[2] === 0) expect(roles.queryByRole('link', { name: 'Member' })).toBeNull();
  else expect(said('Member')).toBe(`${expected[2]} of ${under.length}`);
});

it('goes to the branch above on Left from a row the page keeps open, instead of swallowing the key', () => {
  open(linkTo({ kind: 'permission', id: 'finance.reports.read' }));
  // The rows that lead to the permission whose page is shown stay open whatever was closed by hand.
  const held = pane('Permissions').getByRole('button', { name: 'reports' });
  expect(held.getAttribute('aria-expanded')).toBe('true');
  const above = held.closest('ul').closest('li').querySelector(':scope > .access-tree__row > .access-tree__name');
  expect(above.textContent).toMatch(/^finance/);
  held.focus();
  fireEvent.keyDown(held, { key: 'ArrowLeft' });
  expect(held.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(above);
});

it('shows one address with separate current and reachable methods in the tree', () => {
  open(linkTo({ kind: 'operation', id: 'media.queue.get' }));
  const nav = pane('APIs');
  const get = nav.getByRole('link', { name: 'GET /api/v1/media/queue' });
  const post = nav.getByRole('link', { name: 'POST /api/v1/media/queue' });
  const row = get.closest('.access-tree__row--leaf');
  expect(post.closest('.access-tree__row--leaf')).toBe(row);
  const branch = row.parentElement.closest('li');
  const labels = [...branch.querySelectorAll('.access-tree__branch-name, .access-request__path')].map(item => item.textContent);
  expect(labels).toEqual(['/media/queue', '/media/queue/:id']);
  expect(row.querySelector('[role="group"]').getAttribute('aria-label')).toBe('/api/v1/media/queue');
  expect(row.textContent).not.toContain('/api/v1');
  expect(get.querySelector('.access-request__method').textContent).toBe('GET');
  expect(get.getAttribute('aria-current')).toBe('page');
  expect(post.hasAttribute('aria-current')).toBe(false);
  expect(post.getAttribute('href')).toBe(linkTo({ kind: 'operation', id: 'media.queue.post' }));
  get.focus();
  fireEvent.keyDown(get, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(post);
  fireEvent.click(post);
  expect(address()).toBe('/admin/access/operation/media.queue.post');
  expect(post.getAttribute('aria-current')).toBe('page');
  expect(get.hasAttribute('aria-current')).toBe(false);
});

it('keeps each permission with its method when several methods have the same address', () => {
  open(branchTo('operation', 'media/media'));
  const table = section('Contains');
  const get = table.getByRole('link', { name: 'GET /api/v1/media/queue' });
  const post = table.getByRole('link', { name: 'POST /api/v1/media/queue' });
  expect(get.closest('tr').textContent).toContain('media.queue.read');
  expect(post.closest('tr').textContent).toContain('media.queue.write');
  expect(get.closest('tr').textContent).not.toContain('media.queue.write');
  expect(get.closest('table').textContent).not.toContain('/api/v1/');
  expect([...get.closest('table').querySelectorAll('.access-request__path')].filter(element => element.textContent === '/media/queue')).toHaveLength(1);
});

it.each([
  ['APIs', 'apis', 'Media', 'media'],
  ['Views', 'views', 'Media', 'media'],
  ['Permissions', 'permissions', 'Money', 'finance'],
])('lets a phone expand a branch in %s in place or open its page by name', (title, list, domain, branch) => {
  room(false);
  const start = '/admin/access/' + list;
  open(start);
  const tree = pane(title);
  const control = name => tree.getByRole('button', { name });
  fireEvent.click(control('Collapse ' + domain));
  expect(address()).toBe(start);
  expect(tree.queryByRole('button', { name: branch })).toBeNull();
  const disclosure = control('Expand ' + domain);
  disclosure.focus();
  fireEvent.click(disclosure);
  expect(disclosure.getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(disclosure);
  expect(address()).toBe(start);
  expect(control(branch)).toBeTruthy();
  fireEvent.keyDown(disclosure, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(control(branch));
  fireEvent.click(control(branch));
  expect(address()).toMatch(new RegExp('^' + start + '\\?at='));
});

it('lets a phone reach all the methods with only the disclosures, leaving the address alone', () => {
  room(false);
  open('/admin/access/apis');
  const tree = pane('APIs');
  fireEvent.click(tree.getByRole('button', { name: 'Expand media' }));
  expect(address()).toBe('/admin/access/apis');
  fireEvent.click(tree.getByRole('button', { name: '/media/queue' }));
  expect(tree.getByRole('link', { name: 'POST /api/v1/media/queue' })).toBeTruthy();
  expect(address()).toBe('/admin/access/apis');
});

it('shares the address in the coverage summary as well and links every method', () => {
  open('/admin/access/apis');
  const list = section('Not covered');
  const paths = [...document.querySelectorAll('.access-tree-about__few .access-request__path')].map(item => item.textContent);
  expect(paths.filter(path => path === '/hardware/sessions')).toHaveLength(1);
  expect(paths.filter(path => path === '/hardware/sessions/:id')).toHaveLength(1);
  const get = list.getByRole('link', { name: 'GET /api/v1/hardware/sessions' });
  const remove = list.getByRole('link', { name: 'DELETE /api/v1/hardware/sessions' });
  expect(get.closest('li')).toBe(remove.closest('li'));
  expect(get.getAttribute('href')).not.toBe(remove.getAttribute('href'));
  expect(list.getAllByRole('link')).toHaveLength(7);
});

it('presents services with branches first in both the tree and group detail', () => {
  const path = 'api/v1/admin/access/operation-tree?channel=http';
  const outline = structuredClone(answer(path).body);
  const group = outline.groups.find(entry => entry.id === 'media');
  const service = group.services[0];
  group.services.unshift({ id: 'basic', operations: 1, item: { id: 'basic.get', channel: 'http', operation: 'GET /api/v1/basic', area: 'basic' } });
  open(branchTo('operation', 'media'), { ['=' + path]: outline });
  const nav = pane('APIs');
  const simple = nav.getByRole('link', { name: 'GET /api/v1/basic' });
  const branch = nav.getByRole('button', { name: service.id });
  expect(Boolean(branch.compareDocumentPosition(simple) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  expect(section('Contains').getAllByRole('link').map(link => link.textContent)).toEqual([service.id, 'basic']);
});

const coreRows = 'api/v1/admin/access/operation-tree?channel=http&group=core&rows=1';
const cutCore = { total: 1001, items: [answer(coreRows).body.items.find(row => row.id === 'status.ping')] };
const summaryPage = () => document.querySelector('.access-shell__page');

it.each(['open', 'refused', 'uncovered'])('on return from a failed %s group read shows the gap and retries the rows', show => {
  const route = '/admin/access/apis?show=' + show + '&at=core';
  const reload = vi.fn();
  resource.mockImplementation(fixtureResource({ ['=' + coreRows]: 503 }, { reload }));
  const { rerender } = render(inAccess(route));
  const page = within(summaryPage());
  expect(page.queryByText(TREE.shownNone[show])).toBeNull();
  expect(page.queryByText('0 APIs')).toBeNull();
  expect(page.getByText(/could not be read/)).toBeTruthy();
  fireEvent.click(page.getByRole('button', { name: 'Retry' }));
  expect(reload).toHaveBeenCalledTimes(1);
  resource.mockImplementation(fixtureResource());
  rerender(inAccess(route));
  expect(page.queryByText(/could not be read/)).toBeNull();
  expect(page.getByText(/\d+ APIs/)).toBeTruthy();
});

it('on return from a cut group read keeps the rows without claiming a total or a definitive empty', () => {
  open('/admin/access/apis?show=open&at=core', { ['=' + coreRows]: cutCore });
  const page = within(summaryPage());
  expect(page.getByRole('link', { name: 'GET /api/v1/ping' })).toBeTruthy();
  expect(page.queryByText('1 APIs')).toBeNull();
  expect(page.getByText(/Only the first/)).toBeTruthy();
  cleanup();
  open('/admin/access/apis?show=refused&at=core', { ['=' + coreRows]: cutCore });
  expect(screen.queryByText(TREE.shownNone.refused)).toBeNull();
  expect(screen.queryByText('0 APIs')).toBeNull();
  expect(screen.getByText(/Only the first/)).toBeTruthy();
});

it.each([503, cutCore])('on return from incomplete rows avoids definitive group and catalog counts in the summary', result => {
  open('/admin/access/apis', { ['=' + coreRows]: result });
  const page = within(summaryPage());
  const group = page.getByRole('rowheader', { name: 'Station core' }).closest('tr');
  const total = page.getByRole('rowheader', { name: 'All APIs' }).closest('tr');
  for (const row of [group, total]) {
    expect([...row.cells].slice(-3).map(cell => cell.textContent)).toEqual(['?', '?', '?']);
  }
  expect(page.getByText(result === 503 ? /could not be read/ : /Only the first/)).toBeTruthy();
  if (result === 503) expect(page.getByRole('button', { name: 'Retry' })).toBeTruthy();
});

it.each(['apis', 'permissions', 'views'])('on return to the %s catalog carries the filter through its summary and branch links', path => {
  const list = '/admin/access/' + path;
  open(list + '?q=media');
  const group = () => within(summaryPage()).getByRole('link', { name: 'Media' });
  fireEvent.click(group());
  expect(new URLSearchParams(address().split('?')[1]).get('q')).toBe('media');
  const branch = section('Contains').getAllByRole('link').find(link => link.href.includes('at='));
  expect(new URL(branch.href).searchParams.get('q')).toBe('media');
  fireEvent.click(branch);
  expect(new URLSearchParams(address().split('?')[1]).get('q')).toBe('media');
});

it('on return from a filtered state keeps its query in group, service and all-group links', () => {
  open('/admin/access/apis?q=media');
  const page = within(summaryPage());
  fireEvent.click(page.getByRole('link', { name: 'Station core' }).closest('tr').querySelector('a[href*="show=open"]'));
  expect(new URLSearchParams(address().split('?')[1]).get('q')).toBe('media');
  const service = page.getByRole('link', { name: 'hardware' });
  const all = page.getByRole('link', { name: 'All APIs' });
  for (const link of [service, all]) expect(new URL(link.href).searchParams.get('q')).toBe('media');
  fireEvent.click(all);
  expect(new URL(page.getByRole('link', { name: 'Station core' }).href).searchParams.get('q')).toBe('media');
});

it('on return from a phone branch keeps its filter and API type', () => {
  room(false);
  open('/admin/access/apis?type=live&at=media&q=media');
  const back = within(summaryPage()).getByRole('link', { name: 'All APIs' });
  expect(new URL(back.href).searchParams.get('q')).toBe('media');
  expect(new URL(back.href).searchParams.get('type')).toBe('live');
});

it('on return from a failed refresh keeps known rows with a warning and no exact count', () => {
  const route = '/admin/access/apis?show=open&at=core';
  const { rerender } = open(route);
  const previous = fixtureResource();
  const failed = fixtureResource({ ['=' + coreRows]: 503 });
  resource.mockImplementation(path => path === coreRows ? { ...failed(path), data: previous(path).data } : previous(path));
  rerender(inAccess(route));
  const page = within(summaryPage());
  expect(page.getByRole('link', { name: 'GET /api/v1/ping' })).toBeTruthy();
  expect(page.getByText(/could not be read/)).toBeTruthy();
  expect(page.queryByText(/\d+ APIs/)).toBeNull();
});

it('on return to a partial group keeps the known service counts without asserting permission totals', () => {
  open('/admin/access/apis?at=core', { ['=' + coreRows]: cutCore });
  expect(screen.getByText(/Only the first/)).toBeTruthy();
  expect(section('Permissions these need').queryByText('none')).toBeNull();
  const service = section('Contains').getByRole('link', { name: 'hardware' }).closest('tr');
  expect(service.cells[2].textContent).toBe('?');
});

it('on return to a mixed result keeps known rows and marks the unread group', () => {
  open('/admin/access/apis?show=open', { ['=api/v1/admin/access/operation-tree?channel=http&group=media&rows=1']: 503 });
  const page = within(summaryPage());
  expect(page.getByRole('link', { name: 'GET /api/v1/ping' })).toBeTruthy();
  expect(page.getByText(/Media could not be read/)).toBeTruthy();
  expect(page.queryByText(/\d+ APIs/)).toBeNull();
  expect(page.getByRole('button', { name: 'Retry' })).toBeTruthy();
});
