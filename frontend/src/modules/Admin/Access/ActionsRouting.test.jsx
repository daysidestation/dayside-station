import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { configure, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { actionFixture, currentModel, policyNow } from './accessFixtures.js';
import { inAccess } from './accessTestKit.jsx';

const read = vi.hoisted(() => vi.fn());
const explorer = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: read, daysideApiResponse: vi.fn() }));
vi.mock('../Explorer/useExplorerCatalog.js', () => ({ useExplorerCatalog: explorer }));

const base = '/admin/access';
const looking = () => screen.findByRole('combobox', { name: 'Looking at' });
const search = () => screen.getByRole('searchbox', { name: /Find an action/ });
const button = name => screen.getByRole('button', { name });
const open = path => render(inAccess(base + path));

beforeEach(() => {
  configure({ asyncUtilTimeout: 1500 });
  const fixture = actionFixture();
  read.mockImplementation(path => {
    const result = fixture.read(path);
    if (path.includes('/permissions/')) return { ...result, operations: fixture.entries.filter(entry => entry.action === result.id) };
    return result;
  });
  explorer.mockReturnValue({ catalog: null });
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })));
});
afterEach(() => {
  configure({ asyncUtilTimeout: 15000 });
  cleanup();
  vi.unstubAllGlobals();
  read.mockReset();
  explorer.mockReset();
  sessionStorage.clear();
});

it('offers seven places and one search shortcut on the map, and full Access search elsewhere', async () => {
  open('');
  const bar = within(screen.getByRole('navigation', { name: 'Access' }));
  expect(bar.getAllByRole('link').map(link => link.textContent)).toEqual([
    'Overview', 'People', 'Screens', 'Services', 'Actions', 'Warnings', 'History',
  ]);
  expect(screen.getByRole('searchbox', { name: 'Search access' })).toBeTruthy();
  fireEvent.click(bar.getByRole('link', { name: 'Actions' }));
  await looking();
  expect(screen.getAllByRole('searchbox')).toEqual([search()]);
  fireEvent.keyDown(document.body, { key: '/' });
  expect(document.activeElement).toBe(search());
});

it('opens the single Overview count in Actions and reaches the roles through Looking at', async () => {
  const fixture = actionFixture();
  const roles = currentModel().index.roles;
  fixture.model.index.roles = roles;
  fixture.model.counts.roles = roles.length;
  const policy = policyNow({ revision: fixture.model.policyRevision });
  read.mockImplementation(path => path === 'api/v1/admin/access' ? policy : fixture.read(path));
  open('');
  const kinds = await screen.findByRole('navigation', { name: 'In this household' });
  const link = within(kinds).getByRole('link', { name: 'Actions 6' });
  expect(link.getAttribute('href')).toBe(base + '/actions');
  fireEvent.click(link);
  const picker = await looking();
  expect(picker.value).toBe('everyone');
  expect(button('All').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('heading', { name: 'Actions' }).parentElement.textContent).toContain('6 actions');
  fireEvent.change(picker, { target: { value: 'roles' } });
  const table = await screen.findByRole('table');
  expect(within(table).getByRole('link', { name: 'Helper' }).getAttribute('href')).toBe(base + '/actions?who=role%3Ahelper');
  expect(screen.getByRole('combobox', { name: 'Looking at' }).value).toBe('roles');
});

it.each([
  ['/permissions?q=tag&at=services/nfc', 'All', 'tag', /Map a tag/],
  ['/permission?q=tag', 'All', 'tag', /Map a tag/],
  ['/views?q=free&show=open&at=services/nfc', 'Pages', 'free', /Welcome/],
  ['/views?show=refused', 'Pages', '', /Closed/],
  ['/apis?show=uncovered', 'APIs', '', /self/i],
  ['/operation?type=live&q=updated', 'APIs', 'updated', /tags:updated/],
  ['/apis?type=command&q=list', 'APIs', 'list', /tags list/],
  ['/apis?type=job&q=sync', 'APIs', 'sync', /tags.sync/],
  ['/apis?type=http&q=tags&at=services/nfc', 'APIs', 'tags', /wide/],
  ['?kind=operation&channel=cli&q=list', 'APIs', 'list', /tags list/],
  ['?kind=view&q=free', 'Pages', 'free', /Welcome/],
  ['?kind=permission&q=secret', 'All', 'secret', /See a secret/],
])('opens %s with the requested mode, search and branch', async (path, mode, query, title) => {
  open(path);
  await looking();
  expect(button(mode).getAttribute('aria-pressed')).toBe('true');
  expect(search().value).toBe(query);
  expect(document.body.textContent).toMatch(title);
  expect(screen.getByRole('link', { name: 'Actions' }).getAttribute('aria-current')).toBe('page');
});

it('opens the old permission detail once and keeps its query when returning', async () => {
  open('/permission/nfc.tags.map?q=tag&at=services/nfc');
  await looking();
  expect(button(/^Map a tag/).getAttribute('aria-expanded')).toBe('true');
  expect(search().value).toBe('tag');
  fireEvent.click(screen.getByRole('button', { name: /Who has it/ }));
  await waitFor(() => expect(read.mock.calls.filter(([path]) => path.endsWith('/permissions/nfc.tags.map'))).toHaveLength(1));
});

it.each([false, true])('preserves one literal percent and slash in the old API variant, Explorer enabled %s', async enabled => {
  explorer.mockReturnValue({ catalog: enabled ? {} : null });
  open('/operation/tags%2Fone%252F~wide?type=http&q=tags&at=services/nfc');
  await looking();
  expect(screen.getByText('POST')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Who has it/ }));
  await waitFor(() => expect(read.mock.calls.filter(([path]) => path.includes('/operations/'))).toHaveLength(1));
  expect(read.mock.calls.filter(([path]) => path.includes('/operations/')).map(([path]) => path))
    .toEqual(['api/v1/admin/access/operations/tags%2Fone%252F~wide']);
  expect(screen.queryByRole('link', { name: /explorer/i })?.getAttribute('href')).toBe(
    enabled ? '/admin/developer/api-explorer?operation=tags%2Fone%252F~wide' : undefined);
  fireEvent.click(screen.getByRole('link', { name: /back/i }));
  expect(search().value).toBe('tags');
  expect(button('APIs').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('link', { name: /wide/ })).toBeTruthy();
});

it('returns from a browser entry to Pages', async () => {
  open('/operation/tags.page?q=tags');
  await looking();
  fireEvent.click(screen.getByRole('link', { name: /back/i }));
  expect(button('Pages').getAttribute('aria-pressed')).toBe('true');
  expect(button(/Tags/)).toBeTruthy();
});
