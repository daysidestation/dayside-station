import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setColorSchemePreference } from '@/lib/theme/colorScheme.js';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate, useLocation } from 'react-router-dom';

import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { resetApiResourceCache } from '../../../../frontend/src/lib/hooks/useApiResource.js';
import { defaultLayout } from './dashboard/defaultLayout.js';

// Exercise shell-owned history, date, owner, focus, and navigation. The real
// diary, tile requests and cross-tab drafts are covered in DashboardHost.
vi.mock("./today/TodayView.jsx", () => ({ TodayView: ({ active, tab, detail, historyState, dispatchHistory, onOpenDay, onRecordingChange }) => (
  <div>
    {Object.values(tab?.tiles ?? {}).some(tile => tile.type === 'mealLog') &&
      <>
        <input aria-label="Today draft" disabled={!active} />
        <button onClick={() => onRecordingChange(true)}>Record</button>
        <button onClick={() => onRecordingChange(false)}>Stop recording</button>
      </>}
    {Object.values(tab?.tiles ?? {}).some(tile => tile.type === 'medicalReadings') && <section>Medical readings</section>}
    {(detail === 'balance' || Object.values(tab?.tiles ?? {}).some(tile => tile.type === 'balanceHistory')) &&
      <section>Daily calorie balance<button onClick={() => onOpenDay('2026-12-21')}>Open day</button>
      <button onClick={() => dispatchHistory({ type: 'compare', range: { from: '2025-12-01', to: '2025-12-31' } })}>Compare Decembers</button>
      <output aria-label="Comparison">{historyState?.compare?.from}</output></section>}
  </div>
) }));
vi.mock('./cleanup/CleanupQuestions.jsx', () => ({ useCleanup: () => ({ loading: true }) }));
vi.mock('./auditor/useAuditorSpend.js', () => ({ useAuditorSpend: () => ({}) }));
vi.mock("./auditor/AuditorPage.jsx", () => ({ AuditorPage: () => <div>AuditorStub</div> }));
vi.mock("../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: vi.fn() }));

import HealthApp from "./HealthApp.jsx";

let lastPath = null;
function LocationProbe() {
  lastPath = useLocation().pathname;
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Back</button>;
}

function renderApp(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/health" element={<><HealthApp /><LocationProbe /></>} />
        <Route path="/health/*" element={<><HealthApp /><LocationProbe /></>} />
      </Routes>
    </MemoryRouter>
  );
}

function custom(tabs, userId = 'alice') {
  return { userId, dashboard: { status: 'custom', revision: 'a'.repeat(64),
    layout: { version: 1, home: tabs[0].id, tabs } } };
}

const [today, medical] = defaultLayout.tabs;
const history = { id: 'stats', label: 'Progress', rows: [{ tiles: ['chart'] }], tiles: { chart: { type: 'balanceHistory' } } };
function addProgress() {
  DaysideAPI.mockResolvedValue(custom([today, medical, history]));
}

beforeEach(() => {
  resetApiResourceCache();
  lastPath = null;
  DaysideAPI.mockReset().mockResolvedValue({ userId: 'alice' });
});

