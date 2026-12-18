import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import AccessSettings from './AccessSettings.jsx';

const { api, reload, data } = vi.hoisted(() => ({
  api: vi.fn(), reload: vi.fn(), data: {
    householdId: 'home', revision: 3, membershipRevision: 4, canAssignMembership: true,
    memberships: [
      { personId: 'owner', alias: 'owner', ageClass: 'adult', roles: ['owner'], eligibleOwner: true },
      { personId: 'adult', alias: 'adult', ageClass: 'adult', roles: ['member'], eligibleOwner: true },
    ], enrollments: [], permissions: [], services: [], history: [],
  },
}));
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: (...args) => api(...args) }));
vi.mock('../../../lib/hooks/useApiResource.js', () => ({
  useApiResource: () => ({ data, loading: false, error: null, reload }),
}));

it('links people and personal sessions and submits role changes with the membership revision', async () => {
  api.mockReset().mockResolvedValueOnce({ revision: 5 });
  render(<MantineProvider><MemoryRouter><AccessSettings /></MemoryRouter></MantineProvider>);
  expect(screen.getByRole('link', { name: 'People and memberships' })).toHaveAttribute('href', '/admin/household/members');
  expect(screen.getByRole('link', { name: 'My signed-in devices' })).toHaveAttribute('href', '/settings/sessions');
  fireEvent.click(screen.getByRole('button', { name: 'Save membership' }));
  await waitFor(() => expect(api).toHaveBeenCalledWith('api/v1/admin/access/membership', {
    personId: 'owner', roles: ['owner'], expectedRevision: 4,
  }, 'POST'));
  expect(reload).toHaveBeenCalled();
});
