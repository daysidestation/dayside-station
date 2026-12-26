import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
// The screen page asks the pairing routes for the record it would change. These specs leave it unanswered.
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: async () => new Response('', { status: 503 }) }));
import OperationPage from './OperationPage.jsx';
import PermissionPage from './PermissionPage.jsx';
import RolePage from './RolePage.jsx';
import PrincipalPage from './PrincipalPage.jsx';
import { answer, fixtureModel } from './accessFixtures.js';
import { fixtureResource, hrefs, inAdmin } from './accessTestKit.jsx';
import { linkTo } from './accessLinks.js';

afterEach(cleanup);
const open = (element, kind, id, overrides) => {
  resource.mockImplementation(fixtureResource(overrides));
  return render(inAdmin(element, { at: linkTo({ kind, id }), path: `/admin/access/${kind === 'view' ? 'operation' : kind}/:id` }));
};

it('links every operation, role and holder of a permission to its own page', () => {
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
  expect(within(screen.getByRole('region', { name: 'Granted by' })).getAllByText('by default').length).toBe(data.roles.length);
});

it('shows an API with its method, path, permission and three groups of callers', () => {
  const { container } = open(<OperationPage />, 'operation', 'media.queue.post');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('POST /api/v1/media/queue');
  expect(screen.getByText('API', { selector: '.access__kind' })).toBeTruthy();
  expect(hrefs(container)).toContain(linkTo({ kind: 'permission', id: 'media.queue.write' }));
  expect(screen.getByRole('group', { name: 'People' })).toBeTruthy();
  expect(within(screen.getByRole('group', { name: 'Shared screens' })).getByText(/through area/).textContent).toBe('through area media (may act)');
  expect(screen.getByText(/Live requests need the API catalog/)).toBeTruthy();
});

it('shows a UI view as a route that people open, with no request runner', () => {
  open(<OperationPage />, 'view', 'browser.admin.access');
  expect(screen.getByText('UI view', { selector: '.access__kind' })).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Who can open it' })).toBeTruthy();
  expect(screen.getByText('it is inside the administration area')).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Send a live request' })).toBeNull();
  // Screens and services are not worked out for a view, so the page does not say "none" for them.
  expect(screen.queryByRole('group', { name: 'Shared screens' })).toBeNull();
  expect(screen.getByText(/worked out for HTTP requests only/)).toBeTruthy();
});

it('lists no callers for an open operation and says why', () => {
  open(<OperationPage />, 'operation', 'status.ping');
  expect(screen.getByText(/Open to anyone/)).toBeTruthy();
  expect(screen.queryByRole('group', { name: 'People' })).toBeNull();
});

it('shows a role with its permissions by how it has them, and only people as holders', () => {
  const { container } = open(<RolePage />, 'role', 'helper');
  expect(screen.getByText('Custom, defined in the access policy.')).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'Named in the role' })).getByRole('link', { name: 'school.reports.write' })).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'From parent roles' })).getAllByRole('link', { name: 'member' }).length).toBeGreaterThan(0);
  expect(hrefs(container)).toContain(linkTo({ kind: 'person', id: 'teen-one' }));
  expect(hrefs(container)).toContain(linkTo({ kind: 'role', id: 'member' }));
});

it('shows a background service by its call list, names the file that holds it, and gives it no role', () => {
  const { container } = open(<PrincipalPage kind="service" />, 'service', 'relay-one');
  expect(screen.getByText('__backend/src/3_applications/auth/backgroundService.mjs')).toBeTruthy();
  expect(screen.getByText(/This list is set in code/)).toBeTruthy();
  expect(hrefs(container).some(href => href.startsWith('/admin/access/role/'))).toBe(false);
  expect(hrefs(container)).toContain(linkTo({ kind: 'operation', id: 'fitness.sessions.post' }));
  expect(screen.getByText('no declared operation matches')).toBeTruthy();
});

