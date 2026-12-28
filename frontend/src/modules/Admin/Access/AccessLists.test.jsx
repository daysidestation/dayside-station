import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: async () => new Response('', { status: 503 }) }));
import { FIXTURE_NOW, fixtureModel } from './accessFixtures.js';
import { fixtureResource, hrefs, inAccess } from './accessTestKit.jsx';
import { SYSTEM_PATH, linkTo } from './accessLinks.js';
import { besideOf } from './AccessLayout.jsx';

afterEach(() => { cleanup(); resource.mockReset(); vi.useRealTimers(); });
const open = (at, overrides) => {
  resource.mockImplementation(fixtureResource({ ...model(), ...overrides }));
  return render(inAccess(at));
};
// Of the same revision as the saved policy read beside it.
const model = changes => ({ 'api/v1/admin/access/model': { ...fixtureModel, policyRevision: 4, ...changes } });
const page = () => document.querySelector('.access--list');
const asked = () => resource.mock.calls.map(([path]) => path);

it('lists people, screens, services and roles from the summary without another request', () => {
  open('/admin/access/screens');
  expect(screen.getByRole('heading', { level: 1, name: 'Screens' })).toBeTruthy();
  expect(within(table()).getByRole('link', { name: 'Panel C' }).getAttribute('href')).toBe(linkTo({ kind: 'screen', id: 'panel-c' }));
  expect(within(table()).getByText('not paired')).toBeTruthy();
  expect(asked().some(path => String(path).includes('/search?'))).toBe(false);
  cleanup();
  open('/admin/access/people');
  expect(page().querySelectorAll('.access-index tbody tr').length).toBe(fixtureModel.counts.people);
});

const table = () => page().querySelector('.access-index');
const heads = () => [...page().querySelectorAll('.access-index thead th')].map(cell => cell.textContent);
const cells = name => [...within(table()).getByRole('link', { name }).closest('tr').children].map(cell => cell.textContent);
const names = () => [...page().querySelectorAll('.access-index tbody th a')].map(link => link.textContent);
// A server from before the summary's index carried the facts: each row is an id and little else.
const olderIndex = { people: fixtureModel.index.people.map(({ id, signIn }) => ({ id, signIn })), screens: fixtureModel.index.screens.map(({ id, label, paired }) => ({ id, label, paired })),
  services: fixtureModel.index.services.map(({ id, label }) => ({ id, label })), roles: fixtureModel.index.roles.map(({ id, builtIn }) => ({ id, builtIn })) };

it('tells the rows of a list apart by the facts the summary carries, in columns, with the id muted beside the name', () => {
  vi.useFakeTimers({ now: FIXTURE_NOW, toFake: ['Date'] });
  open('/admin/access/people');
  expect(heads()).toEqual(['Person', 'Place', 'Sign-in', 'Roles', 'Personal settings']);
  expect(cells('adult-three')).toEqual(['adult-three', 'Member', 'can sign in', 'Helper', '1', 'Edit']);
  expect(cells('adult-one')).toEqual(['adult-one', 'Owner', 'can sign in', '', '', 'Edit']);
  // No box around a row. The name opens the person; a count of personal settings opens that part of the page.
  expect(table().querySelectorAll('tbody th a').length).toBe(fixtureModel.counts.people);
  expect(within(table()).getByRole('link', { name: 'adult-three' }).closest('tr').querySelector('td a').getAttribute('href')).toBe('/admin/access/person/adult-three#gets-access');
  expect(table().querySelector('tbody').textContent).not.toContain('–');
  cleanup();
  open('/admin/access/roles');
  expect(heads()).toEqual(['Role', 'Kind', 'People', 'Patterns', 'Gives']);
  expect(cells('Helper')).toEqual(['Helperhelper', 'custom', '2 people', expect.stringMatching(/^\d+$/), expect.stringMatching(/^\d+ permissions$/), 'Edit']);
  expect(cells('Member')[1]).toBe('built in');
  expect(cells('Tutor')[2]).toBe('nobody');
  cleanup();
  open('/admin/access/screens');
  expect(heads().slice(0, 4)).toEqual(['Screen', 'Pairing', 'Areas', 'Last seen']);
  expect(cells('Display A')).toEqual(['Display Ascreen-a', 'paired', 'media use, school look', '4 min ago', 'Edit']);
  expect(cells('Panel C')).toEqual(['Panel Cpanel-c', 'not paired', '', 'not since the server started', '']);
  cleanup();
  open('/admin/access/services');
  expect(heads()).toEqual(['Service', 'Call list', 'Last call']);
  expect(cells('Scheduler').at(-1)).toBe('not since the server started');
  vi.useRealTimers();
});

