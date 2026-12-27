import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
import PermissionTree from './AccessTree.jsx';
import { permissionTreeFixture } from './accessFixtures.js';
import { fixtureResource, hrefs, inAdmin } from './accessTestKit.jsx';
import { linkTo } from './accessLinks.js';

// These specs start from a tree somebody has closed: what a first visit shows has its own spec below.
const closeAll = () => { for (const name of ['permission', 'operation.http', 'operation.spa', 'operation.job', 'operation.ws', 'operation.cli']) window.sessionStorage.setItem(`access.tree.open.${name}`, '[]'); };
beforeEach(() => { window.sessionStorage.clear(); closeAll(); });
afterEach(cleanup);
const TREE = 'api/v1/admin/access/permission-tree';
const open = ({ query = '', overrides } = {}) => {
  resource.mockImplementation(fixtureResource(overrides));
  return render(inAdmin(<PermissionTree query={query} />));
};
const branch = name => screen.getByRole('button', { name });
const figures = row => [...row.querySelectorAll('.access-tree__figure')].map(cell => `${cell.textContent} ${cell.dataset.label}`);
const rowOf = element => element.closest('.access-tree__row');

it('starts with every group closed, each saying what is under it', () => {
  const { container } = open();
  const total = permissionTreeFixture().permissions.length;
  expect(screen.getByRole('status').textContent).toBe(`${total} permissions in 6 groups`);
  expect(screen.getAllByRole('button', { expanded: false }).map(button => button.querySelector('.access-tree__group-name').textContent))
    .toEqual(['Station core', 'Shared services', 'Media', 'Learning', 'Wellness', 'Money']);
  expect(hrefs(container)).toEqual([]);
  // Money: twelve nouns, read and write. The owner and the administrator give all of it by their rule; a member none.
  // Each effect is counted by its own name, and one that does not occur has no column.
  expect(figures(rowOf(branch(/Money/)))).toEqual(['24 permissions', '24 read', '12 write', '12 sensitive',
    '24 owner', '24 admin', '0 member', '88 APIs and views']);
  expect(container.querySelector('.access-tree__head-span--effects').textContent).toBe('EffectsReadWrite');
  expect(branch(/Money/).querySelector('.access-tree__names').textContent).toBe('finance');
  expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
});