describe('HealthApp routed tabs', () => {
  it('/health renders Today and highlights the Today tab', async () => {
    renderApp('/health');
    expect(await screen.findByLabelText('Today draft')).toBeTruthy();
    expect(document.querySelector('.ds-chrome__tab--active')?.textContent).toContain('Today');
  });

  it('/health/progress renders Progress directly (deep link)', async () => {
    renderApp('/health/progress');
    expect(await screen.findByText('Daily calorie balance')).toBeTruthy();
    expect(lastPath).toBe('/health');
  });

  it('/health/medical renders the Medical tab directly (deep link)', async () => {
    renderApp('/health/medical');
    expect(await screen.findByText('Medical readings')).toBeTruthy();
    expect(document.querySelector('.ds-chrome__tab--active')?.textContent).toContain('Medical');
  });

  it('/health/coach renders Coach directly (deep link)', async () => {
    renderApp('/health/coach');
    expect(await screen.findByRole('dialog', { name: 'Health Coach' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Send message' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(lastPath).toBe('/health');
    expect([...document.querySelectorAll('.ds-chrome__tab')].map(tab => tab.textContent)).toEqual(['Today', 'Medical']);
  });

  it('/health/auditor renders the auditor page (deep link)', async () => {
    renderApp('/health/auditor');
    expect(await screen.findByText('AuditorStub')).toBeTruthy();
    expect(lastPath).toBe('/health/auditor');
    expect(document.querySelector('.ds-chrome__tab--active')).toBeNull();
  });

  it('an unknown /health subpath renders Today rather than a blank/404 tab', async () => {
    renderApp('/health/bogus-subpath');
    expect(await screen.findByLabelText('Today draft')).toBeTruthy();
  });

  it('keeps the date and scroll position through Progress', async () => {
    addProgress();
    renderApp('/health?date=2026-12-21&week=2026-12-27&unit=lb');
    await screen.findByRole('textbox', { name: 'Today draft' });
    const main = screen.getByRole('main');
    main.scrollTop = 180;
    fireEvent.scroll(main);
    fireEvent.click(screen.getByRole('link', { name: 'Progress' }));
    await screen.findByText('Daily calorie balance');
    expect(screen.queryByLabelText('Today draft')).toBeNull();
    const back = screen.getByRole('link', { name: 'Today' });
    expect(back.getAttribute('href')).toContain('date=2026-12-21&week=2026-12-27&unit=lb');
    fireEvent.click(back);
    expect(await screen.findByRole('textbox', { name: 'Today draft' })).toBeEnabled();
    expect(main.scrollTop).toBe(180);
    expect(screen.getByRole('heading', { name: 'Dayside Health' })).toBeTruthy();
    expect(document.querySelector('.ds-chrome__context')).toBeNull();
  });

  it('opens a different log at the top and restores Progress on Back', async () => {
    addProgress();
    renderApp('/health?date=2026-12-01');
    const main = await screen.findByRole('main');
    main.scrollTop = 500;
    fireEvent.scroll(main);
    fireEvent.click(screen.getByRole('link', { name: 'Progress' }));
    const select = await screen.findByRole('button', { name: 'Open day' });
    main.scrollTop = 120;
    fireEvent.scroll(main);
    fireEvent.click(select);
    expect(main.scrollTop).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await screen.findByText('Daily calorie balance');
    expect(main.scrollTop).toBe(120);
  });

  it('tapping the Progress tab navigates by ID', async () => {
    addProgress();
    renderApp('/health');
    await screen.findByLabelText('Today draft');
    fireEvent.click(screen.getByRole('link', { name: 'Progress' }));
    expect(await screen.findByText('Daily calorie balance')).toBeTruthy();
    expect(lastPath).toBe('/health/t/stats');
  });

  it('tapping the Today tab from a deep link returns to /health', async () => {
    renderApp('/health/progress');
    await screen.findByText('Daily calorie balance');
    fireEvent.click(screen.getByRole('link', { name: 'Today' }));
    expect(await screen.findByLabelText('Today draft')).toBeTruthy();
    expect(lastPath).toBe('/health');
  });
});

it('keeps prior Health snapshots hidden while confirming a new browser account', async () => {
  const first = renderApp('/health');
  await screen.findByLabelText('Today draft');
  first.unmount();
  let confirm;
  const pending = new Promise(resolve => { confirm = resolve; });
  DaysideAPI.mockReturnValueOnce(pending);
  renderApp('/health');
  const stale = screen.queryByLabelText('Today draft');
  DaysideAPI.mockResolvedValue({ userId: 'bob' });
  confirm({ userId: 'bob' });
  await screen.findByLabelText('Today draft');
  expect(stale).toBeNull();
});

it('pushes the selected log and its week while preserving other parameters and Back', async () => {
  addProgress();
  renderApp('/health/progress?date=2026-12-01&week=2026-12-06&unit=lb');
  fireEvent.click(await screen.findByRole('button', { name: 'Open day' }));
  await screen.findByLabelText('Today draft');
  expect(lastPath).toBe('/health');
  expect(screen.getByRole('link', { name: 'Today' })).toHaveAttribute('href', '/health?date=2026-12-21&week=2026-12-27&unit=lb');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  await screen.findByText('Daily calorie balance');
  expect(lastPath).toBe('/health/t/stats');
});

it('keeps the comparison when opening a log and returning via Progress', async () => {
  addProgress();
  renderApp('/health?unit=lb');
  await screen.findByLabelText('Today draft');
  fireEvent.click(screen.getByRole('link', { name: 'Progress' }));
  fireEvent.click(await screen.findByText('Compare Decembers'));
  fireEvent.click(screen.getByText('Open day'));
  expect(screen.getByLabelText('Today draft')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Progress' }).getAttribute('href')).toContain('date=2026-12-21');
  fireEvent.click(screen.getByRole('link', { name: 'Progress' }));
  expect(await screen.findByLabelText('Comparison')).toHaveTextContent('2025-12-01');
});

it('offers all shared appearance preferences without unloading the diary', async ({ onTestFinished }) => {
  onTestFinished(() => act(() => setColorSchemePreference('dark')));
  renderApp('/health');
  const draft = await screen.findByLabelText('Today draft');
  fireEvent.click(screen.getByRole('button', { name: 'Appearance' }));
  const light = await screen.findByRole('menuitem', { name: 'Light' });
  expect(screen.getByRole('menuitem', { name: 'Dark' })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: 'Match this device' })).toBeTruthy();
  fireEvent.click(light);
  expect(document.documentElement.dataset.mantineColorScheme).toBe('light');
  expect(screen.getByLabelText('Today draft')).toBe(draft);
});

it('discards a delayed identity result after another account mounts', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  DaysideAPI.mockReturnValueOnce(pending).mockResolvedValue(custom([{ ...medical, label: 'Bob lab' }], 'bob'));
  const first = renderApp('/health');
  first.unmount();
  renderApp('/health');
  expect(await screen.findByRole('link', { name: 'Bob lab' })).toBeVisible();
  await act(async () => finish(custom([{ ...today, label: 'Alice private tab' }])));
  expect(screen.queryByText('Alice private tab')).toBeNull();
  expect(screen.getByRole('link', { name: 'Bob lab' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Coach/ }));
  expect(screen.getAllByRole('button', { name: 'Send message' })).toHaveLength(1);
});

it('keeps a selected overflow tab in More and settings outside the list', async () => {
  DaysideAPI.mockResolvedValue(custom(Array.from({ length: 12 }, (_, i) =>
    ({ ...medical, id: 'lab' + i, label: 'Readings from laboratory ' + i }))));
  renderApp('/health/t/lab11?unit=lb');
  expect(await screen.findByRole('button', { name: 'Health settings' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /More/ }));
  const selected = screen.getByRole('link', { name: 'Readings from laboratory 11' });
  expect(selected).toHaveAttribute('aria-current', 'page');
  expect(selected).toHaveAttribute('href', '/health/t/lab11?unit=lb');
});

it('opens a diary outside navigation when Open day has no log and returns to the origin', async () => {
  DaysideAPI.mockResolvedValue(custom([medical, history]));
  renderApp('/health/t/stats?unit=kg');
  fireEvent.click(await screen.findByText('Open day'));
  expect(await screen.findByLabelText('Today draft')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Return/ }));
  expect(lastPath).toBe('/health/t/stats');
});

