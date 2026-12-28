import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { DashboardHost } from './DashboardHost.jsx';
import { defaultLayout } from './defaultLayout.js';
import { resolveDestination } from './dashboardRoutes.js';

const api = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...args) => api(...args) }));
beforeEach(() => {
  resetApiResourceCache();
  sessionStorage.clear();
  api.mockReset().mockImplementation(async path => {
    if (path.endsWith('/medical')) return { metrics: [] };
    if (path.includes('/day?')) return { items: [], budget: { sessions: [], food: 0, budget: 2000 } };
    return {};
  });
});

const [today, medical] = defaultLayout.tabs;
const layout = { version: 1, home: 'log', tabs: [
  { ...today, id: 'log', label: 'Foods' },
  { ...medical, id: 'diabetes', label: 'Readings' },
] };
it.each([
  ['/health/t/diabetes', '/health/t/diabetes', null],
  ['/health/t/log', '/health', null],
  ['/health/t/deleted', '/health', null],
  ['/health/medical', '/health/t/diabetes', null],
  ['/health/progress', '/health', 'balance'],
  ['/health/settings', '/health/settings', 'settings'],
  ['/health/auditor', '/health/auditor', 'auditor'],
])('resolves %s by stable ID with the original search', (pathname, path, detail) => {
  const search = '?date=2026-12-09&week=2026-12-13&unit=kg';
  expect(resolveDestination(layout, pathname, search)).toMatchObject({ path: path + search, detail });
});
it('routes explicit capture to a moved log and uses a built-in diary when removed', () => {
  const moved = { ...layout, home: 'diabetes' };
  expect(resolveDestination(moved, '/health', '?capture=barcode').path).toBe('/health/t/log?capture=barcode');
  const removed = { ...moved, tabs: [moved.tabs[1]] };
  expect(resolveDestination(removed, '/health', '?mealLog=abc').detail).toBe('diary');
  expect(resolveDestination(removed, '/health/progress', '').detail).toBe('progress');
  expect(resolveDestination({ ...layout, tabs: [layout.tabs[0]] }, '/health/medical', '').detail).toBe('medical');
});
it('uses the first balance explorer for Progress even when the home tab has Deficit', () => {
  const history = { id: 'history', label: 'Stats', rows: [{ tiles: ['chart'] }], tiles: { chart: { type: 'balanceHistory' } } };
  expect(resolveDestination({ ...layout, tabs: [...layout.tabs, history] }, '/health/progress', ''))
    .toMatchObject({ tabId: 'history', path: '/health/t/history', detail: null });
});

function mount(layout, tabId) {
  const view = id => <MemoryRouter initialEntries={['/health?date=2026-12-09']}>
    <MantineProvider><DashboardHost owner="alice" layout={layout} tabId={id} /></MantineProvider>
  </MemoryRouter>;
  const { rerender } = render(view(tabId));
  return id => rerender(view(id));
}
it('issues only a medical read for the default Medical tab', async () => {
  mount(defaultLayout, 'medical');
  expect(await screen.findByText('No medical readings yet')).toBeVisible();
  expect(api.mock.calls.map(([path]) => path)).toEqual(['api/v1/health/medical']);
});
it('waits for a collapsed medical tile to expand and restores an input draft from another tab', async () => {
  const notes = { id: 'notes', label: 'Notes', rows: [{ tiles: ['entry'] }], tiles: { entry: { type: 'dayInput' } } };
  const collapsed = { ...medical, tiles: { readings: { type: 'medicalReadings', collapsible: true, collapsed: true } } };
  const visit = mount({ version: 1, home: 'notes', tabs: [notes, collapsed] }, 'notes');
  const field = { name: 'Log food or change this day' };
  fireEvent.change(await screen.findByRole('textbox', field), { target: { value: 'Rice' } });
  visit('medical');
  expect(screen.queryByRole('textbox', field)).toBeNull();
  expect(api.mock.calls.some(([path]) => path.endsWith('/medical'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /Expand medical/i }));
  expect(await screen.findByText('No medical readings yet')).toBeVisible();
  visit('notes');
  expect(await screen.findByRole('textbox', field)).toHaveValue('Rice');
});

it('keeps the accepted diary date while recording blocks a URL change', async () => {
  render(<MemoryRouter initialEntries={['/health?date=2026-12-08']}>
    <MantineProvider><DashboardHost owner="alice" layout={layout} tabId="log"
      guardedLocation={{ search: '?date=2026-12-09', key: 'recording' }} /></MantineProvider>
  </MemoryRouter>);
  await screen.findByLabelText('Jump to date');
  const days = api.mock.calls.map(([path]) => path).filter(path => path.includes('/day?'));
  expect(days).toHaveLength(1);
  expect(days[0]).toContain('2026-12-09');
});

it('renders the coach launcher without an empty contextual toolbar', async () => {
  const { CoachLauncher } = await import('./CoachLauncher.jsx');
  render(<MantineProvider><CoachLauncher open={false} onOpen={vi.fn()} onClose={vi.fn()} /></MantineProvider>);
  expect(screen.getByRole('button', { name: 'Open Health Coach' })).toBeVisible();
  expect(screen.queryByRole('toolbar')).toBeNull();
});
