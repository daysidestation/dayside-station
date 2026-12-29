import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
// The screen page asks the pairing routes for the record it would change. These specs leave it unanswered.
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: async () => new Response('', { status: 503 }) }));
import OperationPage from './OperationPage.jsx';
import PermissionPage from './PermissionPage.jsx';
import RolePage from './RolePage.jsx';
import PrincipalPage from './PrincipalPage.jsx';
import { answer } from './accessFixtures.js';
import { fixtureResource, hrefs, inAdmin } from './accessTestKit.jsx';
import { linkTo } from './accessLinks.js';
import { HEADING_ORDER, KIND } from './words.js';

afterEach(cleanup);
const open = (element, kind, id, overrides) => {
  resource.mockImplementation(fixtureResource(overrides));
  return render(inAdmin(element, { at: linkTo({ kind, id }), path: `/admin/access/${kind === 'view' ? 'operation' : kind}/:id` }));
};

it('links every API, role and person of a permission to its own page', () => {
  const id = 'media.queue.write';
  const { container } = open(<PermissionPage />, 'permission', id);
  const data = answer(`api/v1/admin/access/permissions/${id}`).body;
  const links = hrefs(container);
  expect(data.operations.length).toBeGreaterThan(0);
  for (const row of data.operations) expect(links).toContain(linkTo({ kind: 'operation', id: row.id }));
  for (const row of data.roles) expect(links).toContain(linkTo({ kind: 'role', id: row.id }));
  for (const row of data.holders.people) expect(links).toContain(linkTo({ kind: 'person', id: row.id }));
  for (const row of data.holders.screens) expect(links).toContain(linkTo({ kind: 'screen', id: row.id }));
  expect(data.holders.screens.length).toBeGreaterThan(0);
  // The summary names the roles the list below it names, and a built-in role's row says the pattern that covers the permission.
  const gives = screen.getByRole('region', { name: 'Roles that give it' });
  expect(data.roles.map(row => row.id)).toEqual(expect.arrayContaining(['owner', 'admin']));
  expect(within(gives).queryByText('by default')).toBeNull();
  for (const row of data.roles.filter(role => role.pattern)) expect(within(gives).getAllByText(row.pattern).length).toBeGreaterThan(0);
  expect(data.roles.find(row => row.id === 'owner').pattern).toBe('*');
  const said = container.querySelector('.access-head__summary').textContent;
  // The same words the list's own links show for each role.
  const shown = [...gives.querySelectorAll('li a')].map(link => link.textContent);
  expect(shown.length).toBe(data.roles.length);
  expect(said).toMatch(/^Opens \d+ APIs and views\. .+ give it; \d+ people can use it\.$/);
  expect(said).not.toMatch(/by default/);
  for (const name of shown) expect(said).toContain(name);
});

it('shows an API with what it needs, and who can use it in people, screens and services', () => {
  const { container } = open(<OperationPage />, 'operation', 'media.queue.post');
  const title = screen.getByRole('heading', { level: 1, name: 'POST /api/v1/media/queue' });
  expect(title.querySelector('.access-request__method').textContent).toBe('POST');
  expect(title.querySelector('.access-request__path').textContent).toBe('/media/queue');
  expect(screen.getByText('/api/v1/media/queue')).toBeTruthy();
  expect(screen.getByText('API', { selector: '.access__kind' })).toBeTruthy();
  expect(container.querySelector('.access-head__summary').textContent).toMatch(/people and 1 screen can use it/);
  expect(within(screen.getByRole('region', { name: 'Needs' })).getByRole('link', { name: 'media.queue.write' }).getAttribute('href')).toBe(linkTo({ kind: 'permission', id: 'media.queue.write' }));
  expect(screen.getByRole('group', { name: 'People' })).toBeTruthy();
  expect(within(screen.getByRole('group', { name: 'Screens' })).getByText(/through area/).textContent).toBe('through area media (use)');
  // A kind with nobody in it takes one line, not a heading and a "none".
  expect(screen.queryByRole('group', { name: 'Services' })).toBeNull();
  expect(screen.getByText('No services can use it.')).toBeTruthy();
  // No request runner is offered where the station has no API catalog, and nothing is said about it.
  expect(container.textContent).not.toMatch(/live request|API catalog|API Explorer/i);
});

