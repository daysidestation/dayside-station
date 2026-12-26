import { MantineProvider } from '@mantine/core';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: api }));

import { invalidateApiResources } from '../../../lib/hooks/useApiResource.js';
import MembersIndex from './MembersIndex.jsx';

const PATH = '/api/v1/admin/household';
let stored;
beforeEach(() => {
  stored = 'Old Name';
  api.mockImplementation(async (path, data, method) => {
    if (method === 'PUT') stored = data.name;
    return { household: { name: stored, household_id: 'home' }, members: [] };
  });
});
afterEach(() => { cleanup(); api.mockReset(); invalidateApiResources(() => true); });

const writes = () => api.mock.calls.filter(([, , method]) => method !== 'GET');
async function edit(value) {
  render(<MantineProvider><MemoryRouter><MembersIndex /></MemoryRouter></MantineProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit household name' }));
  const field = screen.getByLabelText('Household Name');
  fireEvent.change(field, { target: { value } });
  return field;
}
const press = name => fireEvent.click(screen.getByRole('button', { name }));

it('saves the trimmed name alone and shows it', async () => {
  await edit('  New Name ');
  press('Save');
  expect(await screen.findByText('New Name')).toBeVisible();
  expect(writes()).toEqual([[PATH, { name: 'New Name' }, 'PUT']]);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Edit household name' })).toHaveFocus());
});

it('asks for a name and sends nothing when it is empty', async () => {
  await edit('   ');
  press('Save');
  expect(await screen.findByText('Enter a household name.')).toBeVisible();
  expect(writes()).toEqual([]);
});

it('keeps the draft and says why when the station refuses it', async () => {
  const field = await edit('New Name');
  api.mockRejectedValueOnce(Object.assign(new Error('400'), { body: { error: 'Enter a household name of 1 to 100 characters' } }));
  press('Save');
  expect(await screen.findByText('Enter a household name of 1 to 100 characters')).toBeVisible();
  expect(field).toHaveValue('New Name');
});

it('leaves the name alone on Cancel and on Escape', async () => {
  const field = await edit('New Name');
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.getByText('Old Name')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Edit household name' }));
  press('Cancel');
  expect(screen.getByText('Old Name')).toBeVisible();
  expect(writes()).toEqual([]);
});