it('marks what wants somebody’s eye in the table: a screen not paired, a role nobody has, a person with personal settings, a service not seen', () => {
  const marked = () => [...table().querySelectorAll('td.access-index__needs')].map(cell => `${cell.closest('tr').querySelector('a').textContent}: ${cell.textContent}`);
  open('/admin/access/screens');
  expect(marked()).toEqual(['Panel C: not paired']);
  cleanup();
  open('/admin/access/roles');
  expect(marked()).toEqual(['Tutor: nobody', 'Tag keeper: nobody', 'Coach: nobody', 'Older reader: nobody']);
  cleanup();
  open('/admin/access/people');
  expect(marked()).toEqual(['adult-three: 1', 'teen-one: 1', 'child-one: 1', 'child-two: no account']);
  cleanup();
  open('/admin/access/services');
  expect(marked()).toEqual(['Scheduler: not since the server started']);
});

it('sorts by a column when its heading is pressed, the other way when pressed again, and as listed the third time', () => {
  open('/admin/access/people');
  const listed = names();
  const head = within(table()).getByRole('button', { name: 'Sort by personal settings' });
  fireEvent.click(head);
  expect(head.closest('th').getAttribute('aria-sort')).toBe('ascending');
  expect(names().slice(0, 3).sort()).toEqual(['adult-three', 'child-one', 'teen-one']);
  fireEvent.click(head);
  expect(head.closest('th').getAttribute('aria-sort')).toBe('descending');
  expect(names().slice(-3).sort()).toEqual(['adult-three', 'child-one', 'teen-one']);
  fireEvent.click(head);
  expect(head.closest('th').getAttribute('aria-sort')).toBe('none');
  expect(names()).toEqual(listed);
});

it('says beside the list what the kind comes to: what these are, how many in each state, the few that need attention, where one is made', () => {
  vi.useFakeTimers({ now: FIXTURE_NOW, toFake: ['Date'] });
  open('/admin/access/screens');
  const about = within(screen.getByRole('complementary', { name: 'About screens' }));
  expect(about.getByText(/^The displays around the house\./)).toBeTruthy();
  expect([...document.querySelectorAll('.access-about__states div')].map(row => row.textContent)).toEqual(['Paired2', 'Seen in the last day1']);
  expect(document.querySelector('.access-about__needs').textContent).toBe('Panel CIs not paired, so opens nothing');
  expect(about.getByRole('link', { name: 'Panel C' }).getAttribute('href')).toBe(linkTo({ kind: 'screen', id: 'panel-c' }));
  expect(about.getByRole('link', { name: 'Screens' }).getAttribute('href')).toBe('/admin/household/screens');
  cleanup();
  open('/admin/access/roles');
  expect(within(screen.getByRole('complementary', { name: 'About roles' })).getByRole('link', { name: 'System and test' }).getAttribute('href')).toBe(SYSTEM_PATH);
  expect(document.querySelector('.access-about__needs').textContent).toMatch(/^Tutor, Tag keeper, Coach and 1 moreGiven to nobody and to no screen/);
});

it('falls back to the saved policy for a server whose summary carries no facts, and leaves out what neither says', () => {
  open('/admin/access/people', model({ index: olderIndex }));
  expect(heads()).toEqual(['Person', 'Place', 'Sign-in', 'Roles']);
  expect(cells('adult-three')).toEqual(['adult-three', 'Member', 'can sign in', 'Helper', 'Edit']);
  cleanup();
  open('/admin/access/screens', model({ index: olderIndex }));
  expect(heads()).toEqual(['Screen', 'Pairing']);
  cleanup();
  open('/admin/access/people', { ...model({ index: olderIndex }), '=api/v1/admin/access': 403 });
  expect(heads()).toEqual(['Person', 'Sign-in']);
  cleanup();
  open('/admin/access/services', model({ index: olderIndex }));
  expect(heads()).toEqual(['Service', 'Call list']);
  expect(screen.queryByText('Needs attention')).toBeTruthy();
  expect(screen.getByText('Nothing here needs attention.')).toBeTruthy();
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
  expect(within(page()).getByRole('link', { name: 'New role' }).getAttribute('href')).toBe('/admin/access/actions?who=new');
  expect(hrefs(container)).toContain('/admin/access/actions?who=role%3Amember');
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
  const map = document.querySelector('.access-map');
  expect(map.querySelector('.access-map__heading').textContent).toContain(`${fixtureModel.counts.permissions} actions in 6 groups`);
  expect(within(map).queryByRole('button', { name: 'Next' })).toBeNull();
  const groups = [...map.querySelectorAll('.access-map__group')];
  expect(groups).toHaveLength(7);
  expect(groups.filter(button => button.getAttribute('aria-expanded') === 'true')).toHaveLength(1);
  expect(asked()).toContain('api/v1/admin/access/permission-tree');
  expect(within(map).getByRole('searchbox').getAttribute('placeholder')).toBe('Name, ID or address');
  cleanup();
  open('/admin/access/permissions?q=queue');
  expect(screen.getByRole('searchbox').value).toBe('queue');
});