it('links the extra read without suggesting a device request is inside Admin', () => {
  const path = 'api/v1/admin/access/operations/media.queue.post';
  const entry = { ...answer(path).body, id: 'nfc.admin~map', operation: 'POST /api/v1/device/:id/nfc/admin',
    action: 'nfc.tags.map', alsoNeeds: ['nfc.tags.read'] };
  open(<OperationPage />, 'operation', entry.id, { ['api/v1/admin/access/operations/' + entry.id]: entry });
  const needs = within(screen.getByRole('region', { name: 'Needs' }));
  expect(needs.getByRole('link', { name: 'nfc.tags.read' }).getAttribute('href'))
    .toBe(linkTo({ kind: 'permission', id: 'nfc.tags.read' }));
  expect(needs.queryByText(/inside the administration area/i)).toBeNull();
});

it('explains a conditional read on the operation and when following the reverse link', () => {
  const path = 'api/v1/admin/access/operations/media.queue.post';
  const entry = { ...answer(path).body, alsoNeeds: ['media.queue.read'], additionalActionConditions: { 'media.queue.read': 'tag_lookup' } };
  open(<OperationPage />, 'operation', entry.id, { [path]: entry });
  const needs = within(screen.getByRole('region', { name: 'Needs' }));
  expect(needs.getByRole('link', { name: 'media.queue.read' }).closest('li').textContent).toContain('Looking up a tag first also needs');
  cleanup();
  const permission = 'api/v1/admin/access/permissions/media.queue.read';
  const data = answer(permission).body;
  open(<PermissionPage />, 'permission', data.id, { [permission]: { ...data, alsoNeededFor: [entry] } });
  const back = screen.getByRole('link', { name: entry.operation });
  expect(back.getAttribute('href')).toBe(linkTo({ kind: 'operation', id: entry.id }));
  expect(back.closest('li').textContent).toContain('Looking up a tag first');
});

it('distinguishes the Admin entry rule from a read permission on the same operation', () => {
  const path = 'api/v1/admin/access/operations/media.queue.post';
  const entry = { ...answer(path).body, operation: 'POST /api/v1/admin/household/nfc', action: 'nfc.household.map',
    alsoNeeds: ['nfc.household.read', 'admin.enter'] };
  open(<OperationPage />, 'operation', entry.id, { [path]: entry });
  const needs = within(screen.getByRole('region', { name: 'Needs' }));
  const read = needs.getByRole('link', { name: 'nfc.household.read' });
  const admin = needs.getByRole('link', { name: 'admin.enter' });
  expect(read.closest('li').textContent).not.toMatch(/inside the administration area/i);
  expect(admin.closest('li').textContent).toMatch(/inside the administration area/i);
});

it('links each secondary use by exact variant and keeps it out of the primary count', () => {
  const path = 'api/v1/admin/access/permissions/media.queue.read';
  const address = 'POST /api/v1/device/:id/nfc/admin';
  const variants = ['map', 'remove'].map(variant => ({
    id: 'nfc.admin~' + variant, channel: 'http', operation: address, action: 'nfc.tags.' + variant,
    access: 'protected', serviceId: 'nfc',
  }));
  const data = answer(path).body;
  open(<PermissionPage />, 'permission', data.id, { [path]: { ...data, alsoNeededFor: variants } });
  const primary = screen.getByRole('region', { name: 'Opens' });
  const secondary = screen.getByRole('region', { name: 'Also needed for' });
  for (const row of variants) {
    const to = linkTo({ kind: 'operation', id: row.id });
    expect(hrefs(primary)).not.toContain(to);
    expect(within(secondary).getByRole('link', { name: address + ' · ' + row.id }).getAttribute('href')).toBe(to);
    expect(hrefs(secondary)).toContain(linkTo({ kind: 'permission', id: row.action }));
  }
});

