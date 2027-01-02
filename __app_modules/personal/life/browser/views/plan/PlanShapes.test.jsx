import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { DaysideAPI } from '@/lib/api.mjs';
import { invalidateApiResources, resetApiResourceCache } from '@/lib/hooks/useApiResource.js';
import { LifePlanSubmissionProvider } from '../../hooks/LifePlanSubmissionContext.jsx';
import { BeliefsView } from './BeliefsView.jsx';
import { ValuesView } from './ValuesView.jsx';
import { GoalsView } from './GoalsView.jsx';
import { GoalDetail } from './GoalDetail.jsx';
import { ReadingSlot } from './GoalTracking.jsx';
import { QualitiesView } from './QualitiesView.jsx';
import { PurposeView } from './PurposeView.jsx';
import { CeremonyConfig } from './CeremonyConfig.jsx';
import { CeremonyFlowShape } from '../ceremony/CeremonyFlowShape.jsx';
import { CeremonyFlow } from '../ceremony/CeremonyFlow.jsx';

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));

beforeEach(() => {
  DaysideAPI.mockReset();
  resetApiResourceCache();
});

function page(view) {
  return <MantineProvider><MemoryRouter>
    <LifePlanSubmissionProvider>{view}</LifePlanSubmissionProvider>
  </MemoryRouter></MantineProvider>;
}

it.each([
  ['Purpose', <PurposeView />, '.life-plan__statement'],
  ['Values', <ValuesView />, '.life-plan__rank'],
  ['Beliefs', <BeliefsView />, 'article .life-plan__measure'],
  ['Qualities', <QualitiesView />, '.life-plan__summary'],
  ['Goals', <GoalsView />, '.life-goal-item'],
  ['Goal', <GoalDetail goalId="walk" />, '.life-plan__log'],
  ['Check-ins', <CeremonyConfig />, '.life-plan__tools'],
  ['Unit Intention', <CeremonyFlow type="unit_intention" />, '.life-ceremony__controls'],
])('reserves an inert %s body below its heading', (title, view, selector) => {
  DaysideAPI.mockImplementation(() => new Promise(() => {}));
  const { container } = render(page(view));
  expect(screen.getByRole('heading', { name: title })).toBeVisible();
  const shape = container.querySelector('.ds-slot--loading .ds-slot__body');
  expect(shape).toHaveAttribute('aria-hidden', 'true');
  expect(shape.querySelector(selector + ' .ds-skeleton')).toBeInTheDocument();
  expect(shape.querySelector('button, a, input, select, textarea, [tabindex], summary')).toBeNull();
  expect(container.querySelector('.ds-slot__fallback')).toBeNull();
});

it('keeps the goal read focus destination through retry, then clears the prior member immediately', async () => {
  const pending = Promise.withResolvers();
  DaysideAPI.mockRejectedValueOnce(new Error('Offline'))
    .mockReturnValueOnce(pending.promise)
    .mockImplementation(() => new Promise(() => {}));
  const { rerender } = render(page(<GoalsView username="amy" />));
  const region = screen.getByRole('region', { name: 'Goals results' });
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  expect(region).toHaveFocus();
  await waitFor(() => expect(region).toHaveAttribute('aria-busy', 'true'));
  await act(async () => pending.resolve({ goals: [{ id: 'walk', name: 'Walk every morning', state: 'ready' }] }));
  expect(await screen.findByText('Walk every morning')).toBeVisible();
  expect(region).toHaveFocus();
  rerender(page(<GoalsView username="bob" />));
  expect(screen.queryByText('Walk every morning')).toBeNull();
  expect(region.querySelector('.ds-slot--loading .life-goal-item')).toBeInTheDocument();
});

