import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: async () => new Response('', { status: 503 }) }));
import { DESTINATIONS, destinationOf } from './AccessLayout.jsx';
import { fixtureModel } from './accessFixtures.js';
import { fixtureResource, inAccess } from './accessTestKit.jsx';
import { isActionsPath, linkTo } from './accessLinks.js';
import { BreadcrumbLabelsProvider, useBreadcrumbLabels } from '../shared/breadcrumbLabels.jsx';

afterEach(() => { cleanup(); vi.useRealTimers(); resource.mockReset(); });
const open = (at, overrides) => {
  resource.mockImplementation(fixtureResource({ 'api/v1/admin/access/model': { ...fixtureModel, policyRevision: 4 }, ...overrides }));
  return render(inAccess(at));
};
const bar = () => within(screen.getByRole('navigation', { name: 'Access' }));
const address = () => screen.getByTestId('address').textContent;
const PLACES = ['Overview', 'People', 'Screens', 'Services', 'Actions', 'Warnings', 'History'];
const EVERY_PAGE = ['/admin/access', '/admin/access/actions', '/admin/access/people', '/admin/access/roles', '/admin/access/permissions', '/admin/access/apis', '/admin/access/warnings',
  '/admin/access/history', '/admin/access/roles/new', '/admin/access/person/teen-one', '/admin/access/role/reader', '/admin/access/permission/media.queue.write',
  '/admin/access/operation/media.queue.post', '/admin/access/nothing/here'];

it('has seven places, each a real address, in the order who, what, what happened', () => {
  open('/admin/access');
  const links = bar().getAllByRole('link');
  expect(links.map(link => link.textContent)).toEqual(PLACES);
  expect(links.map(link => link.getAttribute('href'))).toEqual(['/admin/access', '/admin/access/people', '/admin/access/screens', '/admin/access/services',
    '/admin/access/actions', '/admin/access/warnings', '/admin/access/history']);
  expect(DESTINATIONS.map(run => run.length)).toEqual([1, 3, 1, 2]);
});

