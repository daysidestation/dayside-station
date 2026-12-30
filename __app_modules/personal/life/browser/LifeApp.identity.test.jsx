import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { invalidateApiResources } from '@/lib/hooks/useApiResource.js';
import LifeApp from './LifeApp.jsx';

vi.mock('../../../../frontend/src/lib/api.mjs', async importOriginal => ({
  ...await importOriginal(), DaysideAPI: vi.fn(),
}));
vi.mock('./hooks/useAppNotifications.js', () => ({ useAppNotifications: () => {} }));
afterEach(() => { localStorage.clear(); DaysideAPI.mockReset(); });

it.each([['beliefs', 'beliefs'], ['ceremonies', 'cadence']])(
  'holds the %s screen until the selected member resolves and retries a failed identity',
  async (route, endpoint) => {
    localStorage.setItem('life.username', 'bob');
    const member = { username: 'bob', displayName: 'Bob' };
    let rejectIdentity;
    let attempts = 0;
    const reads = [];
    DaysideAPI.mockImplementation(async path => {
      if (path === 'api/v1/life/users') return { users: [member] };
      if (path === 'api/v1/life/user?username=bob') {
        if (++attempts === 1) return new Promise((_, reject) => { rejectIdentity = reject; });
        return member;
      }
      reads.push(path);
      return endpoint === 'beliefs'
        ? { beliefs: [{ id: 'b', if: 'Bob marker', then: 'Bob outcome' }] }
        : { ceremonies: { unit_intention: { enabled: true, streak: 18 } } };
    });
    render(<MemoryRouter initialEntries={['/life/plan/' + route]}><Routes>
      <Route path="/life/*" element={<LifeApp />} />
    </Routes></MemoryRouter>);
    expect(screen.getByRole('main').closest('.ds-chrome')).toHaveAttribute('data-navigation', 'tabs');
    await waitFor(() => expect(rejectIdentity).toBeTypeOf('function'));
    expect(reads).toEqual([]);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Switch household member' })).toBeNull();
    await act(async () => rejectIdentity(new Error('Identity unavailable')));
    expect(await screen.findByRole('alert')).toHaveTextContent('Identity unavailable');
    expect(reads).toEqual([]);
    expect(screen.getByRole('button', { name: 'Switch household member' })).toHaveTextContent('Choose member');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(endpoint === 'beliefs' ? 'If Bob marker' : '18 streak')).toBeVisible();
    expect(reads).toEqual(['/api/v1/life/plan/' + endpoint + '?username=bob']);
  },
);

