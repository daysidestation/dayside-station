import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

const resource = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: resource }));
vi.mock('../../../lib/api.mjs', () => ({ daysideApiResponse: async () => new Response('', { status: 503 }) }));
import { systemFixture } from './accessFixtures.js';
import { fixtureResource, inAccess } from './accessTestKit.jsx';
import { SYSTEM_PATH, linkTo } from './accessLinks.js';

afterEach(() => { cleanup(); resource.mockReset(); });
const open = overrides => { resource.mockImplementation(fixtureResource(overrides)); return render(inAccess(SYSTEM_PATH)); };
const part = name => screen.getByRole('heading', { level: 2, name: new RegExp(`^${name}`) }).closest('section');

it('shows what runs without a person: each service with its call list, the jobs, and the test roles, with nothing to edit', () => {
  open();
  const system = systemFixture();
  expect(screen.getByRole('heading', { level: 1, name: 'System and test' })).toBeTruthy();
  const services = within(part('Background services'));
  expect(services.getByRole('link', { name: 'Sensor relay' }).getAttribute('href')).toBe(linkTo({ kind: 'service', id: 'relay-one' }));
  for (const call of system.services[0].calls) expect(services.getByText(call.entry)).toBeTruthy();
  expect(services.getAllByText('when its condition holds')).toHaveLength(system.services.flatMap(row => row.calls).filter(call => call.conditional).length);
  expect(part('Scheduled jobs').querySelectorAll('tbody tr')).toHaveLength(system.jobs.length);
  expect(within(part('Test roles')).getByText(/They exist in test installations only and cannot be given in a household/)).toBeTruthy();
  expect(part('Test roles').querySelectorAll('tbody tr')).toHaveLength(system.harnessRoles.length);
  expect(document.querySelector('.access--system').querySelectorAll('button, input, select')).toHaveLength(0);
  // It is reached from Roles, and stands under Roles in the bar.
  expect(screen.getByRole('navigation', { name: 'Access' }).querySelector('[aria-current="page"]').textContent).toBe('Roles');
});

it('says so when the server cannot say, and when a part is empty', () => {
  open({ 'api/v1/admin/access/system': { readOnly: true, services: [], jobs: [], harnessRoles: [] } });
  expect(screen.getAllByText('none')).toHaveLength(3);
  cleanup();
  open({ 'api/v1/admin/access/system': 500 });
  expect(screen.getByRole('alert')).toBeTruthy();
});