it('opens a group to the parts of the id, then to the permission with its own facts and a link to its page', () => {
  const { container } = open();
  fireEvent.click(branch(/Money/));
  expect(branch(/Money/).getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(branch('finance'));
  expect(figures(rowOf(branch('reports')))).toEqual(['2 permissions', '2 read', '1 write', '1 sensitive', '2 owner', '2 admin', '0 member', '7 APIs and views']);
  fireEvent.click(branch('reports'));
  const leaf = container.querySelector(`a[href="${linkTo({ kind: 'permission', id: 'finance.reports.read' })}"]`);
  expect(leaf.textContent).toBe('finance.reports.read');
  expect(leaf.querySelector('.access-tree__prefix').textContent).toBe('finance.reports.');
  const row = within(rowOf(leaf));
  const effectsOf = row => [...row.querySelectorAll('.access-tree__effect')].map(cell => cell.textContent);
  expect(effectsOf(rowOf(leaf))).toEqual(['read']);
  expect(row.getByText('Owner, Admin')).toBeTruthy();
  expect(figures(rowOf(leaf))).toEqual(['2 APIs and views']);
  // Two administrators by role and two people by a personal grant.
  expect(rowOf(leaf).querySelector('.access-tree__held').textContent).toBe('4 people');
  const write = rowOf(container.querySelector(`a[href="${linkTo({ kind: 'permission', id: 'finance.reports.write' })}"]`));
  expect(within(write).getByText('sensitive')).toBeTruthy();
  // Sensitive, and still given by the owner and the administrator: their rule covers it.
  expect(within(write).getByText('Owner, Admin')).toBeTruthy();
  expect(effectsOf(write)).toEqual(['read', 'write']);
});

it('expands and collapses everything', () => {
  const { container } = open();
  fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
  expect(container.querySelectorAll('.access-tree__row--leaf')).toHaveLength(permissionTreeFixture().permissions.length);
  expect(screen.queryAllByRole('button', { expanded: false })).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
  expect(container.querySelectorAll('.access-tree__row--leaf')).toHaveLength(0);
  expect(screen.getAllByRole('button', { expanded: false })).toHaveLength(6);
});

it('a filter keeps what matches with the rows above it, opens them, and counts only what is kept', () => {
  const { container } = open({ query: 'reports write' });
  expect(screen.getByRole('status').textContent).toMatch(/^6 of \d+ permissions match, in 6 groups$/);
  expect([...container.querySelectorAll('.access-tree__row--leaf a')].map(link => link.textContent))
    .toEqual(['hardware', 'iam', 'media', 'school', 'fitness', 'finance'].map(service => `${service}.reports.write`));
  expect(figures(rowOf(branch(/Wellness/)))[0]).toBe('1 permission');
  // A row closed by hand stays closed until the filter changes.
  fireEvent.click(branch(/Wellness/));
  expect(container.querySelectorAll('.access-tree__row--leaf')).toHaveLength(5);
  cleanup();
  open({ query: 'no-such-thing' });
  expect(screen.getByText(/Nothing matches “no-such-thing”/)).toBeTruthy();
});

it('remembers what was open for the visit, so coming back shows the same tree', () => {
  open();
  fireEvent.click(branch(/Money/));
  fireEvent.click(branch('finance'));
  fireEvent.click(branch('reports'));
  cleanup();
  const { container } = open();
  expect(branch(/Money/).getAttribute('aria-expanded')).toBe('true');
  expect(branch(/Wellness/).getAttribute('aria-expanded')).toBe('false');
  expect(container.querySelectorAll('.access-tree__row--leaf')).toHaveLength(2);
  // A filter does not overwrite what was open before it.
  cleanup();
  open({ query: 'queue' });
  cleanup();
  open();
  expect(container.ownerDocument.querySelectorAll('.access-tree__row--leaf')).toHaveLength(2);
});

it('shows “?” with the reason for holders it could not count, never a number', () => {
  const { container } = open({ overrides: { [TREE]: permissionTreeFixture({ reasons: { people: 'member_list_unreadable' } }) } });
  expect(screen.getByText('People who can use each permission show “?” because the household’s people could not be read.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
  const held = [...container.querySelectorAll('.access-tree__row--leaf .access-tree__held')];
  expect(held.every(cell => cell.querySelector('.access__unknown-figure')?.textContent === '?')).toBe(true);
  expect(held.some(cell => /people|person|nobody/.test(cell.textContent))).toBe(false);
});

it('says so when the tree is refused or cannot be read', () => {
  open({ overrides: { [TREE]: 403 } });
  expect(screen.getByRole('alert').textContent).toMatch(/Only an administrator can read the access model/);
  cleanup();
  open({ overrides: { [TREE]: 503 } });
  expect(screen.getByRole('alert').textContent).toMatch(/The permissions could not be loaded/);
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
});

// ---- APIs and UI views --------------------------------------------------------
import { OperationTree } from './AccessTree.jsx';
const openOperations = (props = {}, overrides) => {
  resource.mockImplementation(fixtureResource(overrides));
  return render(inAdmin(<OperationTree {...props} />));
};
const asked = () => resource.mock.calls.map(([path]) => path).filter(path => String(path).includes('operation-tree'));

it('outlines the APIs by group and service with counts, and reads no operations until a service is opened', () => {
  resource.mockClear();
  const { container } = openOperations();
  expect(screen.getByRole('status').textContent).toMatch(/^\d+ APIs, in 6 groups$/);
  expect(figures(rowOf(branch(/Money/)))).toEqual(['84 APIs']);
  fireEvent.click(branch(/Money/));
  expect(figures(rowOf(branch('finance')))).toEqual(['84 APIs']);
  expect(asked().every(path => !path.includes('rows=1'))).toBe(true);
  expect(container.querySelectorAll('.access-tree__row--leaf')).toHaveLength(0);
  fireEvent.click(branch('finance'));
  expect(asked()).toContain('api/v1/admin/access/operation-tree?channel=http&group=money&service=finance&rows=1');
  // Twelve nouns of seven operations each: a list and its items are one path prefix, with a row of its own.
  expect(figures(rowOf(branch('/finance/reports')))).toEqual(['7 APIs']);
  fireEvent.click(branch('/finance/reports'));
  const leaf = container.querySelector(`a[href="${linkTo({ kind: 'operation', id: 'finance.reports.get.one' })}"]`);
  expect(leaf.getAttribute('aria-label')).toBe('GET /api/v1/finance/reports/:id');
  expect(leaf.querySelector('.access-request__method').textContent).toBe('GET');
  expect(leaf.querySelector('.access-request__path').innerHTML).toBe('/finance/<wbr>reports/<wbr>:id');
  expect(hrefs(rowOf(leaf))).toContain(linkTo({ kind: 'permission', id: 'finance.reports.read' }));
});

it('lists UI views under the same groups, each linking to its page', () => {
  const { container } = openOperations({ channel: 'spa' });
  expect(screen.getByRole('status').textContent).toMatch(/^\d+ views, in 6 groups$/);
  fireEvent.click(branch(/Wellness/));
  fireEvent.click(branch('fitness'));
  expect(hrefs(container)).toContain(linkTo({ kind: 'view', id: 'browser.fitness' }));
  expect(asked()).toContain('api/v1/admin/access/operation-tree?channel=spa&group=wellness&service=fitness&rows=1');
});

it('a filter narrows the outline on the server; few matches open by themselves, many wait to be asked for', () => {
  resource.mockClear();
  const { container } = openOperations({ query: 'reports delete' });
  expect(screen.getByRole('status').textContent).toBe('12 APIs match, in 6 groups');
  expect(container.querySelectorAll('.access-tree__row--leaf')).toHaveLength(12);
  expect(asked()).toContain('api/v1/admin/access/operation-tree?channel=http&query=reports+delete&group=money&service=finance&rows=1');
  cleanup();
  resource.mockClear();
  openOperations({ query: 'api' });
  expect(asked().every(path => !path.includes('rows=1'))).toBe(true);
  expect(branch('finance').getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(branch('finance'));
  expect(asked().some(path => path.includes('service=finance&rows=1'))).toBe(true);
});

it('marks an operation that is open to anyone, closed, or not judged, and says when nothing matches', () => {
  const { container } = openOperations({ query: 'hardware sessions' });
  expect(within(container).getAllByText('not covered').length).toBeGreaterThan(0);
  cleanup();
  openOperations({ query: 'ping' });
  expect(screen.getByText('open to anyone')).toBeTruthy();
  expect(screen.getByText('no permission')).toBeTruthy();
  cleanup();
  openOperations({ query: 'no-such-thing' });
  expect(screen.getByText(/Nothing matches “no-such-thing”/)).toBeTruthy();
});

it('shows a service\'s only operation in the group itself, with nothing to open', () => {
  resource.mockClear();
  const { container } = openOperations({ channel: 'job' });
  fireEvent.click(branch(/Money/));
  expect(hrefs(container)).toEqual([linkTo({ kind: 'operation', id: 'job.finance.nightly' }), linkTo({ kind: 'permission', id: 'finance.settings.write' })]);
  expect(screen.queryByRole('button', { name: 'finance' })).toBeNull();
  expect(asked().every(path => !path.includes('rows=1'))).toBe(true);
});

it('says "?" and not "nobody" for a permission whose screens could not be counted', () => {
  const data = permissionTreeFixture({ reasons: { screens: 'pairings_unavailable' } });
  data.permissions = data.permissions.map(row => ({ ...row, holders: { people: 0, screens: null, services: 0 } }));
  const { container } = open({ query: 'reports', overrides: { [TREE]: data } });
  const held = [...container.querySelectorAll('.access-tree__row--leaf .access-tree__held')];
  expect(held.length).toBeGreaterThan(0);
  expect(held.every(cell => cell.textContent.includes('?') && !cell.textContent.includes('nobody'))).toBe(true);
});

it('"Expand groups" leaves an opened service open', () => {
  const { container } = openOperations();
  fireEvent.click(screen.getByRole('button', { name: /Money/ }));
  const closed = () => [...container.querySelectorAll('.access-tree__rows .access-tree__rows .access-tree__name[aria-expanded]')];
  const name = closed()[0].textContent;
  fireEvent.click(closed()[0]);
  const service = () => closed().find(button => button.textContent === name);
  expect(service().getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Expand groups' }));
  expect(service().getAttribute('aria-expanded')).toBe('true');
});

it('stands open to the first level under each group on a first visit, and as it was left after that', () => {
  window.sessionStorage.clear();
  resource.mockImplementation(fixtureResource());
  const first = render(inAdmin(<PermissionTree />));
  expect(screen.getAllByRole('button', { expanded: true }).map(button => button.querySelector('.access-tree__group-name')?.textContent))
    .toEqual(['Station core', 'Shared services', 'Media', 'Learning', 'Wellness', 'Money']);
  expect(screen.getByRole('button', { name: 'finance' }).getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: /Money/ }));
  first.unmount();
  render(inAdmin(<PermissionTree />));
  expect(screen.getByRole('button', { name: /Money/ }).getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByRole('button', { name: /Media/ }).getAttribute('aria-expanded')).toBe('true');
  cleanup();
  window.sessionStorage.clear();
  render(inAdmin(<OperationTree channel="http" />));
  expect(screen.getAllByRole('button', { expanded: true }).length).toBeGreaterThan(0);
});

it('beside a page shows names and one count, marks what is chosen, and tells the page which branch was picked', () => {
  const picked = [];
  resource.mockImplementation(fixtureResource());
  const { container } = render(inAdmin(<PermissionTree pane={{ at: 'money', leaf: null, onPick: node => { picked.push(node.key); return false; } }} />));
  expect(container.querySelector('.access-tree--pane')).toBeTruthy();
  expect(container.querySelector('.access-tree__head')).toBeNull();
  const money = screen.getByRole('button', { name: /^Money/ });
  expect(money.getAttribute('aria-current')).toBe('true');
  expect([...money.closest('.access-tree__row').querySelectorAll('.access-tree__figure')].map(cell => cell.textContent)).toEqual(['24']);
  // Closed and picked: it opens. Open and picked: it stays open, the page changes.
  fireEvent.click(money);
  expect(money.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'finance' }));
  fireEvent.click(screen.getByRole('button', { name: 'finance' }));
  expect(screen.getByRole('button', { name: 'finance' }).getAttribute('aria-expanded')).toBe('true');
  expect(picked).toEqual(['money', 'money/finance', 'money/finance']);
});