it('keeps the saved member and their screen available when the optional switcher roster fails', async () => {
  localStorage.setItem('life.username', 'bob');
  const member = { username: 'bob', displayName: 'Bob' };
  let resolveRosterRetry;
  let rosterReads = 0;
  let identityReads = 0;
  let contentReads = 0;
  DaysideAPI.mockImplementation(async path => {
    if (path === 'api/v1/life/users') {
      rosterReads += 1;
      if (rosterReads === 1) throw new Error('Roster unavailable');
      return new Promise(resolve => { resolveRosterRetry = resolve; });
    }
    if (path === 'api/v1/life/user?username=bob') { identityReads += 1; return member; }
    if (path === '/api/v1/life/plan/beliefs?username=bob') {
      contentReads += 1;
      return { beliefs: [{ id: 'b', if: 'Bob marker', then: 'Bob outcome' }] };
    }
    throw new Error('Unexpected fixture request ' + path);
  });
  render(<MemoryRouter initialEntries={['/life/plan/beliefs']}><Routes>
    <Route path="/life/*" element={<LifeApp />} />
  </Routes></MemoryRouter>);
  expect(await screen.findByText('If Bob marker')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(localStorage.getItem('life.username')).toBe('bob');
  expect(rosterReads).toBe(1);
  expect(identityReads).toBe(1);
  expect(contentReads).toBe(1);

  const retry = screen.getByRole('button', { name: 'Retry household members' });
  fireEvent.click(retry);
  await waitFor(() => expect(rosterReads).toBe(2));
  expect(screen.getByText('If Bob marker')).toBeVisible();
  expect(identityReads).toBe(1);
  expect(contentReads).toBe(1);
  expect(localStorage.getItem('life.username')).toBe('bob');

  await act(async () => resolveRosterRetry({ users: [member, { username: 'amy', displayName: 'Amy' }] }));
  const switcher = await screen.findByRole('button', { name: 'Switch household member' });
  expect(switcher).toHaveTextContent('Bob');
  expect(switcher).toHaveAccessibleDescription('Bob');
  expect(identityReads).toBe(1);
  expect(contentReads).toBe(1);
  expect(rosterReads).toBe(2);
});

it('clears the previous member during a switch and waits for the resolved identity', async () => {
  localStorage.setItem('life.username', 'bob');
  let resolveSam;
  DaysideAPI.mockImplementation(async path => {
    if (path === 'api/v1/life/users') return { users: [
      { username: 'bob', displayName: 'Bob' }, { username: 'sam', displayName: 'Sam' },
    ] };
    if (path === 'api/v1/life/user?username=bob') return { username: 'bob', displayName: 'Bob' };
    if (path === 'api/v1/life/user?username=sam') return new Promise(resolve => { resolveSam = resolve; });
    return { beliefs: [{ id: 'b', if: path.endsWith('bob') ? 'Bob' : 'Sam', then: 'Outcome' }] };
  });
  render(<MemoryRouter initialEntries={['/life/plan/beliefs']}><Routes>
    <Route path="/life/*" element={<LifeApp />} />
  </Routes></MemoryRouter>);
  expect(await screen.findByText('If Bob')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Appearance' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Switch household member' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Sam' }));
  await waitFor(() => expect(resolveSam).toBeTypeOf('function'));
  expect(localStorage.getItem('life.username')).toBe('sam');
  expect(screen.queryByText('If Bob')).toBeNull();
  await act(async () => resolveSam({ username: 'sam', displayName: 'Samuel' }));
  expect(await screen.findByText('If Sam')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Switch household member' })).toHaveTextContent('Samuel');
});

it('ignores a late response for A', async () => {
  localStorage.setItem('life.username', 'A');
  const pending = new Map();
  const member = username => ({ username, displayName: username });
  DaysideAPI.mockImplementation(async path => {
    if (path === 'api/v1/life/users') return { users: ['A', 'B'].map(member) };
    const username = path.split('username=')[1];
    if (path.startsWith('api/v1/life/user?')) return new Promise(resolve => pending.set(username, resolve));
    return { beliefs: [{ id: 'b', if: username + ' only', then: 'Outcome' }] };
  });
  render(<MemoryRouter initialEntries={['/life/plan/beliefs']}><Routes>
    <Route path="/life/*" element={<LifeApp />} />
  </Routes></MemoryRouter>);
  async function selectMember(username) {
    fireEvent.click(await screen.findByRole('button', { name: 'Switch household member' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: username }));
  }
  async function resolveIdentity(username) {
    await waitFor(() => expect(pending.has(username)).toBe(true));
    await act(async () => pending.get(username)(member(username)));
  }
  await selectMember('B');
  await resolveIdentity('B');
  await resolveIdentity('A');
  expect(await screen.findByText('If B only')).toBeVisible();
  expect(screen.queryByText('If A only')).toBeNull();
});

it('keeps the settled page mounted when its identity refresh fails', async () => {
  localStorage.setItem('life.username', 'bob');
  const identityPath = 'api/v1/life/user?username=bob';
  const member = { username: 'bob', displayName: 'Bob' };
  let identityReads = 0;
  let rejectRefresh;
  DaysideAPI.mockImplementation(async path => {
    if (path === 'api/v1/life/users') return { users: [member] };
    if (path === identityPath) {
      if (++identityReads === 2) return new Promise((_, reject) => { rejectRefresh = reject; });
      return member;
    }
    return { beliefs: [{ id: 'b', if: 'Bob only', then: 'Outcome' }] };
  });
  render(<MemoryRouter initialEntries={['/life/plan/beliefs']}><Routes>
    <Route path="/life/*" element={<LifeApp />} />
  </Routes></MemoryRouter>);
  const marker = await screen.findByText('If Bob only');
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
  expect(screen.getByRole('button', { name: 'Log' })).toBeVisible();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  act(() => invalidateApiResources(path => path === identityPath));
  await waitFor(() => expect(marker.closest('[aria-busy="true"]')).toBeTruthy());
  await act(async () => rejectRefresh(new Error('Offline')));
  expect(screen.getByRole('alert')).toHaveTextContent('Refresh failed');
  expect(marker.isConnected).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.getByText('If Bob only')).toBe(marker);
});

it.each(['/life/plan/beliefs', '/life/log'])('opens Log from %s through the palette and retains only an existing Log visit', async pathname => {
  localStorage.setItem('life.username', 'bob');
  const member = { username: 'bob', displayName: 'Bob' };
  DaysideAPI.mockImplementation(async path => {
    if (path === 'api/v1/life/users') return { users: [member] };
    if (path === 'api/v1/life/user?username=bob') return member;
    return { days: [], beliefs: [] };
  });
  const state = { logView: { owner: 'bob', visitKey: 'saved', scope: 'week', categories: [] } };
  let location;
  function Location() {
    location = useLocation();
    return null;
  }
  render(<MemoryRouter initialEntries={[{ pathname, state }]}>
    <Location />
    <Routes><Route path="/life/*" element={<LifeApp />} /></Routes>
  </MemoryRouter>);
  await screen.findByText('Bob');
  const before = location.key;
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
  fireEvent.click(await screen.findByRole('button', { name: 'Log' }));
  await waitFor(() => expect(location.key).not.toBe(before));
  expect(location.pathname).toBe('/life/log');
  expect(location.state).toEqual(pathname === '/life/log' ? state : null);
});

it('keeps Notes outside Life and suppresses disabled journal category reads', async () => {
  localStorage.setItem('life.modules.v1.local', JSON.stringify(['timeline', 'notes', 'capture']));
  const member = { username: 'reader', displayName: 'Reader' };
  DaysideAPI.mockImplementation(async path => {
    if (path === 'api/v1/life/users') return { users: [member] };
    if (path === 'api/v1/life/user') return member;
    return { days: {} };
  });
  render(<MemoryRouter initialEntries={['/life/log/category/journal']}>
    <Routes><Route path="/life/*" element={<LifeApp />} /></Routes>
  </MemoryRouter>);
  expect(await screen.findByLabelText('Ending')).toBeVisible();
  expect(DaysideAPI.mock.calls.some(([path]) => path.includes('/category/journal'))).toBe(false);
  expect(screen.queryByRole('link', { name: /Notes/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Life tools' }));
  fireEvent.click(screen.getByRole('button', { name: 'Capture' }));
  expect(screen.getByRole('link', { name: /Open Notes/ })).toHaveAttribute('href', '/notes');
  expect(screen.queryByRole('link', { name: /New journal entry/ })).toBeNull();
});
