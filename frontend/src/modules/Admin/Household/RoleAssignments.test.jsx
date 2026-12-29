import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import RoleAssignments from './RoleAssignments.jsx';
import AccessSettings from './AccessSettings.jsx';

const { resource, call, reload } = vi.hoisted(() => ({ resource: vi.fn(), call: vi.fn(), reload: vi.fn() }));
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: call }));
afterEach(cleanup);
const pat = { kind: 'person', id: 'pat', label: 'Pat' };
const group = { kind: 'group', id: 'Staff', label: 'Staff (group)' };
const assignment = { id: 'staff.teacher', roleId: 'teacher', subject: { kind: 'group', id: 'Staff' }, resource: { type: 'device', id: 'A' } };
const data = {
  householdId: 'home', revision: 1, catalogAvailable: true, canChange: true, permissions: [], services: [], history: [],
  subjects: [pat], assignmentSubjects: [pat, group], groupMemberIds: ['pat'],
  groups: [{ id: 'Staff', personIds: ['pat'] }], membershipSources: [{ personId: 'pat', roles: ['member'] }],
  roles: [{ id: 'teacher', name: 'Teacher', definition: {}, direct: ['nfc.tags.map'] }],
  assignments: [assignment], derivedAssignments: [{ ...assignment, personId: 'pat', groupId: 'Staff' }],
};

