// @vitest-environment dayside-dom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { config, seen } = vi.hoisted(() => {
  // Read once, when the page's module loads.
  window.localStorage.setItem('fitness.fleetDeviceId', 'demo-gym');
  return { config: { current: {} }, seen: [] };
});
vi.mock('../../../../frontend/src/lib/api.mjs', async original => ({
  ...await original(), DaysideAPI: vi.fn(async path => (path === '/api/v1/fitness' ? structuredClone(config.current) : {})),
}));
// The real component, with a build id as a built page has, and a note of what the page told it.
vi.mock('../../../../__capabilities/screen-host/browser/refresh.mjs', async original => {
  const { ScreenRefresh } = await original();
  return { ScreenRefresh: props => { seen.push(props); return <ScreenRefresh {...props} running="old" />; } };
});

const { default: FitnessApp } = await import('./FitnessApp.jsx');
beforeEach(() => { seen.length = 0; });
afterEach(cleanup);

const HOME = { screens: { home: { layout: { direction: 'row', children: [] } } } };

it.each([undefined, false, true])('draws the fitness page with refresh_when_idle: %s', async (setting) => {
  // As the station sends it: every block at the top level.
  config.current = { ...HOME, refresh_when_idle: setting };
  const view = render(<MemoryRouter initialEntries={['/fitness']}><FitnessApp /></MemoryRouter>);
  await waitFor(() => expect(view.container.querySelector('[data-fitness-ready="true"]')).toBeTruthy(), { timeout: 10_000 });
  await waitFor(() => expect(seen.at(-1)).toMatchObject({ enabled: setting === true, deviceId: 'demo-gym', home: 'fitness', busy: null }));
}, 30_000);

it('any screen but the home one counts as open', async () => {
  config.current = { screens: { ...HOME.screens, chart: HOME.screens.home }, refresh_when_idle: true };
  render(<MemoryRouter initialEntries={['/fitness/chart']}><FitnessApp /></MemoryRouter>);
  await waitFor(() => expect(seen.at(-1)).toMatchObject({ enabled: true, busy: 'open' }), { timeout: 10_000 });
}, 30_000);