it('waits for a secondary goal reading and keeps the prior measurement through a failed refresh', () => {
  const retry = vi.fn();
  const view = feed => <ReadingSlot feed={feed}><span>12 minutes</span></ReadingSlot>;
  const { rerender, container } = render(view({ loading: true }));
  expect(container.querySelector('.ds-skeleton')).toBeInTheDocument();
  expect(screen.queryByText('12 minutes')).toBeNull();
  rerender(view({ loading: false }));
  const reading = screen.getByText('12 minutes');
  rerender(view({ loading: false, refreshFailed: true, retry }));
  expect(reading).toBeVisible();
  expect(container.querySelector('.ds-skeleton')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(retry).toHaveBeenCalledOnce();
});

it.each(['unit_intention', 'unit_capture', 'cycle_retro', 'phase_review', 'season_alignment', 'era_vision'])(
  'holds the steps for %s during the route and content waits', type => {
    const { container, rerender } = render(<CeremonyFlowShape type={type} />);
    const title = container.querySelector('h2').textContent;
    const steps = container.querySelector('ol').textContent;
    expect(container.querySelector('.life-ceremony')).toHaveAttribute('aria-hidden', 'true');
    DaysideAPI.mockImplementation(() => new Promise(() => {}));
    rerender(page(<CeremonyFlow type={type} />));
    expect(screen.getByRole('heading', { name: title })).toBeVisible();
    expect(screen.getByRole('list', { name: 'Check-in steps' })).toHaveTextContent(steps);
    expect(container.querySelector('.ds-slot--loading .life-ceremony__controls')).toBeInTheDocument();
  },
);

it('keeps authorized goals until refusal and never restores them while retrying', async () => {
  const reads = Array.from({ length: 4 }, () => Promise.withResolvers());
  for (const read of reads) DaysideAPI.mockReturnValueOnce(read.promise);
  const goals = name => ({ goals: [{ name, id: 'walk', state: 'ready' }] });
  render(page(<GoalsView username="amy" />));
  const region = screen.getByRole('region', { name: 'Goals results' });
  await act(async () => reads[0].resolve(goals('Known goal')));
  act(() => invalidateApiResources(path => path.includes('/goals')));
  expect(screen.getByText('Known goal')).toBeVisible();
  const denied = Object.assign(new Error('Denied'), { status: 401 });
  await act(async () => reads[1].reject(denied));
  for (const read of reads.slice(2)) {
    expect(screen.queryByText('Known goal')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('Goals failed to load');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.queryByText('Known goal')).toBeNull();
    expect(region.querySelector('.ds-slot--loading')).toBeInTheDocument();
    await act(async () => read === reads[2] ? read.reject(denied) : read.resolve(goals('New goal')));
  }
  expect(screen.getByText('New goal')).toBeVisible();
});

it('closes a tracking sheet containing a revoked goal', async () => {
  DaysideAPI.mockResolvedValueOnce({ goals: [{ name: 'Private goal', id: 'walk', state: 'ready' }] })
    .mockRejectedValueOnce(Object.assign(new Error('Denied'), { status: 403 }));
  render(page(<GoalsView username="amy" />));
  fireEvent.click(await screen.findByRole('button', { name: 'Tracking for Private goal' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Private goal');
  await act(async () => invalidateApiResources(path => path.includes('/goals')));
  expect(screen.queryByText('Private goal')).toBeNull();
});

it('does not restore a revoked purpose from an open editor after recovery', async () => {
  DaysideAPI.mockResolvedValueOnce({ purpose: { statement: 'Old statement' } })
    .mockRejectedValueOnce(Object.assign(new Error('Denied'), { status: 403 }))
    .mockResolvedValueOnce({ purpose: { statement: 'New statement' } });
  render(page(<PurposeView username="amy" />));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit purpose' }));
  expect(screen.getByRole('textbox')).toHaveValue('Old statement');
  await act(async () => invalidateApiResources(path => path.includes('/plan/')));
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledTimes(3));
  expect(screen.queryByDisplayValue('Old statement')).toBeNull();
  expect(await screen.findByText('New statement')).toBeVisible();
});
