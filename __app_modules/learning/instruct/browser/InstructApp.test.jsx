import { it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import express from 'express';
import request from 'supertest';

import { InstructApp } from './InstructApp.jsx';
import { createInstructRouter } from '#composition/instruct.mjs';

const path = '/api/v1/instruct/today';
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
  app.use('/api/v1/instruct', createInstructRouter({ householdId: 'home', clock: () => Date.parse('2026-12-28T12:00Z'), schoolLearnerDirectory: { listLearners } }));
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
  render(<MemoryRouter initialEntries={['/instruct?section=math#work']}>
    <InstructApp api={{ today: async () => (await request(app).get(path)).body }} />
  </MemoryRouter>);
  expect(await screen.findByText('Sam')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Today' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Today' }).getAttribute('href')).toBe('/instruct');
  expect(screen.getByRole('link', { name: 'Open Teacher' }).getAttribute('href')).toBe('/school/teacher?section=math#work');
  expect(screen.getByRole('button', { name: 'Account' })).toBeTruthy();
});

it('shows neither learner data nor Teacher navigation when denied', async () => {
  render(<MemoryRouter><InstructApp api={{ today: async () => null }} /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('Sam')).toBeNull();
  expect(screen.queryByText('Open Teacher')).toBeNull();
});

it('retries a failed read and links an empty roster to School setup', async () => {
  const today = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ studyDay: '2026-12-28', roster: [] });
  render(<MemoryRouter><InstructApp api={{ today }} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect((await screen.findByRole('link', { name: 'Set up School' })).getAttribute('href')).toBe('/admin/household/setup');
});