it('shows a shared screen by its areas, with what each area opens and no role', () => {
  const { container } = open(<PrincipalPage kind="screen" />, 'screen', 'screen-a');
  const how = within(screen.getByRole('region', { name: 'How this screen gets access' }));
  expect(how.getByText('may view and act')).toBeTruthy();
  expect(hrefs(container).some(href => href.startsWith('/admin/access/role/'))).toBe(false);
  expect(hrefs(container)).toContain('/admin/household/devices/screen-a');
  expect(screen.getByText('GET /api/v1/media/artwork/:id')).toBeTruthy();
});

it('shows a person by roles and personal grants, and says which rules decide in this mode', () => {
  const { container } = open(<PrincipalPage kind="person" />, 'person', 'teen-one');
  expect(hrefs(container)).toContain(linkTo({ kind: 'role', id: 'helper' }));
  expect(hrefs(container)).toContain(linkTo({ kind: 'permission', id: 'finance.reports.read' }));
  expect(screen.getByText(/Today’s checks decide for this person, from the Assigned Roles on their profile\. The access policy below is what warnings judge by/)).toBeTruthy();
  expect(hrefs(container)).toContain('/admin/household/members');
  // What they can do is grouped by service and closed until asked for.
  expect(container.querySelectorAll('details.access__group').length).toBeGreaterThan(1);
  expect(container.querySelector('details.access__group[open]')).toBeNull();
});

it('does not claim which rules decide for a person when the server does not say', () => {
  const person = answer('api/v1/admin/access/principals/person/teen-one').body;
  open(<PrincipalPage kind="person" />, 'person', 'teen-one', { 'api/v1/admin/access/model': 503,
    'api/v1/admin/access/principals/person/teen-one': { ...person, decidedBy: undefined, profileRoles: null } });
  expect(screen.getByText('It could not be read which rules decide for this person today.')).toBeTruthy();
  expect(screen.getByText('the profile could not be read')).toBeTruthy();
  expect(screen.queryByText(/not used until warnings are on/)).toBeNull();
});

it('says the policy shown is proposed, and that nothing is enforced, while it is', () => {
  open(<RolePage />, 'role', 'owner');
  expect(screen.getByRole('note').textContent).toMatch(/proposed policy.*Nothing is enforced/);
  cleanup();
  open(<RolePage />, 'role', 'owner', { 'api/v1/admin/access/model': { ...fixtureModel, mode: 'off' } });
  expect(screen.getByRole('note').textContent).toBe('This is the policy WARN would save. Nothing is enforced.');
  cleanup();
  open(<RolePage />, 'role', 'owner', { 'api/v1/admin/access/model': { ...fixtureModel, mode: 'warn', policySaved: true, policyRevision: 4 } });
  expect(screen.getByRole('note').textContent).toBe('Warnings judge requests by the saved policy, revision 4, and log what it would refuse. Nothing is blocked.');
  cleanup();
  open(<RolePage />, 'role', 'owner', { 'api/v1/admin/access/model': { ...fixtureModel, mode: 'off', policySaved: true, policyRevision: 4 } });
  expect(screen.getByRole('note').textContent).toMatch(/the saved policy, revision 4\. It is not used while the station is in Off/);
  cleanup();
  open(<RolePage />, 'role', 'owner', { 'api/v1/admin/access/model': { ...fixtureModel, mode: 'enforce', policySaved: true } });
  expect(screen.queryByRole('note')).toBeNull();
});

it.each([
  [404, 'status', /is not in the access model/],
  [403, 'alert', /Only an administrator can read the access model/],
  [401, 'alert', /Sign in to read the access model/],
  [503, 'alert', /could not be built/],
])('gives an honest state for %i', (status, role, text) => {
  open(<PermissionPage />, 'permission', 'no.such.permission', { 'api/v1/admin/access/permissions': status });
  expect(screen.getByRole(role).textContent).toMatch(text);
  expect(screen.queryByRole('link', { name: 'Search the access model' })?.getAttribute('href')).toBe(status === 401 || status === 403 ? undefined : '/admin/access');
  expect(screen.queryByRole('button', { name: 'Retry' }) !== null).toBe(status === 503);
});
