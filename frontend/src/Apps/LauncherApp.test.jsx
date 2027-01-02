// @vitest-environment dayside-dom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { afterEach, expect, it, vi } from 'vitest';
import { PublicAuthContext } from '../modules/Auth/PublicAuthContext.jsx';
import LauncherApp from './LauncherApp.jsx';

vi.mock('../hooks/useDocumentTitle.js', () => ({ default: () => {} }));
const info = vi.hoisted(() => vi.fn());
vi.mock('../lib/ui/createAppLogger.js', async original => {
  const actual = await original();
  return { ...actual, createAppLogger: app => ({ ...actual.createAppLogger(app), info }) };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('holds the app grid during a fresh session check and only announces empty after confirmation', () => {
  const view = auth => <MemoryRouter><MantineProvider>
    <PublicAuthContext.Provider value={{ featuresOff: [{ pages: [''] }], ...auth }}>
      <LauncherApp />
    </PublicAuthContext.Provider>
  </MantineProvider></MemoryRouter>;
  const { container, rerender } = render(view({ pending: true }));
  expect(screen.queryByText(/No apps/)).toBeNull();
  expect(container.querySelector('.ds-slot--loading .station-launch')).toBeTruthy();
  rerender(view({ data: { browserAccess: { signedIn: false } } }));
  expect(screen.getByText(/No apps/)).toBeVisible();
  expect(info).toHaveBeenCalledWith('ui.loading.complete', expect.objectContaining({
    componentId: 'Dashboard', regionId: 'links', outcome: 'empty', visibleMs: 0,
  }));
});

it('only holds previously confirmed addresses, and clears names for token rechecks', () => {
  const data = { householdName: 'Test home', browserAccess: { signedIn: true, apps: [] } };
  const view = props => <MemoryRouter><MantineProvider>
    <PublicAuthContext.Provider value={{ featuresOff: [], ...props }}>
      <LauncherApp />
    </PublicAuthContext.Provider>
  </MantineProvider></MemoryRouter>;
  const { container, rerender } = render(view({ pending: true, data }));
  expect(screen.queryByText('Test home')).toBeNull();
  rerender(view({ data }));
  const header = container.querySelector('h1');
  const name = screen.getByText('Test home');
  rerender(view({ pending: true, data }));
  expect(name.closest('[inert]')).toBeTruthy();
  expect(screen.getByText('Test home')).toBe(name);
  rerender(view({ pending: true }));
  expect(container.querySelector('h1')).toBe(header);
  expect(screen.queryByText('Test home')).toBeNull();
  expect(container.querySelector('.station-links.ds-slot--loading')).toBeTruthy();
});

it('keeps retry and public links on failure without declaring the app list empty', () => {
  const reload = vi.fn();
  render(<MemoryRouter><MantineProvider>
    <PublicAuthContext.Provider value={{ featuresOff: [], error: new Error('Offline'), reload }}>
      <LauncherApp />
    </PublicAuthContext.Provider>
  </MantineProvider></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'Study' })).toBeVisible();
  expect(screen.queryByText(/No apps/)).toBeNull();
  screen.getByRole('button', { name: 'Retry' }).click();
  expect(reload).toHaveBeenCalledTimes(1);
});
