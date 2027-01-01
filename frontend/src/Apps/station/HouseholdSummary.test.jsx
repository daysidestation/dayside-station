// @vitest-environment dayside-dom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DaysideAPI } from '../../lib/api.mjs';
import { pollApiResources, useApiResource } from '../../lib/hooks/useApiResource.js';
import { HouseholdSummary, StationSetup } from './HouseholdSummary.jsx';

vi.mock('../../lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../lib/hooks/useApiResource.js', async original => {
  const hooks = await original();
  return { ...hooks, useApiResource: vi.fn(hooks.useApiResource) };
});

function viewport(width) {
  vi.stubGlobal('matchMedia', query => ({
    matches: query === '(min-width: 1100px)' && width >= 1100,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

let resources;
beforeEach(() => {
  viewport(1440);
  resources = {
    '/api/v1/admin/household': { data: { members: [{ display_name: 'Member A' }] } },
    '/api/v1/admin/integrations': { data: { integrations: [{ hasAuth: false }] } },
    '/api/v1/admin/setup': { data: { apps: ['on', 'off', 'by-hand'].map(state => ({ state })), restartRequired: false } },
  };
  useApiResource.mockImplementation(path => resources[path]);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function summary(scope, props = {}) {
  const wrapper = ({ children }) => <MemoryRouter><MantineProvider>{children}</MantineProvider></MemoryRouter>;
  return render(<HouseholdSummary adminScope={scope} {...props} />, { wrapper });
}

function connectedHousehold() {
  resources['/api/v1/admin/household'].data.members = [{ username: 'sam', display_name: 'Sam' }];
  resources['/api/v1/admin/integrations'].data.integrations = [
    { provider: 'plex', category: 'media', hasAuth: true }, { provider: 'withings', hasAuth: false },
  ];
}

it('shows household people and configured services', () => {
  connectedHousehold();
  const { container } = summary('one');
  expect(screen.getByRole('link', { name: 'Sam' })).toHaveAttribute('href', '/admin/household/members/sam');
  expect(container.querySelector('img[src*="/users/sam"]')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Plex' })).toHaveAttribute('href', '/admin/system/integrations/plex');
  expect(screen.queryByText('Withings')).toBeNull();
});

it('counts missing profiles without exposing the username, link or portrait', () => {
  resources['/api/v1/admin/household'].data.members = [
    { username: 'private-id', display_name: 'private-id' },
    { username: 'Alex', display_name: 'Alex', role: 'member' },
  ];
  const { container } = summary('one');
  expect(screen.getByRole('link', { name: '2 members' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Alex' })).toHaveAttribute('href', '/admin/household/members/Alex');
  expect(container.textContent).not.toContain('private-id');
  expect(container.querySelector('a[href*="private-id"], img[src*="private-id"]')).toBeNull();
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
});

it('counts invalid or blank display names without rendering them', () => {
  resources['/api/v1/admin/household'].data.members = [
    { username: 'one', display_name: 42 }, { username: 'two', display_name: true },
    { username: 'three', display_name: '  ' }, { username: 'four', display_name: {} },
  ];
  const { container } = summary('one');
  expect(screen.getByRole('link', { name: '4 members' })).toBeVisible();
  expect(screen.queryByRole('list', { name: 'Members' })).toBeNull();
  expect(container.querySelector('img')).toBeNull();
});

it('drops the previous household on revoke', () => {
  connectedHousehold();
  const { rerender } = summary('one');
  expect(screen.getByRole('link', { name: '1 member' })).toBeVisible();
  rerender(<HouseholdSummary adminScope={null} featuresOff={[]} />);
  expect(screen.queryByRole('link', { name: '1 member' })).toBeNull();
  expect(document.querySelector('img[src*="/users/sam"]')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Plex' })).toBeNull();
});

it('makes no private requests without a grant', () => {
  summary(null);
  expect(useApiResource).not.toHaveBeenCalled();
});

it('distinguishes an unknown member inventory from zero', () => {
  resources['/api/v1/admin/household'] = { error: new Error('Offline') };
  summary('one');
  expect(screen.getByText('Members unavailable')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Add a member' })).toBeNull();
  expect(screen.queryByText('Getting Started')).toBeNull();
});

it('offers setup for an unfinished app', () => {
  resources['/api/v1/admin/setup'].data.apps = [{ state: 'unfinished' }];
  summary('one');
  expect(screen.getByRole('link', { name: 'Finish app setup' })).toHaveAttribute('href', '/admin/household/setup');
});

it('ignores a late household response after an account switch', async () => {
  useApiResource.mockReset();
  let resolveFirst;
  DaysideAPI.mockImplementation(path => resources[path].data)
    .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }));
  const { rerender } = summary('one');
  resources['/api/v1/admin/household'].data = { members: [{ display_name: 'Member B' }, {}] };
  rerender(<HouseholdSummary adminScope="two" featuresOff={[]} />);
  await screen.findByRole('link', { name: '2 members' });
  await act(async () => resolveFirst({ members: [{ display_name: 'Member A' }] }));
  expect(screen.queryByRole('link', { name: '1 member' })).toBeNull();
  expect(screen.getByRole('link', { name: '2 members' })).toBeVisible();
});

it('disables reads and links for excluded admin destinations', () => {
  const { rerender } = summary('one');
  rerender(<HouseholdSummary adminScope="one" featuresOff={[{ admin: ['/admin/household'] }]} />);
  expect(screen.queryByRole('link', { name: '1 member' })).toBeNull();
  expect(useApiResource).toHaveBeenCalledWith('/api/v1/admin/household', expect.objectContaining({ enabled: false }));
});

it.each([401, 403])('hides all private sections and branding on %i', status => {
  resources['/api/v1/admin/household'] = { error: { status } };
  summary('one', { householdName: 'Maple House' });
  expect(screen.queryByRole('complementary', { name: 'Household' })).toBeNull();
  expect(screen.queryByText('Maple House')).toBeNull();
});

it('shows unfinished setup and restart without revealing answers or identifiers', () => {
  resources['/api/v1/admin/household'].data.members = [{ username: 'private' }];
  resources['/api/v1/admin/setup'].data = {
    apps: [{ id: 'app', title: 'Calendar', state: 'unfinished', answers: { url: 'private' } }],
    restartRequired: true,
  };
  resources['/api/v1/admin/integrations'].data.integrations = [{ hasAuth: true, token: 'private' }];
  const { container } = summary('one');
  const links = screen.getAllByRole('link');
  expect(links).toHaveLength(3);
  expect(links[0]).toHaveAccessibleName('Finish app setup and restart the station');
  expect(links[0]).toHaveAttribute('href', '/admin/household/setup');
  expect(screen.getByRole('link', { name: '1 integration' })).toBeVisible();
  expect(container.textContent).not.toContain('private');
});

it('identifies the unavailable section on each retry button', () => {
  resources['/api/v1/admin/household'] = resources['/api/v1/admin/setup'] = { error: new Error('Offline') };
  summary('one');
  expect(screen.getByRole('button', { name: 'Retry Members' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Retry App setup' })).toBeVisible();
});

it('offers setup for confirmed empty resources', () => {
  resources['/api/v1/admin/household'] = { data: { members: [] } };
  summary('one');
  expect(screen.getByRole('link', { name: 'Add a member' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Add an integration' })).toBeVisible();
  expect(screen.queryByText('App setup complete')).toBeNull();
});

it('keeps a pending restart visible above the collapsed list on phones', () => {
  viewport(390);
  resources['/api/v1/admin/setup'].data.restartRequired = true;
  summary('one', { householdName: 'Maple House' });
  expect(screen.getByRole('link', { name: 'Restart the station' })).toBeVisible();
  expect(screen.getByRole('complementary', { name: 'Household' })).toBeVisible();
  const disclosure = screen.getByRole('button', { name: 'Maple House' });
  expect(disclosure).toHaveTextContent('Maple House');
  expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('link', { name: '1 member' })).toBeNull();
  fireEvent.click(disclosure);
  expect(disclosure).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('link', { name: '1 member' })).toBeVisible();
});

it('uses Household as the disclosure name when there is no visible house name', () => {
  viewport(390);
  summary('one');
  expect(screen.getByRole('button', { name: 'Household' })).toHaveTextContent('Household');
});

it('keeps the household name and setup space without an empty landmark when both indexes are excluded', () => {
  const { container } = summary('one', {
    householdName: 'Maple House',
    featuresOff: [{ admin: ['/admin/household/members', '/admin/system/integrations'] }],
  });
  expect(screen.getByText('Maple House')).toBeVisible();
  expect(screen.queryByRole('complementary')).toBeNull();
  expect(container.querySelector('.station-setup.ds-slot--empty')).toBeTruthy();
  expect(screen.queryByText('Household')).toBeNull();
});

it('encodes detail paths, keeps display-only names plain and honors individual exclusions', () => {
  resources['/api/v1/admin/household'].data.members = [
    { username: 'sam/a', display_name: 'Sam' }, { display_name: 'Alex' }, { username: 'jo', display_name: 'Jo' },
  ];
  resources['/api/v1/admin/integrations'].data.integrations = [
    { provider: 'openai', hasAuth: true }, { provider: 'homeassistant', hasAuth: true },
    { provider: 'My/app', hasAuth: true, url: 'https://private' }, { provider: 'plex', hasAuth: 'false' },
  ];
  const { container } = summary('one', { featuresOff: [{ admin: [
    '/admin/household/members/jo', '/admin/system/integrations/openai',
  ] }] });
  expect(screen.getByRole('link', { name: 'Sam' })).toHaveAttribute('href', '/admin/household/members/sam%2Fa');
  const avatar = container.querySelector('img[src="/api/v1/static/img/users/sam%2Fa?w=80"]');
  expect(avatar.closest('[aria-hidden="true"]')).toBeTruthy();
  fireEvent.error(avatar);
  const member = screen.getByRole('link', { name: 'Sam' });
  expect(member.querySelector('img')).toHaveAttribute('src', '/api/v1/static/img/users/user?w=80');
  expect(member.querySelector('[aria-hidden="true"]').textContent).toBe('');
  expect(screen.getByText('Alex')).toBeVisible();
  expect(screen.queryByRole('link', { name: /Alex|Jo|OpenAI|Plex/ })).toBeNull();
  expect(screen.getByRole('link', { name: '3 integrations' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Home Assistant' })).toBeVisible();
  expect(container.querySelector('a[href="/admin/system/integrations/My%2Fapp"]')).toBeTruthy();
  expect(container.textContent).not.toContain('private');
});

it('counts each configured provider once across categories and keeps unlabelled services in the count', () => {
  resources['/api/v1/admin/integrations'].data.integrations = [
    { provider: 'openai', category: 'ai', hasAuth: true },
    { provider: 'openai', category: 'messaging', hasAuth: true },
    { hasAuth: true }, { provider: '', hasAuth: true },
  ];
  summary('one');
  expect(screen.getByRole('link', { name: '3 integrations' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'OpenAI' })).toHaveAttribute('href', '/admin/system/integrations/openai');
});

it('keeps independent placeholders and never exposes refused private results', () => {
  for (const key of Object.keys(resources)) resources[key] = { loading: true };
  const { container, rerender } = summary('one');
  expect(container.querySelectorAll('.ds-slot--loading')).toHaveLength(3);
  const data = { members: [{ display_name: 'Taylor' }] };
  resources['/api/v1/admin/household'] = { data, error: { status: 500 } };
  rerender(<HouseholdSummary adminScope="one" />);
  expect(screen.getByText('Taylor')).toBeVisible();
  expect(container.querySelectorAll('.ds-slot--loading')).toHaveLength(2);
  resources['/api/v1/admin/household'] = { data, error: { status: 403 } };
  rerender(<HouseholdSummary adminScope="one" />);
  expect(screen.queryByText('Taylor')).toBeNull();
});

it.each([StationSetup, HouseholdSummary])('keeps the setup link through a failed poll and retry in $name', async Owner => {
  useApiResource.mockReset();
  const held = Promise.withResolvers();
  const action = { apps: [], onboarding: { step: 'services' } };
  let answer = action;
  DaysideAPI.mockImplementation(async path => path.endsWith('/setup') ? answer : resources[path].data);
  render(<MemoryRouter><MantineProvider><Owner adminScope="one" /></MantineProvider></MemoryRouter>);
  const link = await screen.findByRole('link', { name: 'Continue setup' });
  answer = held.promise;
  await act(async () => pollApiResources(path => path.endsWith('/setup')));
  expect(link).toBeVisible();
  await act(async () => held.reject(Object.assign(new Error('Unavailable'), { status: 500 })));
  expect(link).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent(/refresh/);
  answer = action;
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry App setup' })));
  expect(screen.queryByRole('status')).toBeNull();
  expect(link).toBeVisible();
});
