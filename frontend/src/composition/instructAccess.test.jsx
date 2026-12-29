import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import AuthGate from '@/modules/Auth/AuthGate.jsx';
import { AssignmentLauncher } from '@/lib/identity/AssignmentLauncher.jsx';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { InstructAccess } from './instructAccess.jsx';

beforeAll(() => import('./school/teacher.jsx'), 120_000);
let asked;
beforeEach(() => {
  asked = [];
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async url => {
    asked.push(String(url));
    if (String(url).endsWith('/roster')) return Response.json([{ id: 'sample', name: 'Sam' }]);
    if (String(url).endsWith('/teachers')) return Response.json({ configured: true, teachers: [{ id: 'jordan', name: 'Jordan' }] });
    return Response.json({}, { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const Place = () => { const { pathname, search } = useLocation(); return <output>{pathname + search}</output>; };
function mount(url, data, app = 'instruct') {
  return render(<MantineProvider><PublicAuthContext.Provider value={{ data: { householdId: 'home', ...data } }}>
    <InstructAccess assignments={() => null}><MemoryRouter initialEntries={[url]}>
      <Place />
      <AssignmentLauncher host="school">My assignments</AssignmentLauncher>
      <Routes><Route path="*" element={<AuthGate app={app} scopedOnly>Instruct page</AuthGate>} /></Routes>
    </MemoryRouter></InstructAccess>
  </PublicAuthContext.Provider></MantineProvider>);
}

it.each([
  ['/school/teacher', '/school/teacher'],
  ['/school/teacher/queue?day=2026-12-28', '/school/teacher/queue?day=2026-12-28'],
  ['/school/teacher-next/curriculum', '/school/teacher-next/curriculum'],
  ['/instruct', '/school/teacher'],
])('opens School tools at %s without scoped sign-in', async (url, place) => {
  mount(url);
  expect(await screen.findByRole('navigation', { name: 'Workspace' }, { timeout: 10_000 })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Choose instructor' })).toBeTruthy();
  expect(screen.getAllByText(place)).toHaveLength(1);
  expect(screen.queryByText('Instruct page')).toBeNull();
  expect(screen.queryByText('My assignments')).toBeNull();
  await waitFor(() => expect(asked.length).toBeGreaterThan(1));
  expect(asked.filter(path => path.includes('/instruct'))).toEqual([]);
});

it('leaves other pages that need scoped sign-in closed', () => {
  mount('/settings/sessions', {}, 'settings');
  expect(screen.getByText('Detailed access control is turned off')).toBeTruthy();
});

it('keeps School tools away from a scoped station and a paired screen', async () => {
  fetch.mockImplementation(async () => Response.json({ error: 'signed out' }, { status: 401 }));
  mount('/school/teacher', { sessionMode: 'scoped', factorMethods: [] });
  expect(screen.getByRole('button', { name: 'My assignments' })).toBeTruthy();
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(screen.queryByRole('navigation', { name: 'Workspace' })).toBeNull();
  cleanup();
  mount('/school/teacher', { station: 'kitchen' });
  expect(screen.getByText('Unavailable on this screen')).toBeTruthy();
});