it('shows a view as a route that people open', () => {
  open(<OperationPage />, 'view', 'browser.admin.access');
  expect(screen.getByText('View', { selector: '.access__kind' })).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Who can use it' })).toBeTruthy();
  const needs = within(screen.getByRole('region', { name: 'Needs' }));
  expect(needs.getByRole('link', { name: 'iam.items.read' }).getAttribute('href'))
    .toBe(linkTo({ kind: 'permission', id: 'iam.items.read' }));
  expect(needs.queryByText(/inside the administration area/i)).toBeNull();
  // Screens and services are not worked out for a view, so the page says nothing of them.
  expect(screen.queryByRole('group', { name: 'Screens' })).toBeNull();
  expect(screen.queryByText(/screens/)).toBeNull();
});

it('lists nobody for an API that is open to anyone, and says why', () => {
  const { container } = open(<OperationPage />, 'operation', 'status.ping');
  expect(container.querySelector('.access-head__summary').textContent).toMatch(/Open to anyone/);
  expect(screen.queryByRole('group', { name: 'People' })).toBeNull();
  expect(screen.queryByRole('region', { name: 'Who can use it' })).toBeNull();
});

it('shows a role by what it is made of, what it holds and what that covers today', () => {
  const { container } = open(<RolePage />, 'role', 'helper');
  expect([...container.querySelectorAll('.access-head__state > span')].map(node => node.textContent)).toEqual(['helper', 'custom', '2 people']);
  expect(within(screen.getByRole('region', { name: 'Made of' })).getByRole('link', { name: 'member' }).getAttribute('href')).toBe(linkTo({ kind: 'role', id: 'member' }));
  // "Holds" comes before "Covers today": what the role is given, then what that comes to.
  const gives = screen.getByRole('region', { name: 'Gives' });
  expect([...gives.querySelectorAll('h3')].map(heading => heading.firstChild.textContent)).toEqual(['What it includes', 'Covers today', 'Denied']);
  expect(within(within(gives).getByRole('group', { name: 'What it includes' })).getByText('2 permissions chosen one by one')).toBeTruthy();
  const covers = within(within(gives).getByRole('group', { name: 'Covers today' }));
  expect(covers.getByText(/^\d+ permissions in \d+ groups$/)).toBeTruthy();
  // The count of where they are is said once, over the tree; the header gives the total and who has it.
  expect(container.querySelector('.access-head__summary, .access-head p')?.textContent ?? '').not.toMatch(/ in \d+ (apps|groups)/);
  expect(container.textContent.match(/ in \d+ (apps|groups)/g)).toHaveLength(1);
  expect(covers.getAllByText(/^through (named, member|member, named|member)$/).length).toBeGreaterThan(0);
  expect(hrefs(container)).toContain(linkTo({ kind: 'person', id: 'teen-one' }));
});

it('shows a pattern a role holds, the parent it comes from, and an older whole-app selection as the pattern it now is', () => {
  open(<RolePage />, 'role', 'coach');
  const holds = () => within(screen.getByRole('group', { name: 'What it includes' }));
  expect(holds().getByText('fitness.*').closest('li').textContent).toMatch(/and whatever is added under it later/);
  expect(screen.getByText('through fitness.*')).toBeTruthy();
  cleanup();
  open(<RolePage />, 'role', 'older-reader');
  const row = holds().getByText('school.* (read; ordinary only)').closest('li');
  expect(within(row).getByRole('link', { name: 'reader' }).getAttribute('href')).toBe(linkTo({ kind: 'role', id: 'reader' }));
  cleanup();
  open(<RolePage />, 'role', 'owner');
  expect(holds().getByText('*').closest('li').textContent).toMatch(/everything a role can hold, and whatever is declared later/);
});

it('shows a service by its call list, names the file that holds it, and gives it no role', () => {
  const { container } = open(<PrincipalPage kind="service" />, 'service', 'relay-one');
  expect(screen.getByText('__backend/src/3_applications/auth/backgroundService.mjs')).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'Gets access through' })).getByText(/which is set in code/)).toBeTruthy();
  expect(hrefs(container).some(href => href.startsWith('/admin/access/role/'))).toBe(false);
  expect(hrefs(container)).toContain(linkTo({ kind: 'operation', id: 'fitness.sessions.post' }));
  expect(screen.getByText('no declared API matches')).toBeTruthy();
});

