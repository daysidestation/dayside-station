import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import AccessSettings from './AccessSettings.jsx';

const { api, reload, data } = vi.hoisted(() => ({
  api: vi.fn(), reload: vi.fn(), data: {
    householdId: 'home', revision: 4, memberships: [], enrollments: [], permissions: [], services: [], history: [],
    bindings: [{ id: 'rule', action: 'piano.read', target: { kind: 'role', id: 'member' }, profileId: 'kids' }],
    groupProfiles: [{ id: 'group', profiles: ['family', 'kids'], use: 'both' }],
    bindingCatalog: { actions: ['piano.read'], people: ['bob'], roles: ['member'], profiles: ['family', 'kids', 'both'],
      entitlements: [{ capabilityId: 'school.games', failurePosture: 'fail_closed', periods: [{ kind: 'interval', id: 'today' }] }] },
  },
}));
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: (...args) => api(...args) }));
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: () => ({ data, reload }) }));

const choose = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const click = name => fireEvent.click(screen.getByRole('button', { name }));
function editor() {
  api.mockReset();
  render(<MantineProvider><MemoryRouter><AccessSettings /></MemoryRouter></MantineProvider>);
}

it('uses catalog selections, renders complete impact and publishes only the reviewed revision', async () => {
  editor();
  const period = { kind: 'interval', id: 'today' };
  const change = { action: 'piano.read', target: { kind: 'person', id: 'bob' }, requiredEntitlement: 'school.games', period };
  api.mockResolvedValueOnce({ digest: 'd', revision: 4, diff: { after: change }, decisions: [{
    personId: 'bob', action: 'piano.read', before: { effect: 'deny', reason: 'audience_profile_conflict', matchedBindingIds: ['old-floor'] },
    after: { effect: 'allow', matchedBindingIds: ['added'], requirements: [{ requiredEntitlement: 'school.games', period }] },
  }] }).mockResolvedValueOnce({ revision: 5 });
  expect(screen.getByText(/family \+ kids/)).toBeVisible();
  choose('Assignment type', 'requiredEntitlement');
  choose('Action', 'piano.read');
  choose('Target', 'person:bob');
  choose('Entitlement', 'school.games');
  choose('Period', '0');
  click('Preview assignment');
  await screen.findByText(/audience_profile_conflict/);
  expect(screen.getByText(/old-floor/)).toBeVisible();
  expect(screen.getByText(/added/)).toHaveTextContent('school.games');
  expect(screen.getByText(/added/)).toHaveTextContent('today');
  expect(api).toHaveBeenCalledWith('api/v1/admin/access/preview', { expectedRevision: 4,
    operation: { kind: 'add', bindingId: expect.any(String), binding: { ...change, id: expect.any(String) } } }, 'POST');
  click('Publish assignment');
  await waitFor(() => expect(api).toHaveBeenLastCalledWith('api/v1/admin/access/activate', { digest: 'd', expectedRevision: 4 }, 'POST'));
  expect(reload).toHaveBeenCalled();
});

it('clears the previous digest after edits and failed previews, and stages a grouped profile rule', async () => {
  editor();
  api.mockResolvedValueOnce({ digest: 'd', revision: 4, diff: { before: data.bindings[0] }, decisions: [] })
    .mockRejectedValueOnce(new Error('denied'));
  click('Preview removal of rule');
  await screen.findByText('Publish assignment');
  choose('Assignment type', 'group');
  expect(screen.queryByText('Publish assignment')).toBeNull();
  fireEvent.click(screen.getByLabelText('family'));
  fireEvent.click(screen.getByLabelText('both'));
  choose('Combined profile', 'kids');
  click('Preview assignment');
  await screen.findByRole('status');
  expect(api).toHaveBeenLastCalledWith('api/v1/admin/access/preview', { expectedRevision: 4,
    operation: { kind: 'add', group: { profiles: ['family', 'both'], use: 'kids' } } }, 'POST');
  expect(screen.queryByText('Publish assignment')).toBeNull();
});