it('shows membership and group-derived assignments for the resolved member and previews a group removal', () => {
  const onPreview = vi.fn();
  render(<MantineProvider><RoleAssignments data={data} personId="pat" onPreview={onPreview} onDraftChange={() => {}} /></MantineProvider>);
  expect(screen.getByText('Pat · member')).toBeTruthy();
  expect(screen.getByText('Pat · Teacher · Staff · device · A')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Edit Staff' }));
  fireEvent.click(screen.getByRole('button', { name: 'Clear group members' }));
  fireEvent.click(screen.getByRole('button', { name: 'Preview group change' }));
  expect(onPreview).toHaveBeenCalledWith({ kind: 'saveGroup', group: { id: 'Staff', personIds: [] } });
});

it('sends group changes through shared preview and publication with support reference', async () => {
  resource.mockReturnValue({ data, reload });
  call.mockImplementation(async path => ({ ok: true, headers: new Headers({ 'X-Request-Id': 'group-review' }),
    json: async () => path.endsWith('/preview') ?
      { digest: 'group-digest', diff: { kind: 'saveGroup', groupChanges: [{ id: 'policy.Team', added: [], removed: [] }] }, changes: [] }
      : { revision: 2 } }));
  render(<MantineProvider><MemoryRouter initialEntries={['/admin/household/access/assignments']}><Routes>
    <Route path="/admin/household/access/:section" element={<AccessSettings />} />
  </Routes></MemoryRouter></MantineProvider>);
  fireEvent.change(screen.getByLabelText('New group name'), { target: { value: 'Team' } });
  fireEvent.click(screen.getByRole('button', { name: 'Preview group change' }));
  expect(await screen.findByText('Support reference group-review')).toBeTruthy();
  expect(screen.getByText('Added members: None')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Publish policy' }));
  await screen.findByText(/Policy published/);
  expect(call).toHaveBeenLastCalledWith('api/v1/admin/access/activate', { method: 'POST', data: { revision: 1, digest: 'group-digest' } });
});

it('shows unavailable group and direct sources apart from eligible sources and permits revocation', () => {
  const onPreview = vi.fn();
  const direct = { ...assignment, id: 'pat.teacher', subject: { kind: 'person', id: 'pat' } };
  const unavailable = {
    ...data, assignments: [{ ...assignment, available: false }, { ...direct, available: false }],
    directAssignments: [], derivedAssignments: [],
    unavailableAssignments: [
      { ...assignment, personId: 'pat', groupId: 'Staff', available: false },
      { ...direct, personId: 'pat', available: false },
    ],
  };
  render(<MantineProvider><RoleAssignments data={unavailable} personId="pat" onPreview={onPreview}
    onDraftChange={() => {}} /></MantineProvider>);
  expect(screen.getByText('No direct role assignments.')).toBeTruthy();
  expect(screen.getByText('No group-derived role assignments.')).toBeTruthy();
  expect(screen.getAllByText('Unavailable source')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Preview revoke staff.teacher' }));
  expect(onPreview).toHaveBeenCalledWith({ kind: 'revoke', assignmentId: 'staff.teacher' });
  fireEvent.click(screen.getByRole('button', { name: 'Preview revoke pat.teacher' }));
  expect(onPreview).toHaveBeenCalledWith({ kind: 'revoke', assignmentId: 'pat.teacher' });
});

it('shows an external assignment without asserting local source availability and permits revocation', () => {
  const onPreview = vi.fn();
  const external = { ...assignment, id: 'external.teacher', subject: { kind: 'account', id: 'external-account' } };
  const externalData = {
    ...data, assignments: [external], derivedAssignments: [],
    subjects: [...data.subjects, { kind: 'account', id: 'external-account', label: 'Stranger (external)' }],
  };
  render(<MantineProvider><RoleAssignments data={externalData} onPreview={onPreview} onDraftChange={() => {}} /></MantineProvider>);
  expect(screen.getByText('account · Stranger (external)')).toBeTruthy();
  expect(screen.getByText('This account belongs to another household. It cannot use this role here.')).toBeTruthy();
  expect(screen.queryByText('Unavailable source')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Preview revoke' }));
  expect(onPreview).toHaveBeenCalledWith({ kind: 'revoke', assignmentId: 'external.teacher' });
});

it.each([[undefined, 1], [true, 0], [false, 0]])('tells an account nobody can place from a local one (available: %s)', (available, notes) => {
  const onPreview = vi.fn();
  const row = { ...assignment, id: 'some.teacher', subject: { kind: 'account', id: 'some-account' }, ...(available === undefined ? {} : { available }) };
  render(<MantineProvider><RoleAssignments data={{ ...data, assignments: [row], derivedAssignments: [] }}
    onPreview={onPreview} onDraftChange={() => {}} /></MantineProvider>);
  expect(screen.queryAllByText('This account is not an active member here. Where it belongs cannot be confirmed.')).toHaveLength(notes);
  expect(screen.queryByText(/belongs to another household/)).toBeNull();
  expect(screen.queryAllByText('Unavailable source')).toHaveLength(available === false ? 1 : 0);
  fireEvent.click(screen.getByRole('button', { name: 'Preview revoke' }));
  expect(onPreview).toHaveBeenCalledWith({ kind: 'revoke', assignmentId: 'some.teacher' });
});

it('says before a role is chosen that an account of another household cannot use it, and only for that account', () => {
  const outside = { kind: 'account', id: 'external-account', label: 'Stranger' };
  // A label is a name, not evidence: a member may carry the same word.
  const named = { ...pat, label: 'Pat (external)' };
  const agent = { kind: 'service', id: 'Lens', category: 'agent', label: 'Limited agent', limits: [], targets: [] };
  resource.mockReturnValue({ data: { targets: [{ type: 'device', id: 'A', label: 'Phone A' }] }, reload });
  render(<MantineProvider><RoleAssignments data={{ ...data, assignmentSubjects: [named, group, outside, agent] }}
    onPreview={() => {}} onDraftChange={() => {}} /></MantineProvider>);
  const choose = (label, name) => {
    fireEvent.click(screen.getByRole('textbox', { name: label }));
    fireEvent.click(screen.getByRole('option', { name, hidden: true }));
  };
  const warning = () => screen.queryByRole('alert', { name: 'This account belongs to another household' });
  for (const name of ['Pat (external)', 'Staff (group)', 'Agent · Limited agent']) {
    choose(/^Subject/, name);
    expect(warning()).toBeNull();
  }
  choose(/^Subject/, 'Stranger');
  expect(warning().textContent).toContain('It cannot use a role from this household, even after you publish the assignment.');
  choose(/^Role/, 'Teacher');
  expect(warning()).toBeTruthy();
});

it('shows agent scope and previews a workload revoke', () => {
  const onPreview = vi.fn();
  const agent = { kind: 'service', id: 'Lens', category: 'agent', label: 'Limited agent', limits: ['lens.read'] };
  const workload = { ...assignment, id: 'lens.reader', subject: { kind: 'service', id: 'Lens' } };
  render(<MantineProvider><RoleAssignments data={{ ...data, subjects: [...data.subjects, agent], assignments: [workload] }}
    onPreview={onPreview} onDraftChange={() => {}} /></MantineProvider>);
  expect(screen.getByText(/Agent · Limited agent/)).toBeTruthy();
  expect(screen.getByText(/lens.read/)).toBeTruthy();
  expect(screen.getByText('device · A')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Preview revoke' }));
  expect(onPreview).toHaveBeenCalledWith({ kind: 'revoke', assignmentId: 'lens.reader' });
});

it('tells devices, services and agents apart with their limits and revokes the chosen assignment', () => {
  const onPreview = vi.fn();
  const rows = [['device', 'A', 'device', 'Enrolled phone', 'nfc.tags.read'], ['service', 'Doorbell', 'service', 'Door chime', 'lens.read'],
    ['service', 'Lens', 'agent', 'Limited agent', 'lens.remove']]
    .map(([kind, id, category, label, limit]) => ({ kind, id, category, label, limits: [limit], targets: [] }));
  const assignments = rows.map(({ kind, id }) => ({ ...assignment, id: id + '.reader', subject: { kind, id }, resource: { type: 'device', id: 'target-' + id },
    ...(id === 'Doorbell' ? { available: false } : {}) }));
  render(<MantineProvider><RoleAssignments data={{ ...data, subjects: [pat, ...rows], assignmentSubjects: [pat, ...rows], assignments, derivedAssignments: [] }}
    onPreview={onPreview} onDraftChange={() => {}} /></MantineProvider>);
  for (const [title, limit, id] of [['Device · Enrolled phone', 'nfc.tags.read', 'A'], ['Service · Door chime', 'lens.read', 'Doorbell'],
    ['Agent · Limited agent', 'lens.remove', 'Lens']]) {
    const card = within(screen.getByText(title, { selector: 'p' }).closest('.mantine-Paper-root'));
    expect(card.getByText('Teacher')).toBeTruthy();
    expect(card.getByText('device · target-' + id)).toBeTruthy();
    expect(card.getByText('Credential limits: ' + limit)).toBeTruthy();
    expect(Boolean(card.queryByText('Unavailable source'))).toBe(id === 'Doorbell');
    fireEvent.click(card.getByRole('button', { name: 'Preview revoke' }));
    expect(onPreview).toHaveBeenLastCalledWith({ kind: 'revoke', assignmentId: id + '.reader' });
  }
  expect(onPreview).toHaveBeenCalledTimes(3);
});

it('publishes a workload revocation through the shared review and reloads the assignments', async () => {
  const agent = { kind: 'service', id: 'Lens', category: 'agent', label: 'Limited agent', limits: ['lens.read'] };
  const workload = { ...assignment, id: 'lens.reader', subject: { kind: 'service', id: 'Lens' } };
  resource.mockReturnValue({ data: { ...data, subjects: [...data.subjects, agent], assignments: [workload] }, reload });
  reload.mockClear();
  call.mockImplementation(async endpoint => ({ ok: true, headers: new Headers({ 'X-Request-Id': 'workload-review' }),
    json: async () => endpoint.endsWith('/preview') ? {
      digest: 'revoke-digest', diff: { kind: 'revoke', assignmentChanges: [{ before: workload, after: null }] }, changes: [],
    } : { revision: 2 } }));
  render(<MantineProvider><MemoryRouter initialEntries={['/admin/household/access/assignments']}><Routes>
    <Route path="/admin/household/access/:section" element={<AccessSettings />} />
  </Routes></MemoryRouter></MantineProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Preview revoke' }));
  expect(await screen.findByText('Support reference workload-review')).toBeTruthy();
  expect(call).toHaveBeenLastCalledWith('api/v1/admin/access/preview', { method: 'POST',
    data: { revision: 1, candidate: { householdId: 'home', kind: 'revoke', assignmentId: workload.id } } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish policy' }));
  await screen.findByText(/Policy published/);
  expect(reload).toHaveBeenCalled();
});