it('waits for an autosaving rename on Back without asking to discard it', async () => {
  let complete;
  const owner = custom([today, medical]);
  DaysideAPI.mockImplementation(async (_, body, method) => {
    if (method !== 'PUT') return { ...owner };
    return new Promise(resolve => {
      complete = () => {
        owner.dashboard = { revision: 'b'.repeat(64), status: 'custom', layout: body.layout };
        resolve(owner.dashboard);
      };
    });
  });
  renderApp('/health');
  fireEvent.click(await screen.findByRole('button', { name: 'Health settings' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit dashboard' }));
  fireEvent.click(screen.getByRole('button', { name: 'Rename tab' }));
  fireEvent.change(screen.getByLabelText('Tab name'), { target: { value: 'Nutrition' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply name' }));
  await screen.findByText('Saving…');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  expect(screen.getByText('Saving…')).toBeVisible();
  await act(async () => complete());
  expect(await screen.findByRole('link', { name: 'Nutrition' })).toHaveAttribute('aria-current', 'page');
  expect(lastPath).toBe('/health');
});

it('preserves a failed Settings change through Back and Stay, then discards on request', async () => {
  DaysideAPI.mockImplementation(async (_, __, method) => {
    if (method === 'PUT') throw Object.assign(new Error(), { status: 503 });
    return custom([today, medical]);
  });
  renderApp('/health?unit=lb');
  fireEvent.click(await screen.findByRole('button', { name: 'Health settings' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit dashboard' }));
  expect(screen.queryByRole('button', { name: /Coach/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Rename tab' }));
  fireEvent.change(screen.getByLabelText('Tab name'), { target: { value: 'Personal' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply name' }));
  const field = await screen.findByRole('button', { name: 'Personal · Home' });
  await screen.findByRole('button', { name: 'Retry' });
  field.focus();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Stay' }));
  expect(lastPath).toBe('/health/settings');
  expect(screen.getByRole('button', { name: 'Personal · Home' })).toBe(field);
  await waitFor(() => expect(field).toHaveFocus());
  fireEvent.click(screen.getByRole('link', { name: 'Medical' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Stay' }));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
  expect(lastPath).toBe('/health');
  expect(screen.queryByRole('button', { name: 'Personal · Home' })).toBeNull();
});

it('falls back before rendering a malformed custom dashboard', async () => {
  DaysideAPI.mockResolvedValue(custom([{ ...today, label: 'Invalid private title', rows: [] }]));
  renderApp('/health');
  expect(await screen.findByRole('link', { name: 'Today' })).toBeVisible();
  expect(screen.queryByText('Invalid private title')).toBeNull();
});

it('keeps a removed medical destination reachable without adding it to navigation', async () => {
  DaysideAPI.mockResolvedValue(custom([{ ...today, label: 'My log' }]));
  renderApp('/health/medical?date=2026-12-09');
  expect(await screen.findByText('Medical readings')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Medical' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Return/ }));
  expect(screen.getByRole('link', { name: 'My log' })).toHaveAttribute('href', '/health?date=2026-12-09');
  expect(lastPath).toBe('/health');
});

it('returns to the same Coach draft on a different tab after Escape', async () => {
  renderApp('/health/coach');
  const input = await screen.findByPlaceholderText(/Ask…/);
  fireEvent.change(input, { target: { value: 'My question' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByRole('link', { name: 'Medical' }));
  fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
  expect(await screen.findByPlaceholderText(/Ask…/)).toHaveValue('My question');
});

it('retains the previous tab by ID on Back after Settings changes Home', async () => {
  const owner = custom([today, medical]);
  DaysideAPI.mockImplementation(async (path, body, method) => {
    if (path === 'api/v1/health/dashboard-layout' && method === 'PUT') {
      owner.dashboard = { revision: 'b'.repeat(64), status: 'custom', layout: body.layout };
      return owner.dashboard;
    }
    // Acknowledged layout must apply even while the confirmation GET is in flight.
    if (owner.dashboard.revision.startsWith('b')) return new Promise(() => {});
    return { ...owner };
  });
  renderApp('/health?unit=kg');
  fireEvent.click(await screen.findByRole('button', { name: 'Health settings' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit dashboard' }));
  fireEvent.click(screen.getByRole('button', { name: 'Medical' }));
  fireEvent.click(screen.getByRole('button', { name: 'Make Home' }));
  await screen.findByText('Saved');
  expect(lastPath).toBe('/health/settings');
  expect(screen.getByRole('link', { name: 'Today' })).toHaveAttribute('href', '/health/t/today?unit=kg');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(lastPath).toBe('/health/t/today');
  expect(screen.getByRole('link', { name: 'Today' })).toHaveAttribute('aria-current', 'page');
});

it('keeps the current diary visible and Coach closed until a recording is released', async () => {
  renderApp('/health?date=2026-12-09');
  fireEvent.click(await screen.findByRole('button', { name: 'Record' }));
  fireEvent.click(screen.getByRole('link', { name: 'Medical' }));
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
  expect(lastPath).toBe('/health');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('button', { name: /Coach/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
  fireEvent.click(screen.getByRole('link', { name: 'Medical' }));
  expect(lastPath).toBe('/health/t/medical');
});

it('opens the built-in diary for a capture link when the layout omits all logging tools', async () => {
  DaysideAPI.mockResolvedValue(custom([medical]));
  renderApp('/health?date=2026-12-09&capture=status');
  expect(await screen.findByLabelText('Today draft')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Return/ }));
  expect(screen.getByRole('link', { name: 'Medical' })).toHaveAttribute('href', '/health?date=2026-12-09');
  expect(screen.getByText('Medical readings')).toBeVisible();
});
