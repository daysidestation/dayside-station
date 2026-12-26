import { describe, it, expect, vi, afterEach } from 'vitest';
import { DaysideAPI } from '../../../lib/api.mjs';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { UnsavedGuardProvider } from '../shared/UnsavedGuardContext.jsx';
import { useUnsavedGuardRegistry } from '../shared/useUnsavedGuardRegistry.js';

vi.mock('../../../lib/api.mjs', () => ({
  DaysideAPI: vi.fn().mockImplementation(async path => path === 'api/v1/admin/access' ? {
    catalogAvailable: true, householdId: 'home', subjects: [{ kind: 'person', id: 'stable-person-id', profileKey: 'test-user' }],
  } : {
    member: {
      username: 'test-user',
      display_name: 'Test User',
    },
    authStatus: null,
  }),
}));

vi.mock('../../../hooks/admin/useAdminHousehold', () => ({
  useAdminHousehold: () => ({ generateInvite: vi.fn() }),
}));

import MemberEditor from './MemberEditor.jsx';

function RegistryGrabber({ onGrab }) {
  const registry = useUnsavedGuardRegistry();
  onGrab(registry);
  return null;
}

function renderEditor(onGrabRegistry = () => {}) {
  return render(
    <MantineProvider>
      <MemoryRouter initialEntries={['/admin/household/members/test-user']}>
        <UnsavedGuardProvider>
          <RegistryGrabber onGrab={onGrabRegistry} />
          <Routes>
            <Route path="/admin/household/members/:username" element={<MemberEditor />} />
          </Routes>
        </UnsavedGuardProvider>
      </MemoryRouter>
    </MantineProvider>
  );
}

afterEach(() => cleanup());

describe('MemberEditor — shared save chrome + unsaved guard', () => {
  it('renders the shared SaveBar with no Unsaved badge while clean', async () => {
    renderEditor();
    expect(await screen.findByTestId('config-save-button')).toBeTruthy();
    expect(screen.queryByText('Unsaved')).toBeNull();
  });

  it('shows the Unsaved badge and registers dirty with the guard after an edit', async () => {
    let registry;
    renderEditor((r) => { registry = r; });

    const nameInput = await screen.findByLabelText('Display Name');
    expect(registry.isAnyDirty()).toBe(false);

    fireEvent.change(nameInput, { target: { value: 'Renamed User' } });

    expect(screen.getByText('Unsaved')).toBeTruthy();
    expect(registry.isAnyDirty()).toBe(true);
  });

  it('revert clears the dirty state and the guard registration', async () => {
    let registry;
    renderEditor((r) => { registry = r; });

    const nameInput = await screen.findByLabelText('Display Name');
    fireEvent.change(nameInput, { target: { value: 'Renamed User' } });
    expect(registry.isAnyDirty()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /revert/i }));

    expect(screen.queryByText('Unsaved')).toBeNull();
    expect(registry.isAnyDirty()).toBe(false);
  });
});

it('links to role assignments by resolved household and stable person identifier', async () => {
  renderEditor();
  const link = await screen.findByRole('link', { name: 'Review role assignments and membership sources' });
  expect(link.getAttribute('href')).toBe('/admin/household/access/assignments?household=home&person=stable-person-id');
});

it('shows the place the server gives: a parent with type owner who is not the head is a member, not the owner', async () => {
  DaysideAPI.mockImplementation(async path => (path === 'api/v1/admin/access' ? { catalogAvailable: true, householdId: 'home', mode: 'warn', subjects: [] }
    : { member: { username: 'test-user', display_name: 'Test User', type: 'owner' }, authStatus: null, place: 'member' }));
  renderEditor();
  fireEvent.click(await screen.findByRole('tab', { name: /auth/i }));
  expect((await screen.findByTestId('member-place')).textContent).toBe('Member');
});

it('shows Owner and Administrator as the person’s place, links to their Access page, and never offers or drops those roles', async () => {
  DaysideAPI.mockImplementation(async (path, _body, method) => (path === 'api/v1/admin/access' ? { catalogAvailable: true, householdId: 'home', mode: 'warn', subjects: [] }
    : method === 'PUT' ? { ok: true } : { member: { username: 'test-user', display_name: 'Test User', type: 'family_member', roles: ['admin', 'household-admin', 'parent'] }, authStatus: null }));
  renderEditor();
  fireEvent.click(await screen.findByRole('tab', { name: /auth/i }));
  expect((await screen.findByTestId('member-place')).textContent).toBe('Administrator');
  expect(screen.getByRole('link', { name: 'Change it on this person’s Access page' }).getAttribute('href')).toBe('/admin/access/person/test-user');
  // The roles a profile edit may set, with the place's own roles kept out of reach and out of the way.
  const pills = [...document.querySelectorAll('.mantine-Pill-label')].map(pill => pill.textContent);
  expect(pills).toEqual(['parent']);
  fireEvent.click(screen.getByPlaceholderText('Select roles'));
  const options = (await screen.findAllByRole('option')).map(option => option.textContent);
  expect(options).not.toContain('admin');
  expect(options).not.toContain('sysadmin');
  fireEvent.click(screen.getByRole('option', { name: 'kiosk' }));
  fireEvent.click(screen.getByRole('button', { name: /save/i }));
  await screen.findByTestId('member-place');
  const saved = DaysideAPI.mock.calls.find(([, , method]) => method === 'PUT')?.[1];
  expect(saved.roles.sort()).toEqual(['admin', 'household-admin', 'kiosk', 'parent']);
});
