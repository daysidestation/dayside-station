import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setColorSchemePreference } from '@/lib/theme/colorScheme.js';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate, useLocation } from 'react-router-dom';

// Route-level test only — each tab's own module (TodayView, ProgressView,
// MedicalView, CoachChat) has its own test suite already. Stubbing them here
// keeps this suite focused on HealthApp's own job: mapping /health/* paths
// to tabs and back, per the LifeApp `/life/*` precedent.
vi.mock("./today/TodayView.jsx", () => ({ TodayView: ({ active }) => <div>TodayStub<input aria-label="Today draft" disabled={!active} /></div> }));
vi.mock("./progress/ProgressView.jsx", () => ({ ProgressView: ({ onSelectDay, historyState, dispatchHistory }) => (
  <div>ProgressStub<button onClick={() => onSelectDay('2026-12-21')}>Open day</button>
    <button onClick={() => dispatchHistory({ type: 'compare', range: { from: '2025-12-01', to: '2025-12-31' } })}>Compare Decembers</button>
    <output aria-label="Comparison">{historyState?.compare?.from}</output></div>
) }));
vi.mock("./medical/MedicalView.jsx", () => ({ MedicalView: () => <div>MedicalStub</div> }));
vi.mock("./auditor/AuditorPage.jsx", () => ({ AuditorPage: () => <div>AuditorStub</div> }));
vi.mock("./CoachChat/index.jsx", () => ({ default: () => <div>CoachStub</div> }));
vi.mock("./ChatOverlay/index.jsx", () => ({ ChatOverlay: () => null }));
vi.mock("../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: vi.fn(async () => ({ userId: 'health-fixture' })) }));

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

beforeEach(() => { lastPath = null; });

describe('HealthApp routed tabs', () => {
  it('/health renders Today and highlights the Today tab', async () => {
    renderApp('/health');
    expect(await screen.findByText('TodayStub')).toBeTruthy();
    expect(document.querySelector('.ds-chrome__tab--active')?.textContent).toContain('Today');
  });

  it('/health/progress renders Progress directly (deep link)', async () => {
    renderApp('/health/progress');
    expect(await screen.findByText('ProgressStub')).toBeTruthy();
    expect(document.querySelector('.ds-chrome__tab--active')?.textContent).toContain('Progress');
  });

  it('/health/medical renders the Medical tab directly (deep link)', async () => {
    renderApp('/health/medical');
    expect(await screen.findByText('MedicalStub')).toBeTruthy();
    expect(document.querySelector('.ds-chrome__tab--active')?.textContent).toContain('Medical');
  });

  it('/health/coach renders Coach directly (deep link)', async () => {
    renderApp('/health/coach');
    expect((await screen.findByText('CoachStub')).closest('.health-coach')).toBeTruthy();
    expect(document.querySelector('.ds-chrome__tab--active')?.textContent).toContain('Coach');
  });

  it('/health/auditor renders the auditor page (deep link)', async () => {
    renderApp('/health/auditor');
    expect(await screen.findByText('AuditorStub')).toBeTruthy();
    expect(lastPath).toBe('/health/auditor');
    expect(document.querySelector('.ds-chrome__tab--active')).toBeNull();
  });

  it('an unknown /health subpath renders Today rather than a blank/404 tab', async () => {
    renderApp('/health/bogus-subpath');
    expect(await screen.findByText('TodayStub')).toBeTruthy();
  });

  it('keeps a single draft, date and scroll position through Progress', async () => {
    renderApp('/health?date=2026-12-21&week=2026-12-27&unit=lb');
    const draft = await screen.findByRole('textbox', { name: 'Today draft' });
    fireEvent.change(draft, { target: { value: 'Lunch note' } });
    const main = screen.getByRole('main');
    main.scrollTop = 180;
    fireEvent.scroll(main);
    fireEvent.click(screen.getByRole('link', { name: 'Progress' }));
    await screen.findByText('ProgressStub');
    expect(draft.disabled).toBe(true);
    const back = screen.getByRole('link', { name: 'Today' });
    expect(back.getAttribute('href')).toContain('date=2026-12-21&week=2026-12-27&unit=lb');
    fireEvent.click(back);
    expect(await screen.findByRole('textbox', { name: 'Today draft' })).toBe(draft);
    expect(draft.value).toBe('Lunch note');
    expect(main.scrollTop).toBe(180);
    expect(screen.getByRole('heading', { name: 'Dayside Health' })).toBeTruthy();
    expect(document.querySelector('.ds-chrome__context')).toBeNull();
  });

  it('opens a different log at the top and restores Progress on Back', async () => {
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
    await screen.findByText('ProgressStub');
    expect(main.scrollTop).toBe(120);
  });

  it('tapping the Progress tab navigates to /health/progress', async () => {
    renderApp('/health');
    await screen.findByText('TodayStub');
    fireEvent.click(screen.getByRole('link', { name: 'Progress' }));
    expect(await screen.findByText('ProgressStub')).toBeTruthy();
    expect(lastPath).toBe('/health/progress');
  });

  it('tapping the Today tab from a deep link returns to /health', async () => {
    renderApp('/health/progress');
    await screen.findByText('ProgressStub');
    fireEvent.click(screen.getByRole('link', { name: 'Today' }));
    expect(await screen.findByText('TodayStub')).toBeTruthy();
    expect(lastPath).toBe('/health');
  });
});

it('keeps prior Health snapshots hidden while confirming a new browser account', async () => {
  const { DaysideAPI } = await import('../../../../frontend/src/lib/api.mjs');
  const first = renderApp('/health');
  await screen.findByText('TodayStub');
  first.unmount();
  let confirm;
  const pending = new Promise(resolve => { confirm = resolve; });
  DaysideAPI.mockReturnValueOnce(pending);
  renderApp('/health');
  const stale = screen.queryByText('TodayStub');
  confirm({ userId: 'another-fixture' });
  await screen.findByText('TodayStub');
  expect(stale).toBeNull();
});

it('pushes the selected log and its week while preserving other parameters and Back', async () => {
  renderApp('/health/progress?date=2026-12-01&week=2026-12-06&unit=lb');
  fireEvent.click(await screen.findByRole('button', { name: 'Open day' }));
  await screen.findByText('TodayStub');
  expect(lastPath).toBe('/health');
  expect(screen.getByRole('link', { name: 'Today' })).toHaveAttribute('href', '/health?date=2026-12-21&week=2026-12-27&unit=lb');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  await screen.findByText('ProgressStub');
  expect(lastPath).toBe('/health/progress');
});

it('keeps the comparison when opening a log and returning via Progress', async () => {
  renderApp('/health?unit=lb');
  const draft = await screen.findByLabelText('Today draft');
  fireEvent.change(draft, { target: { value: 'apple' } });
  fireEvent.click(screen.getByRole('link', { name: 'Progress' }));
  fireEvent.click(await screen.findByText('Compare Decembers'));
  fireEvent.click(screen.getByText('Open day'));
  expect(draft).toHaveValue('apple');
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