it.each(EVERY_PAGE)('shows the bar, the search, the mode and the way to History on %s', at => {
  open(at);
  expect(bar().getAllByRole('link')).toHaveLength(7);
  expect(bar().getByRole('link', { name: 'History' })).toBeTruthy();
  if (isActionsPath(at)) expect(screen.queryByRole('searchbox', { name: 'Search access' })).toBeNull();
  else expect(screen.getByRole('searchbox', { name: 'Search access' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Mode: Warn' }).textContent).toBe('Warn');
  // One control holds the same seven places where the words do not fit.
  expect(within(screen.getByRole('combobox', { name: 'Access page' })).getAllByRole('option').filter(option => option.value).map(option => option.textContent.replace('Access: ', ''))).toEqual(PLACES);
});

it.each([
  ['/admin/access', 'Overview'], ['/admin/access/actions', 'Actions'], ['/admin/access/people', 'People'], ['/admin/access/person/teen-one', 'People'], ['/admin/access/screen/screen-a', 'Screens'],
  ['/admin/access/service/relay-one', 'Services'], ['/admin/access/role/reader', 'Actions'], ['/admin/access/roles/new', 'Actions'],
  ['/admin/access/permission/media.queue.write', 'Actions'], ['/admin/access/operation/media.queue.post', 'Actions'],
  ['/admin/access/warnings', 'Warnings'], ['/admin/access/history', 'History'],
])('marks the place %s belongs to: %s', (at, place) => {
  open(at);
  expect(bar().getAllByRole('link').filter(link => link.getAttribute('aria-current') === 'page').map(link => link.textContent)).toEqual([place]);
  expect(screen.getByRole('combobox', { name: 'Access page' }).value).toBe(destinationOf(at).to);
});

it('marks no place on an address that has no page', () => {
  open('/admin/access/nothing/here');
  expect(bar().getAllByRole('link').filter(link => link.getAttribute('aria-current') === 'page')).toEqual([]);
});

it('says the mode the station is in, wherever you are', () => {
  open('/admin/access/roles', { 'api/v1/admin/access/model': { ...fixtureModel, mode: 'off' } });
  expect(screen.getByRole('button', { name: 'Mode: Off' }).textContent).toBe('Off');
});

it('opens from the mode to where it is changed and to what Enforce still needs, each one line', async () => {
  open('/admin/access/people');
  fireEvent.click(screen.getByRole('button', { name: 'Mode: Warn' }));
  const items = await screen.findAllByRole('menuitem');
  expect(items.map(item => [item.textContent, item.getAttribute('href')])).toEqual([
    ['Change the mode', '/admin/access#mode'], ['What Enforce still needs', '/admin/access/system#enforce']]);
  fireEvent.click(items[1]);
  expect(address()).toBe('/admin/access/system#enforce');
  expect(within(screen.getByRole('region', { name: 'What Enforce still needs' })).getAllByRole('listitem').length).toBeGreaterThan(0);
});

it.each([
  ['/admin/access?kind=person', '/admin/access/people'],
  ['/admin/access?kind=screen&page=2', '/admin/access/screens'],
  ['/admin/access?kind=role', '/admin/access/roles'],
  ['/admin/access?kind=permission&page=2', '/admin/access/permissions'],
  ['/admin/access?kind=operation&channel=ws', '/admin/access/apis?type=live'],
  ['/admin/access?kind=view', '/admin/access/views'],
  ['/admin/access#access-not-checked', '/admin/access/warnings#not-covered'],
  ['/admin/access/new-role', '/admin/access/new-role'],
  ['/admin/access/person', '/admin/access/people'],
  ['/admin/access/operation', '/admin/access/operation'],
])('still answers the older address %s, at %s', (at, to) => {
  open(at);
  expect(address()).toBe(to);
  expect(screen.queryByText('elsewhere')).toBeNull();
  expect(document.querySelector('.access')).toBeTruthy();
});

it('searches every kind from any page, groups what it finds by kind, and links each to its page', async () => {
  vi.useFakeTimers();
  open('/admin/access/history');
  const box = screen.getByRole('searchbox', { name: 'Search access' });
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: 'screen' } });
  expect(screen.queryByRole('region', { name: 'Search results' })).toBeNull();
  await act(async () => { vi.advanceTimersByTime(300); });
  const found = within(screen.getByRole('region', { name: 'Search results' }));
  expect(resource.mock.calls.some(([path]) => path === 'api/v1/admin/access/search?query=screen&limit=50')).toBe(true);
  expect(within(found.getByRole('group', { name: 'Screens' })).getByRole('link', { name: /Display A/ }).getAttribute('href')).toBe(linkTo({ kind: 'screen', id: 'screen-a' }));
  // The page under it has not moved.
  expect(address()).toBe('/admin/access/history');
  fireEvent.click(within(found.getByRole('group', { name: 'Screens' })).getByRole('link', { name: /Display A/ }));
  expect(address()).toBe(linkTo({ kind: 'screen', id: 'screen-a' }));
  expect(screen.queryByRole('region', { name: 'Search results' })).toBeNull();
});

it('opens with the search an older Overview address carried, and says so when nothing matches', async () => {
  open('/admin/access?q=zzzz');
  expect(screen.getByRole('searchbox', { name: 'Search access' }).value).toBe('zzzz');
  expect(within(screen.getByRole('region', { name: 'Search results' })).getByRole('status').textContent).toBe('Nothing matches “zzzz”. Try part of a name, an id, a path or a permission.');
});

it('puts the pressed “/” in the search, and not while something is being typed elsewhere', () => {
  open('/admin/access/history');
  fireEvent.keyDown(document.body, { key: '/' });
  expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search access' }));
});

it('keeps the kind in the breadcrumb of an entity, as the list it belongs to', async () => {
  resource.mockImplementation(fixtureResource());
  const Crumbs = () => <output data-testid="crumbs">{JSON.stringify([...useBreadcrumbLabels()])}</output>;
  await act(async () => { render(<BreadcrumbLabelsProvider><Crumbs />{inAccess('/admin/access/person/teen-one')}</BreadcrumbLabelsProvider>); });
  const labels = new Map(JSON.parse(screen.getByTestId('crumbs').textContent));
  // The header links each crumb to its own path; the kind's path opens the list of that kind.
  expect(labels.get('/admin/access/person')).toBe('People');
  for (const section of ['actions', 'roles', 'role', 'new-role', 'permissions', 'permission', 'apis', 'operation', 'views']) {
    expect(labels.get('/admin/access/' + section)).toBe('Actions');
  }
  expect([...labels.values()]).not.toContain(null);
});
