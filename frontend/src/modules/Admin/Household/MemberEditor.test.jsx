import { describe, it, expect, vi, afterEach } from 'vitest';
import { DaysideAPI } from '../../../lib/api.mjs';
import { pollApiResources } from '../../../lib/hooks/useApiResource.js';
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react';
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
import { PublicAuthContext } from '../../Auth/PublicAuthContext.jsx';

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
            <Route path="/admin/household/members/:username" element={
              <PublicAuthContext.Provider value={{ data: { householdId: 'home' } }}>
                <MemberEditor />
              </PublicAuthContext.Provider>
            } />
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

const events = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/ui/createAppLogger.js', () => ({
  createAppLogger: () => ({ info: events, debug() {}, warn() {} }),
}));

const member = { member: { username: 'test-user', display_name: 'Known', roles: ['member'] } };
const verified = { catalogAvailable: true, householdId: 'home', subjects: [{ kind: 'person', profileKey: 'test-user', id: 'a' }] };
const accessPath = 'api/v1/admin/access';
function holdReads() {
  events.mockClear();
  DaysideAPI.mockClear();
  const reads = { profile: Promise.withResolvers(), access: Promise.withResolvers() };
  DaysideAPI.mockImplementation(path => reads[path === accessPath ? 'access' : 'profile'].promise);
  renderEditor();
  return reads;
}
const completions = id => events.mock.calls
  .filter(([event, data]) => event === 'ui.loading.complete' && data.componentId === id)
  .map(([, data]) => [data.regionId, data.waitType, data.outcome]);
const roles = () => screen.getByPlaceholderText('Select roles');

