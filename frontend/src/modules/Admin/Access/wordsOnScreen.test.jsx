import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: async () => new Response('', { status: 503 }) }));
import AccessHome from './AccessHome.jsx';
import OperationPage from './OperationPage.jsx';
import PermissionPage from './PermissionPage.jsx';
import RolePage from './RolePage.jsx';
import PrincipalPage from './PrincipalPage.jsx';
import PolicyHistory from './PolicyHistory.jsx';
import AccessNotFound from './AccessNotFound.jsx';
import { NewRolePage } from './RoleEditing.jsx';
import { fixtureModel, policyInOff } from './accessFixtures.js';
import { fixtureResource, inAdmin } from './accessTestKit.jsx';
import { DEAD_WORDS } from './words.js';

afterEach(cleanup);

// Every page of the view, on the invented household. Ids in the fixtures are server data, not copy: they are taken out before the check.
const PAGES = [
  ['the overview', <AccessHome />, '/admin/access', '/admin/access'],
  ['the overview, browsing screens', <AccessHome />, '/admin/access?kind=screen', '/admin/access'],
  ['an API', <OperationPage />, '/admin/access/operation/media.queue.post', '/admin/access/operation/:id'],
  ['an API open to anyone', <OperationPage />, '/admin/access/operation/status.ping', '/admin/access/operation/:id'],
  ['a view', <OperationPage />, '/admin/access/operation/browser.admin.access', '/admin/access/operation/:id'],
  ['a permission', <PermissionPage />, '/admin/access/permission/media.queue.write', '/admin/access/permission/:id'],
  ['a role the owner made', <RolePage />, '/admin/access/role/reader', '/admin/access/role/:id'],
  ['a role that comes with a place', <RolePage />, '/admin/access/role/member', '/admin/access/role/:id'],
  ['a person', <PrincipalPage kind="person" />, '/admin/access/person/teen-one', '/admin/access/person/:id'],
  ['a screen', <PrincipalPage kind="screen" />, '/admin/access/screen/screen-a', '/admin/access/screen/:id'],
  ['a screen that is not paired', <PrincipalPage kind="screen" />, '/admin/access/screen/panel-c', '/admin/access/screen/:id'],
  ['a service', <PrincipalPage kind="service" />, '/admin/access/service/relay-one', '/admin/access/service/:id'],
  ['the history', <PolicyHistory />, '/admin/access/history', '/admin/access/history'],
  ['a new role', <NewRolePage />, '/admin/access/new-role', '/admin/access/new-role'],
  ['an address with no page', <AccessNotFound />, '/admin/access/nothing/here', '/admin/access/*'],
];
const MODES = {
  warn: { 'api/v1/admin/access/model': { ...fixtureModel, policySaved: true, policyRevision: 4 } },
  off: { 'api/v1/admin/access/model': { ...fixtureModel, mode: 'off' }, '=api/v1/admin/access': policyInOff() },
};

/** What a person reads or hears: the text, and the names of controls. Ids, paths and addresses are data. */
function said(container) {
  for (const node of container.querySelectorAll('.access__id, .access-tree__leaf-name, code')) node.textContent = ' ';
  const named = [...container.querySelectorAll('[aria-label], [placeholder], [title]')]
    .flatMap(node => [node.getAttribute('aria-label'), node.getAttribute('placeholder'), node.getAttribute('title')]).filter(Boolean);
  return `${container.textContent} ${named.join(' ')}`.replace(/(\/|api\/)[\w/:.*-]+/g, ' ');
}

for (const [mode, overrides] of Object.entries(MODES)) {
  it.each(PAGES)(`shows no dead word on %s in ${mode}`, (_name, element, at, path) => {
    resource.mockImplementation(fixtureResource(overrides));
    const { container } = render(inAdmin(element, { at, path }));
    for (const details of container.querySelectorAll('details')) details.open = true;
    const text = said(container);
    expect(text.length).toBeGreaterThan(40);
    expect(DEAD_WORDS.filter(dead => dead.test(text)).map(dead => `${dead}: “${text.match(new RegExp(`.{0,40}${dead.source}.{0,30}`, dead.flags))?.[0]}”`)).toEqual([]);
  });
}
