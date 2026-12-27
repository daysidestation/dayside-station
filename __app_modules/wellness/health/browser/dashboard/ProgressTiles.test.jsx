import { useReducer, useState } from 'react';
import { expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { HealthSettings } from '../cleanup/HealthSettings.jsx';
import { HistoryPanel } from '../history/HistoryPanel.jsx';
import { historyReducer, initialHistory } from '../history/historyState.js';
import { useHistory } from '../history/useHistory.js';
import { BalanceDetail, GoalEditor, ProgressTile } from './ProgressTiles.jsx';

import { diaryNeeds } from './tileNeeds.js';

const api = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...args) => api(...args) }));
vi.mock('../cleanup/CleanupQuestions.jsx', () => ({ useCleanup: () => ({ loading: true, reload: vi.fn() }) }));
vi.mock('../auditor/useAuditorSpend.js', () => ({ useAuditorSpend: () => ({}) }));

const today = '2026-12-26';
beforeEach(() => {
  resetApiResourceCache();
  api.mockReset().mockImplementation(async path => {
    if (path.includes('budget/range')) return { days: [{ date: today, food: 1500, budget: 2000 }] };
    if (path.includes('goals')) return { goals: { targetWeightLbs: 155 } };
    return { [today]: { date: today, lbs: 170, measurement: 170, fat_percent_adjusted_average: 20 } };
  });
});

it('separates measurements and calories', async () => {
  function Inspector() {
    const [metric, inspect] = useState('weight');
    const [historyState, dispatchHistory] = useReducer(historyReducer, initialHistory);
    const history = useHistory({ active: metric === 'balance', expanded: true, archiveOnly: true, today, asOf: today });
    const session = { historyState, dispatchHistory, history, today, onOpenDay: vi.fn() };
    return <>
      <button onClick={() => inspect('balance')}>Inspect balance</button>
      <HistoryPanel weightOnly={metric === 'weight'} history={history} today={today}
        state={historyState} dispatch={dispatchHistory}>
        {args => <BalanceDetail {...args} session={session} />}
      </HistoryPanel>
    </>;
  }
  render(<MantineProvider><Inspector /></MantineProvider>);
  await screen.findByRole('heading', { name: /Weight history/ });
  expect(api.mock.calls.map(([path]) => path)).toEqual(['api/v1/health/weight?view=history&through=' + today]);
  expect(screen.queryByText('Daily breakdown')).toBeNull();
  fireEvent.click(screen.getByText('Inspect balance'));
  expect(await screen.findByText('Daily breakdown')).toBeVisible();
});

it('can edit goals when the dashboard omits goals', async () => {
  function Settings() {
    const [open, setOpen] = useState(false);
    return <MemoryRouter>
      <HealthSettings onSetupGoals={() => setOpen(true)} />
      <GoalEditor open={open} onClose={() => setOpen(false)} />
    </MemoryRouter>;
  }
  render(<MantineProvider><Settings /></MantineProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Edit goals' }));
  expect(await screen.findByLabelText('Target weight')).toHaveValue('155 lbs');
});

it('loads body composition for the selected date without opening the budget archive', async () => {
  function Composition() {
    const tile = { type: 'bodyComposition' };
    const needs = diaryNeeds({ tiles: { body: tile } }, ['body']);
    const history = useHistory({ active: true, today, asOf: today, week: today, needs });
    return <ProgressTile tile={tile} frame={{ visible: true }}
      session={{ date: today, today, active: true, history }} />;
  }
  render(<MantineProvider><Composition /></MantineProvider>);
  expect(await screen.findByText('Weight · as of ' + today)).toBeVisible();
  expect(screen.getByText('20')).toBeVisible();
  expect(api.mock.calls.map(([path]) => path).sort()).toEqual(['api/v1/health/goals', 'api/v1/health/weight']);
});

it('uses the panel headings once and groups goals and body figures into compact rows', async () => {
  const history = { weights: { data: { [today]: { measurement: 170, lbs: 170, fat_percent_adjusted_average: 20 } } } };
  const session = { date: today, active: true, history, onSetupGoals: vi.fn() };
  const { container } = render(<MantineProvider>
    {['goals', 'bodyComposition'].map(type => <ProgressTile key={type}
      tile={{ type, collapsible: true }} frame={{ visible: true }} session={session} />)}
  </MantineProvider>);
  expect(await screen.findByText('Weekly rate')).toBeVisible();
  expect(screen.getByText('Body fat')).toBeVisible();
  expect(container.querySelectorAll('.health-progress__stats')).toHaveLength(2);
  expect(screen.queryByRole('heading')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Edit goals' }));
  expect(session.onSetupGoals).toHaveBeenCalledOnce();
});