it('shows a screen by its areas, with what each area opens and no role', () => {
  const { container } = open(<PrincipalPage kind="screen" />, 'screen', 'screen-a');
  const how = within(screen.getByRole('region', { name: 'Gets access through' }));
  expect(how.getByText('look and use')).toBeTruthy();
  expect(hrefs(container).some(href => href.startsWith('/admin/access/role/'))).toBe(false);
  expect(screen.getByText('GET /api/v1/media/artwork/:id')).toBeTruthy();
  expect([...container.querySelectorAll('.access-head__state > span')].map(node => node.textContent)).toEqual(['screen-a', 'paired', '2 areas']);
});

it('shows a person by place, roles and personal settings, then what that comes to as the one tree', () => {
  const { container } = open(<PrincipalPage kind="person" />, 'person', 'teen-one');
  expect(hrefs(container)).toContain(linkTo({ kind: 'role', id: 'helper' }));
  expect(hrefs(container)).toContain(linkTo({ kind: 'permission', id: 'finance.reports.read' }));
  expect(hrefs(container)).toContain('/admin/household/members');
  // The header says what the saved policy comes to, and that it is not what answers today.
  expect(container.querySelector('.access-head__summary').textContent).toMatch(/^The saved policy gives \d+ permissions, through Member and Helper\. Warnings count it now\. It is enforced only when Enforce is on\.$/);
  // What they can use is the tree, by app, closed until asked for, each row with how it arrives.
  const can = within(screen.getByRole('region', { name: 'Can use' }));
  expect(can.getAllByRole('button', { expanded: false }).length).toBeGreaterThan(1);
  expect(can.queryByRole('button', { expanded: true })).toBeNull();
  expect(can.getByText('through a personal setting')).toBeTruthy();
});

it('does not claim which rules decide for a person when the server does not say', () => {
  const person = answer('api/v1/admin/access/principals/person/teen-one').body;
  open(<PrincipalPage kind="person" />, 'person', 'teen-one', { 'api/v1/admin/access/model': 503,
    'api/v1/admin/access/principals/person/teen-one': { ...person, decidedBy: undefined, profileRoles: null } });
  expect(document.querySelector('.access-head__summary').textContent).not.toMatch(/old checks answer|Warnings count|only when Enforce/);
  expect(screen.getByText('the profile could not be read')).toBeTruthy();
  // The place is in force whatever decides the rest; nothing from the policy is said to be.
  expect(screen.queryByText(/only when Enforce is on/)).toBeNull();
});

