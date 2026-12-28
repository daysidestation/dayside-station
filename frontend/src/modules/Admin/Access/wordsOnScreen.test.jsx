import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: async () => new Response('', { status: 503 }) }));
import { fixtureModel, policyInOff, resetFixtures, seedGroups } from './accessFixtures.js';
import { fixtureResource, inAccess } from './accessTestKit.jsx';
import { DEAD_WORDS } from './words.js';

beforeEach(() => seedGroups());
afterEach(() => { cleanup(); resetFixtures(); });

// Every page of the view, on the invented household. Ids in the fixtures are server data, not copy: they are taken out before the check.
const PAGES = [
  ['the overview', '/admin/access'],
  ['the people', '/admin/access/people'],
  ['the screens', '/admin/access/screens'],
  ['the services', '/admin/access/services'],
  ['the actions', '/admin/access/actions'],
  ['the roles', '/admin/access/roles'],
  ['the permissions', '/admin/access/permissions'],
  ['the APIs', '/admin/access/apis'],
  ['the scheduled jobs', '/admin/access/apis?type=job'],
  ['the views', '/admin/access/views'],
  ['the warnings', '/admin/access/warnings'],
  ['an API', '/admin/access/operation/media.queue.post'],
  ['an API open to anyone', '/admin/access/operation/status.ping'],
  ['a view', '/admin/access/operation/browser.admin.access'],
  ['a permission', '/admin/access/permission/media.queue.write'],
  ['a role the owner made', '/admin/access/role/reader'],
  ['a role that comes with a place', '/admin/access/role/member'],
  ['a person', '/admin/access/person/teen-one'],
  ['a screen', '/admin/access/screen/screen-a'],
  ['a screen that is not paired', '/admin/access/screen/panel-c'],
  ['a service', '/admin/access/service/relay-one'],
  ['the history', '/admin/access/history'],
  ['a new role', '/admin/access/roles/new'],
  ['a group', '/admin/access/group/policy.weekend-helpers'],
  ['a group not made here', '/admin/access/group/imported-list'],
  ['a new group', '/admin/access/groups/new'],
  ['an address with no page', '/admin/access/nothing/here'],
];
const MODES = {
  warn: () => ({ 'api/v1/admin/access/model': { ...fixtureModel, policySaved: true, policyRevision: 4 } }),
  off: () => ({ 'api/v1/admin/access/model': { ...fixtureModel, mode: 'off' }, '=api/v1/admin/access': policyInOff() }),
  enforce: () => ({ 'api/v1/admin/access/model': { ...fixtureModel, mode: 'enforce', policySaved: true, policyRevision: 4 } }),
};

/** What a person reads or hears: the text, and the names of controls. Ids, paths and addresses are data. */
function said(container) {
  for (const node of container.querySelectorAll('.access__id, .access-tree__leaf-name, code')) node.textContent = ' ';
  const named = [...container.querySelectorAll('[aria-label], [placeholder], [title]')]
    .flatMap(node => [node.getAttribute('aria-label'), node.getAttribute('placeholder'), node.getAttribute('title')]).filter(Boolean);
  return `${container.textContent} ${named.join(' ')}`.replace(/(\/|api\/)[\w/:.*-]+/g, ' ');
}

for (const [mode, overrides] of Object.entries(MODES)) {
  it.each(PAGES)(`shows no dead word on %s in ${mode}`, (_name, at) => {
    resource.mockImplementation(fixtureResource(overrides()));
    const { container } = render(inAccess(at));
    for (const records of container.querySelectorAll('.access-map__records')) {
      const reveal = records.querySelector('button[aria-expanded="false"]');
      expect(reveal).toBeTruthy();
      fireEvent.click(reveal);
      expect(records.querySelector('.access__callers, .access__section')).toBeTruthy();
      expect(records.textContent).not.toContain('Reading actions');
    }
    for (const details of container.querySelectorAll('details')) details.open = true;
    const text = said(container);
    expect(text.length).toBeGreaterThan(40);
    expect(DEAD_WORDS.filter(dead => dead.test(text)).map(dead => `${dead}: “${text.match(new RegExp(`.{0,40}${dead.source}.{0,30}`, dead.flags))?.[0]}”`)).toEqual([]);
  });
}
