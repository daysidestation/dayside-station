// @vitest-environment dayside-dom
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DaysideAPI } from '../../lib/api.mjs';
import { useApiResource } from '../../lib/hooks/useApiResource.js';
import { HouseholdSummary } from './HouseholdSummary.jsx';

vi.mock('../../lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../lib/hooks/useApiResource.js', async original => ({
  useApiResource: vi.fn((await original()).useApiResource),
}));

let resources;
beforeEach(() => {
  resources = {
    '/api/v1/admin/household': { data: { members: [{ display_name: 'Member A' }] } },
    '/api/v1/screens': { data: { screens: [{}] } },
    '/api/v1/admin/integrations': { data: { integrations: [{ hasAuth: false }] } },
    '/api/v1/admin/setup': { data: { apps: ['on', 'off', 'by-hand'].map(state => ({ state })), restartRequired: false } },
  };
  useApiResource.mockImplementation(path => resources[path]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function summary(scope) {
  const wrapper = ({ children }) => <MemoryRouter><MantineProvider>{children}</MantineProvider></MemoryRouter>;
  return render(<HouseholdSummary adminScope={scope} featuresOff={[]} />, { wrapper });
}

it('drops the previous household on revoke', () => {
  const { rerender } = summary('one');
  expect(screen.getByText('Member A')).toBeVisible();
  rerender(<HouseholdSummary adminScope={null} featuresOff={[]} />);
  expect(screen.queryByText('Member A')).toBeNull();
});

it('makes no private requests without a grant', () => {
  summary(null);
  expect(useApiResource).not.toHaveBeenCalled();
});

it('distinguishes an unknown screen inventory from zero', () => {
  resources['/api/v1/screens'] = { error: new Error('Offline') };
  summary('one');
  expect(screen.getByText('Screens unavailable')).toBeVisible();
  expect(screen.queryByText('Getting Started')).toBeNull();
});

it('shows only actionable steps', () => {
  const { rerender } = summary('one');
  expect(screen.queryByText('Getting Started')).toBeNull();
  resources['/api/v1/screens'].data.screens = [];
  rerender(<HouseholdSummary adminScope="one" featuresOff={[]} />);
  expect(screen.getByRole('link', { name: 'Set up a screen' })).toHaveAttribute('href', '/admin/household/screens');
});

it('ignores a late household response after an account switch', async () => {
  useApiResource.mockReset();
  let resolveFirst;
  DaysideAPI.mockImplementation(path => resources[path].data)
    .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }));
  const { rerender } = summary('one');
  resources['/api/v1/admin/household'].data = { members: [{ display_name: 'Member B' }] };
  rerender(<HouseholdSummary adminScope="two" featuresOff={[]} />);
  await screen.findByText('Member B');
  await act(async () => resolveFirst({ members: [{ display_name: 'Member A' }] }));
  expect(screen.queryByText('Member A')).toBeNull();
  expect(screen.getByText('Member B')).toBeVisible();
});

it('disables reads and links for excluded admin destinations', () => {
  const { rerender } = summary('one');
  rerender(<HouseholdSummary adminScope="one" featuresOff={[{ admin: ['/admin/household'] }]} />);
  expect(screen.queryByText('Member A')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Screens' })).toBeNull();
  expect(useApiResource).toHaveBeenCalledWith('/api/v1/screens', expect.objectContaining({ enabled: false }));
});

it('hides all private sections on authorization failure', () => {
  resources['/api/v1/screens'] = { error: { status: 403 } };
  summary('one');
  expect(screen.queryByText('Your Household')).toBeNull();
});

it('shows unfinished setup and restart without revealing answers or identifiers', () => {
  resources['/api/v1/admin/household'].data.members = [{ username: 'private' }];
  resources['/api/v1/admin/setup'].data = {
    apps: [{ id: 'app', title: 'Calendar', state: 'unfinished', answers: { url: 'private' } }],
    restartRequired: true,
  };
  resources['/api/v1/screens'].data.screens = [{ id: 'private' }];
  resources['/api/v1/admin/integrations'].data.integrations = [{ hasAuth: true, token: 'private' }];
  const { container } = summary('one');
  expect(screen.getByText('Member')).toBeVisible();
  expect(screen.getByText('Calendar needs setup')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Restart the station' })).toBeVisible();
  expect(container.textContent).not.toContain('private');
});

it('identifies the unavailable section on each retry button', () => {
  resources['/api/v1/screens'] = resources['/api/v1/admin/setup'] = { error: new Error('Offline') };
  summary('one');
  expect(screen.getByRole('button', { name: 'Retry Screens' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Retry App setup' })).toBeVisible();
});

it('shows a count for a confirmed empty member list', () => {
  resources['/api/v1/admin/household'] = { data: { members: [] } };
  summary('one');
  expect(screen.getAllByText('0 configured')).toHaveLength(2);
});
