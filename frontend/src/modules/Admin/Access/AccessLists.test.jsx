import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: async () => new Response('', { status: 503 }) }));
import { fixtureModel } from './accessFixtures.js';
import { fixtureResource, hrefs, inAccess } from './accessTestKit.jsx';
import { linkTo } from './accessLinks.js';

afterEach(() => { cleanup(); resource.mockReset(); });
const open = (at, overrides) => {
  resource.mockImplementation(fixtureResource(overrides));
  return render(inAccess(at));
};
const model = changes => ({ 'api/v1/admin/access/model': { ...fixtureModel, ...changes } });
const page = () => document.querySelector('.access--list');
const asked = () => resource.mock.calls.map(([path]) => path);

it('lists people, screens, services and roles from the summary without another request', () => {
  open('/admin/access/screens');
  expect(screen.getByRole('heading', { level: 1, name: 'Screens' })).toBeTruthy();
  expect(within(page()).getByRole('link', { name: 'panel-c' }).getAttribute('href')).toBe(linkTo({ kind: 'screen', id: 'panel-c' }));
  expect(within(page()).getByText('not paired')).toBeTruthy();
  expect(asked().some(path => String(path).includes('/search?'))).toBe(false);
  cleanup();
  open('/admin/access/people');
  expect(page().querySelectorAll('.access__rows > li').length).toBe(fixtureModel.counts.people);
});

it('offers a new role from the list of roles, and from no other list', () => {
  const { container } = open('/admin/access/roles');
  expect(within(page()).getByRole('link', { name: 'New role' }).getAttribute('href')).toBe('/admin/access/roles/new');
  expect(hrefs(container)).toContain(linkTo({ kind: 'role', id: 'member' }));
  cleanup();
  open('/admin/access/services');
  expect(within(page()).queryByRole('link', { name: 'New role' })).toBeNull();
});

it('does not list a kind whose count could not be computed as if there were none', () => {
  open('/admin/access/screens', model({ counts: { ...fixtureModel.counts, screens: null }, reasons: { screens: 'pairing_records_unreadable' }, index: { ...fixtureModel.index, screens: [] } }));
  expect(within(page()).getByRole('status').textContent).toBe('Screens cannot be listed: the pairing records could not be read.');
  expect(within(page()).queryByText('none')).toBeNull();
});

it('shows the permissions as one tree, filtered by what the address says', () => {
  open('/admin/access/permissions');
  expect(within(page()).getByRole('status').textContent).toBe(`${fixtureModel.counts.permissions} permissions in 6 groups`);
  expect(within(page()).queryByRole('button', { name: 'Next' })).toBeNull();
  expect(within(page()).getAllByRole('button', { expanded: false })).toHaveLength(6);
  expect(asked()).toContain('api/v1/admin/access/permission-tree');
  expect(within(page()).getByRole('searchbox').getAttribute('placeholder')).toBe('Filter permissions');
  cleanup();
  open('/admin/access/permissions?q=queue');
  expect(within(page()).getByRole('searchbox').value).toBe('queue');
});

it('shows the APIs as a tree of one type at a time, the type kept in the address, and the views on their own page', () => {
  open('/admin/access/apis?type=job');
  expect(within(page()).getByRole('status').textContent).toBe('6 scheduled jobs, in 6 groups');
  expect(asked()).toContain('api/v1/admin/access/operation-tree?channel=job');
  expect(within(page()).getByRole('radio', { name: 'Scheduled jobs' }).checked).toBe(true);
  fireEvent.click(within(page()).getByRole('radio', { name: 'Over HTTP' }));
  expect(screen.getByTestId('address').textContent).toBe('/admin/access/apis');
  expect(asked()).toContain('api/v1/admin/access/operation-tree?channel=http');
  cleanup();
  open('/admin/access/views');
  expect(within(page()).getByRole('status').textContent).toMatch(/^\d+ views, in 6 groups$/);
  expect(within(page()).queryByRole('radiogroup', { name: 'Type of API' })).toBeNull();
});
