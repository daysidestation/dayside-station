import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: async () => new Response('', { status: 503 }) }));
import { fixtureModel } from './accessFixtures.js';
import { fixtureResource, hrefs, inAccess } from './accessTestKit.jsx';
import { linkTo } from './accessLinks.js';
import { besideOf } from './AccessLayout.jsx';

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
  expect(within(page()).getByRole('link', { name: 'Panel C' }).getAttribute('href')).toBe(linkTo({ kind: 'screen', id: 'panel-c' }));
  expect(within(page()).getByText('not paired')).toBeTruthy();
  expect(asked().some(path => String(path).includes('/search?'))).toBe(false);
  cleanup();
  open('/admin/access/people');
  expect(page().querySelectorAll('.access-index tbody tr').length).toBe(fixtureModel.counts.people);
});

const cells = name => [...within(page()).getByRole('link', { name }).closest('tr').children].map(cell => cell.textContent);

it('tells the rows of a list apart by a few facts, in columns, with the id muted beside the name', () => {
  open('/admin/access/people');
  expect([...page().querySelectorAll('.access-index thead th')].map(cell => cell.textContent)).toEqual(['Person', 'Place', 'Roles', 'Sign-in']);
  expect(cells('adult-three')).toEqual(['adult-three', 'Member', 'Helper', 'can sign in']);
  expect(cells('adult-one')).toEqual(['adult-one', 'Owner', '–', 'can sign in']);
  // No box around a row, and nothing to open but the name.
  expect(page().querySelectorAll('tbody a').length).toBe(fixtureModel.counts.people);
  cleanup();
  open('/admin/access/roles');
  expect(cells('Helper')).toEqual(['Helperhelper', 'custom', '2 people', expect.stringMatching(/^\d+ permissions$/)]);
  expect(cells('Member')[1]).toBe('built in');
  expect(cells('Tutor')[2]).toBe('nobody');
  cleanup();
  open('/admin/access/screens');
  expect(cells('Panel C')).toEqual(['Panel Cpanel-c', 'not paired']);
});

it('leaves out the columns it cannot fill when the saved policy cannot be read, and guesses nothing', () => {
  open('/admin/access/people', { '=api/v1/admin/access': 403 });
  expect([...page().querySelectorAll('.access-index thead th')].map(cell => cell.textContent)).toEqual(['Person', 'Sign-in']);
  cleanup();
  open('/admin/access/services');
  expect([...page().querySelectorAll('.access-index thead th')].map(cell => cell.textContent)).toEqual(['Service']);
});

it('keeps the list of a kind beside the page that is open, the open one marked, and beside no other kind of page', () => {
  expect(besideOf('/admin/access/person/adult-three')).toEqual({ kind: 'person', id: 'adult-three' });
  expect(besideOf('/admin/access/roles/new')).toEqual({ kind: 'role', id: null });
  for (const path of ['/admin/access', '/admin/access/people', '/admin/access/permission/media.queue.write', '/admin/access/operation/media.queue.post', '/admin/access/warnings'])
    expect(besideOf(path)).toBeNull();
  open('/admin/access/person/adult-three');
  const pane = within(screen.getByRole('navigation', { name: 'People' }));
  expect(pane.getAllByRole('link').filter(link => link.getAttribute('aria-current') === 'page').map(link => link.textContent)).toEqual(['adult-threeMember']);
  expect(pane.getByRole('link', { name: /^adult-one/ }).getAttribute('href')).toBe(linkTo({ kind: 'person', id: 'adult-one' }));
  expect(pane.getByRole('link', { name: 'People' }).getAttribute('href')).toBe('/admin/access/people');
  // The page itself is still there, once.
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  cleanup();
  open('/admin/access/people');
  expect(screen.queryByRole('navigation', { name: 'People' })).toBeNull();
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