// ---- The one skeleton --------------------------------------------------------
const PAGES = [
  ['person', <PrincipalPage kind="person" />, 'adult-three'], ['screen', <PrincipalPage kind="screen" />, 'screen-a'],
  ['service', <PrincipalPage kind="service" />, 'relay-one'], ['role', <RolePage />, 'helper'], ['permission', <PermissionPage />, 'media.queue.write'],
  ['operation', <OperationPage />, 'media.queue.post'], ['view', <OperationPage />, 'browser.admin.access'],
  // A built-in role keeps the same parts as one the owner made.
  ['role', <RolePage />, 'admin'],
];
// What the header shows as the id, where it is not the id as addressed.
const SHOWN_ID = {};
it.each(PAGES)('gives a %s the one skeleton: identity and state in the header, the same parts in the same order', async (kind, element, id) => {
  const { container } = open(element, kind, id);
  await act(async () => {});
  // One name, the kind above it, then the id (where the name is not it) and the state, then one sentence.
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  const head = container.querySelector('header.access-head');
  expect(head.querySelector('.access__kind').textContent).toBe({ operation: 'API', view: 'View' }[kind] ?? KIND[kind].one);
  expect(head.querySelector('.access-head__state').children.length).toBeGreaterThan(0);
  // The name is there, and the id: in the name itself, or beside the state where the name is a word for it.
  const name = screen.getByRole('heading', { level: 1 }).textContent.trim();
  expect(name.length).toBeGreaterThan(0);
  if (name !== id && !name.includes(id)) expect(head.textContent).toContain(SHOWN_ID[kind]?.(id) ?? id);
  // The mode is the Overview's to say.
  expect(container.querySelector('.access-mode__means')).toBeNull();
  expect(container.textContent).not.toMatch(/answered by the old checks/);
  // How much it can use is said once on the page: in the header's sentence.
  expect((container.textContent.match(/\d[\d,]* APIs? in \d+ apps?/g) ?? []).length).toBeLessThanOrEqual(1);
  expect(head.querySelector('.access-head__summary').textContent.length).toBeGreaterThan(10);
  // Where the page is edited from, or the two words that say why it is not: always the same spot.
  const slot = head.querySelector('.access-head__top > .access-head__edit');
  expect(slot.textContent).toMatch(/^(Edit|Set in code|Built in|Read only|Not paired)/);
  // The parts are the glossary's headings, in the glossary's order, ending in Warnings then Changes.
  const parts = [...container.querySelectorAll('.access__section-head > h2')].map(heading => heading.firstChild.textContent);
  expect(parts.every(part => HEADING_ORDER.includes(part))).toBe(true);
  expect(parts).toEqual([...parts].sort((a, b) => HEADING_ORDER.indexOf(a) - HEADING_ORDER.indexOf(b)));
  // The rule: every page ends in Warnings then Changes, except a service, which ends in Warnings. A service is set in
  // code, so it has no edit history, and its page has no Changes part.
  expect(parts.filter(part => ['Warnings', 'Changes'].includes(part))).toEqual(kind === 'service' ? ['Warnings'] : ['Warnings', 'Changes']);
  expect(parts.at(-1)).toBe(kind === 'service' ? 'Warnings' : 'Changes');
  if (kind === 'service') expect(slot.textContent).toBe('Set in code');
  expect(container.textContent).not.toMatch(/does not record|keeps no history|counted by who asked/);
  expect(new Set(parts).size).toBe(parts.length);
  // Nothing is set apart as a note, and nothing is a box of label and value pairs.
  expect(screen.queryByRole('note')).toBeNull();
  expect(container.querySelector('dl.access__facts')).toBeNull();
});

it.each([
  [404, 'status', /is not in the access model/],
  [403, 'alert', /Only an administrator can read the access model/],
  [401, 'alert', /Sign in to read the access model/],
  [503, 'alert', /could not be loaded/],
])('gives an honest state for %i', (status, role, text) => {
  open(<PermissionPage />, 'permission', 'no.such.permission', { 'api/v1/admin/access/permissions': status });
  expect(screen.getByRole(role).textContent).toMatch(text);
  expect(screen.queryByRole('link', { name: 'Access overview' })?.getAttribute('href')).toBe(status === 401 || status === 403 ? undefined : '/admin/access');
  // The page's own: after a 401 the frame offers one for the whole of Access.
  expect(within(screen.getByRole(role)).queryByRole('button', { name: 'Retry' }) !== null).toBe(status === 503);
});

it('lists under Changes what the history says of this entity, in the server’s words, and falls back for a server that cannot say', () => {
  open(<RolePage />, 'role', 'helper');
  const changes = within(screen.getByRole('region', { name: 'Changes' }));
  expect(changes.getByText('Gave the role Helper (helper) to adult-three and teen-one.')).toBeTruthy();
  expect(changes.getByRole('link', { name: 'History' }).getAttribute('href')).toBe('/admin/access/history?kind=role&id=helper');
  cleanup();
  // A server from before the history could be asked about one entity.
  open(<PermissionPage />, 'permission', 'finance.reports.read', { 'api/v1/admin/access/history': 404 });
  const older = within(screen.getByRole('region', { name: 'Changes' }));
  expect(older.getByText(/^Revision 4/)).toBeTruthy();
  expect(older.getByRole('link', { name: 'History' }).getAttribute('href')).toBe('/admin/access/history');
});
