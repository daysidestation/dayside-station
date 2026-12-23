import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import AccessSettings from './AccessSettings.jsx';
import RoleEditor from './RoleEditor.jsx';

const { resource, call, reload } = vi.hoisted(() => ({ resource: vi.fn(), call: vi.fn(), reload: vi.fn() }));
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: call }));
const map = 'nfc.tags.map';
const permissions = [{ id: map, serviceId: 'nfc', resourceType: 'device', scope: 'household', sensitive: false,
  effects: ['write'], operations: [], defaultRoles: ['admin'] }];
const roles = [{ id: 'admin', name: 'admin', direct: [map, 'admin.enter'], inherited: [], parents: [], future: [{ path: ['admin'], defaultRole: 'admin' }],
  canChange: false }, { id: 'teacher', name: 'Teacher', direct: [], inherited: [{ action: map, path: ['teacher', 'admin'] }], parents: ['admin'], future: [],
  canChange: true, definition: { id: 'teacher', name: 'Teacher', direct: [], parents: ['admin'] } }];
afterEach(cleanup);
it('duplicates current delegable leaves with no parents or future defaults', () => {
  const onPreview = vi.fn(), onDraftChange = vi.fn();
  render(<MantineProvider><RoleEditor roles={roles} permissions={permissions} roleActions={[map]} canChange onPreview={onPreview} onDraftChange={onDraftChange} /></MantineProvider>);
  expect(screen.queryByRole('button', { name: 'Edit admin' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Duplicate Teacher' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Role name' }), { target: { value: 'Teacher copy' } });
  fireEvent.click(screen.getByRole('button', { name: 'Preview role' }));
  expect(onPreview).toHaveBeenCalledWith({ kind: 'saveRole', role: expect.objectContaining({ id: expect.not.stringMatching(/^teacher$/), name: 'Teacher copy', direct: [map], parents: [], selectors: [] }) });
  expect(onDraftChange).toHaveBeenCalled();
});


it('invalidates a reviewed draft after edits and reloads summaries after publishing', async () => {
  resource.mockImplementation(path => path.endsWith('/catalog') ? { data: { permissions } } : {
    data: { householdId: 'home', revision: 1, catalogAvailable: true, canChange: true, roles, roleActions: [map], permissions: [], services: [], history: [] }, reload,
  });
  call.mockImplementation(async path => ({ ok: true, headers: new Headers({ 'X-Request-Id': 'role-review' }),
    json: async () => path.endsWith('/preview') ? { digest: 'role-digest', diff: { kind: 'saveRole', roleChanges: [
      { roleId: 'teacher-copy', before: null, after: { ...roles[1], name: 'Teacher copy', direct: [map], inherited: [] }, added: [map], removed: [] },
    ] }, changes: [] } : { revision: 2 } }));
  render(<MantineProvider><MemoryRouter initialEntries={['/admin/household/access/roles']}><Routes>
    <Route path="/admin/household/access/:section" element={<AccessSettings />} />
  </Routes></MemoryRouter></MantineProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Duplicate Teacher' }));
  fireEvent.click(screen.getByRole('button', { name: 'Preview role' }));
  await screen.findByRole('button', { name: 'Publish policy' });
  expect(screen.getByText('No assigned subjects affected.')).toBeTruthy();
  expect(screen.getByText('Support reference role-review')).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: 'Role name' }), { target: { value: 'New label' } });
  expect(screen.queryByRole('button', { name: 'Publish policy' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Preview role' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Publish policy' }));
  await screen.findByText(/Policy published/);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(call).toHaveBeenLastCalledWith('api/v1/admin/access/activate', { method: 'POST', data: { revision: 1, digest: 'role-digest' } });
});

it('shows inheritance as a tree and keeps content limits when a role is duplicated or edited', () => {
  const limited = [roles[0], { ...roles[1], parents: [], inherited: [], content: { maxRating: 'PG', blockLabels: ['work pictures'] },
    definition: { ...roles[1].definition, parents: [], content: { maxRating: 'PG', blockLabels: ['work pictures'] } } },
  { id: 'helper', name: 'Helper', direct: [map], inherited: [], parents: ['teacher'], future: [], content: { maxRating: 'PG', blockLabels: ['work pictures'] },
    canChange: true, definition: { id: 'helper', name: 'Helper', direct: [map], parents: ['teacher'] } }];
  const onPreview = vi.fn();
  render(<MantineProvider><RoleEditor roles={limited} permissions={permissions} roleActions={[map]} canChange onPreview={onPreview} onDraftChange={vi.fn()} /></MantineProvider>);
  const tree = within(screen.getByRole('list', { name: 'Role inheritance' }));
  const teacher = tree.getByText('Teacher').closest('li');
  expect(within(teacher).getByText('Helper')).toBeTruthy();
  expect(within(teacher).queryByText('admin')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Duplicate Helper' }));
  fireEvent.click(screen.getByRole('button', { name: 'Preview role' }));
  expect(onPreview.mock.lastCall[0].role).toMatchObject({ parents: [], direct: [map], content: { maxRating: 'PG', blockLabels: ['work pictures'] } });
  fireEvent.click(screen.getByRole('button', { name: 'Edit Teacher' }));
  const hidden = screen.getByRole('textbox', { name: 'Always hide items tagged' });
  fireEvent.change(hidden, { target: { value: 'receipts' } });
  fireEvent.keyDown(hidden, { key: 'Enter' });
  fireEvent.click(screen.getByRole('button', { name: 'Preview role' }));
  expect(onPreview.mock.lastCall[0].role.content).toEqual({ maxRating: 'PG', blockLabels: ['work pictures', 'receipts'] });
});