it('locks roles through a late access failure and retry, preserving the profile draft and measuring both reads', async () => {
  const reads = holdReads();
  await act(async () => reads.profile.resolve(member));
  fireEvent.change(screen.getByLabelText('Display Name'), { target: { value: 'Draft' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Auth' }));
  expect(roles().readOnly).toBe(true);
  expect(screen.queryByTestId('member-place')).toBeNull();
  await act(async () => reads.access.reject({ status: 400 }));
  expect(roles().readOnly).toBe(true);
  expect(screen.getByRole('alert')).toBeTruthy();
  reads.access = Promise.withResolvers();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(roles().readOnly).toBe(true);
  await act(async () => reads.access.resolve(verified));
  expect(screen.getByRole('link', { name: /Review role assignments/ })).toBeTruthy();
  expect(roles().readOnly).toBe(true);
  fireEvent.click(screen.getByRole('tab', { name: 'Identity' }));
  expect(screen.getByLabelText('Display Name').value).toBe('Draft');
  expect(completions('EditorReadRegion')).toEqual([['content', 'api', 'loaded']]);
  expect(completions('MemberEditorSession')).toEqual([['access', 'api', 'failed'], ['access', 'api', 'loaded']]);
  fireEvent.click(screen.getByRole('button', { name: /revert/i }));
});

it('records access first, profile failure, empty retry and successful retry', async () => {
  const reads = holdReads();
  await act(async () => reads.access.resolve(verified));
  expect(completions('MemberEditorSession')).toEqual([['access', 'api', 'loaded']]);
  await act(async () => reads.profile.reject({ status: 400 }));
  for (const answer of [{}, member]) {
    reads.profile = Promise.withResolvers();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    await act(async () => reads.profile.resolve(answer));
  }
  expect(screen.getByLabelText('Display Name').value).toBe('Known');
  expect(completions('EditorReadRegion')).toEqual(['failed', 'empty', 'loaded'].map(outcome => ['content', 'api', outcome]));
});

it('locks a dirty legacy role on recheck and failed refresh and drops it on confirmed reversal without losing unrelated edits', async () => {
  const reads = holdReads();
  await act(async () => {
    reads.profile.resolve(member);
    reads.access.resolve({ ...verified, mode: 'warn' });
  });
  fireEvent.change(screen.getByLabelText('Display Name'), { target: { value: 'New name' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Auth' }));
  fireEvent.click(roles());
  fireEvent.click(await screen.findByRole('option', { name: 'kiosk' }));
  reads.access = Promise.withResolvers();
  act(() => pollApiResources(path => path === accessPath));
  expect(roles().readOnly).toBe(true);
  expect(screen.getByTestId('config-save-button').disabled).toBe(true);
  expect(document.querySelector('.ds-slot--loading')).toBeNull();
  await act(async () => reads.access.reject({ status: 400 }));
  expect(roles().readOnly).toBe(true);
  expect(screen.getByTestId('config-save-button').disabled).toBe(true);
  reads.access = Promise.withResolvers();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await act(async () => reads.access.resolve(verified));
  expect(roles().readOnly).toBe(true);
  expect(screen.queryByTestId('member-place')).toBeNull();
  await act(async () => fireEvent.click(screen.getByTestId('config-save-button')));
  const saved = DaysideAPI.mock.calls.find(([, , method]) => method === 'PUT')[1];
  expect(saved.display_name).toBe('New name');
  expect(saved).not.toHaveProperty('roles');
  expect(completions('MemberEditorSession')).toEqual([
    ['access', 'api', 'loaded'], ['access', 'refresh', 'failed'], ['access', 'refresh', 'loaded'],
  ]);
});

it('retains the profile draft after a failed profile refresh and revokes managed links on refusal', async () => {
  const reads = holdReads();
  await act(async () => {
    reads.profile.resolve(member);
    reads.access.resolve(verified);
  });
  const name = screen.getByLabelText('Display Name');
  fireEvent.change(name, { target: { value: 'Draft' } });
  reads.profile = Promise.withResolvers();
  act(() => pollApiResources(path => path.endsWith('/members/test-user')));
  expect(document.querySelector('.ds-slot--loading')).toBeNull();
  await act(async () => reads.profile.reject({ status: 400 }));
  expect(screen.getByText('Couldn’t refresh editor')).toBeTruthy();
  expect(completions('EditorReadRegion')).toEqual([['content', 'api', 'loaded'], ['content', 'refresh', 'failed']]);
  expect(screen.getByLabelText('Display Name')).toBe(name);
  expect(name.value).toBe('Draft');
  reads.access = Promise.withResolvers();
  act(() => pollApiResources(path => path === accessPath));
  await act(async () => reads.access.reject({ status: 403 }));
  expect(screen.queryByRole('link', { name: /Review role assignments/ })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Auth' }));
  expect(roles().readOnly).toBe(true);
  expect(screen.queryByTestId('member-place')).toBeNull();
  expect(completions('MemberEditorSession')).toEqual([['access', 'api', 'loaded'], ['access', 'refresh', 'failed']]);
  fireEvent.click(screen.getByRole('button', { name: /revert/i }));
});

it.each([
  ['a different household', { ...verified, householdId: 'other', mode: 'warn' }],
  ['an empty access response', {}],
  ['no matching person', { ...verified, subjects: [] }],
])('keeps profile edits separate from roles for %s', async (_, answer) => {
  const reads = holdReads();
  await act(async () => {
    reads.profile.resolve(member);
    reads.access.resolve(answer);
  });
  fireEvent.change(screen.getByLabelText('Display Name'), { target: { value: 'New name' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Auth' }));
  expect(roles().readOnly).toBe(true);
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  expect(screen.queryByTestId('member-place')).toBeNull();
  await act(async () => fireEvent.click(screen.getByTestId('config-save-button')));
  const saved = DaysideAPI.mock.calls.find(([, , method]) => method === 'PUT')[1];
  expect(saved.display_name).toBe('New name');
  expect(saved).not.toHaveProperty('roles');
});

it.each(['refresh', 'partial save', 'refresh during save'])('uses current roles after %s and a return to legacy editing', async scenario => {
  const reads = holdReads();
  const revoked = { ...member.member, roles: ['parent', 'admin'] };
  const fresh = { ...member.member, roles: ['member', 'household-admin'] };
  await act(async () => {
    reads.profile.resolve({ member: revoked });
    reads.access.resolve(verified);
  });
  const name = screen.getByLabelText('Display Name');
  fireEvent.change(name, { target: { value: 'Draft' } });
  const save = screen.getByTestId('config-save-button');
  const acknowledgement = Promise.withResolvers();
  if (scenario !== 'refresh') {
    DaysideAPI.mockImplementationOnce(() => acknowledgement.promise);
    fireEvent.click(save);
    expect(DaysideAPI.mock.calls.at(-1)[1]).not.toHaveProperty('roles');
    fireEvent.change(name, { target: { value: 'Later edit' } });
  }
  if (scenario !== 'partial save') {
    reads.profile = Promise.withResolvers();
    act(() => pollApiResources(path => path.endsWith('/members/test-user')));
    await act(async () => reads.profile.resolve({ member: fresh }));
  }
  await act(async () => acknowledgement.resolve({
    member: { roles: scenario === 'partial save' ? fresh.roles : revoked.roles },
  }));
  reads.access = Promise.withResolvers();
  act(() => pollApiResources(path => path === accessPath));
  await act(async () => reads.access.resolve({ ...verified, mode: 'warn' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Auth' }));
  fireEvent.click(roles());
  fireEvent.click(await screen.findByRole('option', { name: 'kiosk' }));
  DaysideAPI.mockResolvedValueOnce({ ok: true });
  reads.profile = { promise: Promise.resolve({ member: { ...fresh, roles: ['member', 'kiosk', 'household-admin'] } }) };
  await act(async () => fireEvent.click(save));
  const [, saved, method] = DaysideAPI.mock.calls.findLast(([, , verb]) => verb === 'PUT');
  expect(method).toBe('PUT');
  expect(saved.display_name).toBe(scenario === 'refresh' ? 'Draft' : 'Later edit');
  expect([...saved.roles].sort()).toEqual(['household-admin', 'kiosk', 'member']);
  // The final acknowledgement contains only ok. Revert must keep the
  // accepted roles rather than returning to the first profile snapshot.
  fireEvent.click(screen.getByRole('tab', { name: 'Identity' }));
  fireEvent.change(name, { target: { value: 'Discard' } });
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Auth' }));
  expect([...document.querySelectorAll('.mantine-Pill-label')].map(pill => pill.textContent).sort())
    .toEqual(['kiosk', 'member']);
});

it.each(['before acknowledgement', 'after confirmation', 'failed confirmation'])(
  'never restores a removed role from a stale GET %s', async order => {
    const reads = holdReads();
    const submitted = { ...member.member, display_name: order };
    const old = { member: { ...submitted, roles: ['member', 'parent'] } };
    await act(async () => {
      reads.profile.resolve(old);
      reads.access.resolve({ ...verified, mode: 'warn' });
    });
    const name = screen.getByLabelText('Display Name');
    const auth = screen.getByRole('tab', { name: 'Auth' });
    fireEvent.click(auth);
    fireEvent.click(roles());
    fireEvent.click(await screen.findByRole('option', { name: 'parent' }));
    const save = screen.getByTestId('config-save-button');
    const put = Promise.withResolvers();
    DaysideAPI.mockImplementationOnce(() => put.promise);
    fireEvent.click(save);
    expect(DaysideAPI.mock.calls.at(-1).slice(1, 3)).toEqual([submitted, 'PUT']);
    fireEvent.click(screen.getByRole('tab', { name: 'Identity' }));
    fireEvent.change(name, { target: { value: 'Later edit' } });
    const stale = Promise.withResolvers();
    reads.profile = stale;
    await act(async () => pollApiResources(path => path.endsWith('/members/test-user')));
    expect(DaysideAPI.mock.calls.at(-1)[0]).toBe('/api/v1/admin/household/members/test-user');
    expect(DaysideAPI.mock.calls.at(-1)[2]).not.toBe('PUT');
    if (order === 'before acknowledgement') await act(async () => stale.resolve(structuredClone(old)));
    const after = Promise.withResolvers();
    reads.profile = after;
    DaysideAPI.mockClear();
    await act(async () => put.resolve({ ok: true, member: submitted }));
    expect(DaysideAPI.mock.calls.map(([path]) => path)).toEqual(['/api/v1/admin/household/members/test-user']);
    fireEvent.click(auth);
    expect(roles().readOnly).toBe(true);
    expect([...document.querySelectorAll('.mantine-Pill-label')].map(pill => pill.textContent)).toEqual(['member']);
    if (order === 'failed confirmation') {
      await act(async () => after.reject({ status: 400 }));
      await act(async () => stale.resolve(structuredClone(old)));
      expect(roles().readOnly).toBe(true);
      expect(screen.getByText('Couldn’t refresh editor')).toBeTruthy();
      reads.profile = Promise.withResolvers();
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    }
    const current = { member: { ...member.member, roles: ['member', 'household-admin'] } };
    await act(async () => reads.profile.resolve(current));
    if (order === 'after confirmation') await act(async () => stale.resolve(structuredClone(old)));
    expect(roles().readOnly).toBe(false);
    fireEvent.click(roles());
    fireEvent.click(await screen.findByRole('option', { name: 'kiosk' }));
    const next = { ...current.member, roles: ['member', 'kiosk', 'household-admin'], display_name: 'Later edit' };
    reads.profile = { promise: Promise.resolve({ member: next }) };
    DaysideAPI.mockResolvedValueOnce({ ok: true });
    await act(async () => fireEvent.click(save));
    expect(DaysideAPI.mock.calls.find(([, , method]) => method === 'PUT')[1]).toEqual(next);
  });