it('shows one type of API at a time, keeps the type in the address and opens Views as Pages', () => {
  open('/admin/access/apis?type=job');
  const map = document.querySelector('.access-map');
  expect(map.querySelector('.access-map__heading').textContent).toContain('6 results');
  expect(asked()).toContain('api/v1/admin/access/operation-tree?channel=job&rows=1');
  const select = within(map).getByRole('combobox', { name: 'Type of API' });
  expect(select.value).toBe('job');
  fireEvent.change(select, { target: { value: 'http' } });
  expect(screen.getByTestId('address').textContent).toBe('/admin/access/actions?mode=apis');
  expect(asked()).toContain('api/v1/admin/access/operation-tree?channel=http');
  cleanup();
  open('/admin/access/views');
  expect(document.querySelector('.access-map__heading').textContent).toContain(`${fixtureModel.counts.views} results`);
  expect(screen.getByRole('button', { name: 'Pages' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByRole('combobox', { name: 'Type of API' })).toBeNull();
});

it('shows the server’s count of roles when it names none of them, and never calls a role unused on a count it could not read', () => {
  const index = { ...fixtureModel.index,
    people: fixtureModel.index.people.map(row => (row.id === 'adult-one' ? { ...row, roleCount: 2 } : row)),
    roles: fixtureModel.index.roles.map(row => (row.id === 'tutor' ? { ...row, peopleCount: 0, screenCount: 1 } : row.id === 'coach' ? { ...row, peopleCount: null } : row.id === 'tag-keeper' ? { ...row, screenCount: null } : row)) };
  open('/admin/access/people', model({ index }));
  expect(cells('adult-one')[3]).toBe('2 roles');
  cleanup();
  open('/admin/access/roles', model({ index }));
  const marked = [...table().querySelectorAll('td.access-index__needs')].map(cell => cell.closest('tr').querySelector('a').textContent);
  expect(marked).toEqual(['Older reader']);
  expect(cells('Tutor').slice(2, 4)).toEqual(['nobody', '1']);
  expect(cells('Coach')[2]).toBe('');
});

it('opens what can be changed already in Edit from its row, and offers that for nothing that cannot be', () => {
  open('/admin/access/screens');
  expect(screen.getByRole('link', { name: 'Edit Display A' }).getAttribute('href')).toBe('/admin/access/screen/screen-a?edit=1');
  expect(screen.queryByRole('link', { name: 'Edit Panel C' })).toBeNull();
  cleanup();
  open('/admin/access/roles');
  expect(screen.getByRole('link', { name: 'Edit Helper' }).getAttribute('href')).toBe('/admin/access/actions?who=role%3Ahelper&edit=1');
  expect(screen.queryByRole('link', { name: 'Edit Member' })).toBeNull();
  cleanup();
  open('/admin/access/services');
  expect(screen.queryByRole('link', { name: /^Edit / })).toBeNull();
});

it('lists the screens the other way round, by the area each is paired for', () => {
  open('/admin/access/screens');
  const areas = within(screen.getByRole('region', { name: 'By area' }));
  const media = areas.getByText('Media').closest('tr');
  expect(within(media).getByRole('link', { name: 'Display A' }).getAttribute('href')).toBe('/admin/access/screen/screen-a');
  // A screen that is not paired is open in no area.
  expect(areas.queryByRole('link', { name: 'Panel C' })).toBeNull();
});

it('shows each service with its call list, which is all it can use', () => {
  open('/admin/access/services');
  const relay = screen.getByRole('link', { name: 'Sensor relay' }).closest('tr');
  expect(within(relay).getByText('POST /api/v1/fitness/sessions')).toBeTruthy();
  expect(within(relay).getByText('when its condition holds')).toBeTruthy();
});
