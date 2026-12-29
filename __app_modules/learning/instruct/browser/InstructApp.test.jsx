import { afterEach, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { registeredRoutes } from '@/composition/generated/Routes.jsx';
import InstalledInstruct from '@/composition/instruct.jsx';
import express from 'express';
import request from 'supertest';

import { InstructApp } from './InstructApp.jsx';
import { createInstructRouter } from '#composition/instruct.mjs';
import { createFoundationActionCatalog } from '#apps/auth/ActionCatalog.mjs';

const scopedAuth = {
  catalog: createFoundationActionCatalog(),
  accessService: { authorize: async () => ({ effect: 'allow', policyRevision: 1 }) },
  routes: { isCurrent: () => true }, sessionStore: { resolve: () => true },
};

const path = '/api/v1/instruct/today';
const suffix = '?section=math&return=%2Fschool%3Fx%3D1&studyDay=2026-12-28#work';
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem('ds_token');
});

function Destination() {
  const { pathname, search, hash } = useLocation();
  return <output>{pathname + search + hash}</output>;
}

function mount(apps, today) {
  const fetch = vi.fn(async url => {
    if (url === '/api/v1/auth/me') return Response.json({
      householdId: 'home', accountId: 'adult', personId: 'person', sessionId: 'sid', apps,
    });
    if (url.startsWith('/api/v1/instruct/')) return today(url);
    throw new Error('Unexpected request');
  });
  vi.stubGlobal('fetch', fetch);
  render(<MemoryRouter initialEntries={['/instruct' + suffix]}>
    <MantineProvider>
      <PublicAuthContext.Provider value={{ data: { sessionMode: 'scoped', householdId: 'home' } }}>
        <Routes>
          {registeredRoutes({ InstructApp: InstalledInstruct, StationEntry: Destination })}
          <Route path="/school/teacher" element={<Destination />} />
        </Routes>
      </PublicAuthContext.Provider>
    </MantineProvider>
  </MemoryRouter>);
}

it('denies a delegated administrator at the mounted gate before fetching Today', async () => {
  const today = vi.fn();
  mount(['admin'], today);
  expect(await screen.findByText('Access denied')).toBeTruthy();
  expect(today).not.toHaveBeenCalled();
  expect(screen.queryByText('Today')).toBeNull();
});

it('rejects profile-only access', async () => {
  const app = express();
  const listLearners = vi.fn(() => [{ id: 'sample', name: 'Sam' }]);
  let identity;
  app.use((req, res, next) => {
    req.authIdentity = identity;
    req.householdId = 'home';
    req.user = { sub: 'teacher', roles: ['admin'] };
    next();
  });
  app.use('/api/v1/instruct', createInstructRouter({ scopedAuth, householdId: 'home', clock: () => Date.parse('2026-12-28T12:00Z'), schoolLearnerDirectory: { listLearners } }));
  const guest = request(app);
  const denied = await guest.get(path + '?teacherId=teacher');
  expect(denied.status).toBe(403);
  expect(denied.body).toEqual({ error: 'Access denied' });
  expect(listLearners).not.toHaveBeenCalled();

  identity = {
    actor: { kind: 'account', id: 'adult' }, householdId: 'home', session: { id: 'sid' },
    evidence: [{ kind: 'session', ref: 'sid', expiresAt: Date.parse('2026-12-29T12:00Z') }],
    membership: { householdId: 'home', accountId: 'adult', ageClass: 'adult', active: true, roles: ['admin'] },
  };
  localStorage.setItem('ds_token', 'conflicting-legacy-bearer');
  mount(['admin', 'instruct'], async url => {
    const response = await request(app).get(url);
    return Response.json(response.body, { status: response.status });
  });
  expect(await screen.findByText('Sam')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Today' })).toBeTruthy();

  expect(screen.getByRole('button', { name: 'Account' })).toBeTruthy();
  fireEvent.click(screen.getByRole('link', { name: 'People' }));
  expect(await screen.findByText('School instructors')).toBeTruthy();
  const calls = fetch.mock.calls.filter(([url]) => url.startsWith('/api/v1/instruct/'));
  expect(calls.some(([url]) => url.startsWith('/api/v1/instruct/people?'))).toBe(true);
  for (const [, init] of calls) {
    expect(init.credentials).toBe('same-origin');
    expect(new Headers(init.headers).has('authorization')).toBe(false);
  }
  const today = screen.getByRole('link', { name: 'Today' });
  expect(today.getAttribute('href')).toBe('/instruct' + suffix);
  fireEvent.click(today);
  fireEvent.click(await screen.findByRole('link', { name: 'Open Teacher' }));
  expect(await screen.findByText('/school/teacher' + suffix)).toBeTruthy();
});

it('shows neither learner data nor Teacher navigation when denied', async () => {
  render(<MemoryRouter><InstructApp api={{ today: async () => null }} /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Available apps' }).getAttribute('href')).toBe('/');
  expect(screen.queryByText('Sam')).toBeNull();
  expect(screen.queryByText('Open Teacher')).toBeNull();
});

it('retries a failed read and links an empty roster to School setup', async () => {
  const today = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ studyDay: '2026-12-28', roster: [] });
  render(<MemoryRouter><InstructApp api={{ today }} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect((await screen.findByRole('link', { name: 'Set up School' })).getAttribute('href')).toBe('/admin/household/setup');
});
