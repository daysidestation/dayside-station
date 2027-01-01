import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { DaysideAPI, daysideApiResponse } from '@/lib/api.mjs';
import { invalidateApiResources, resetApiResourceCache } from '@/lib/hooks/useApiResource.js';
import { JournalDraftProvider } from '../../hooks/useJournalDraft.jsx';
import { LifeUserContext } from '../../hooks/useLifeUser.js';
import { LogBrowser } from './LogBrowser.jsx';
import { LogCategoryView } from './LogCategoryView.jsx';
import { LogDayDetail } from './LogDayDetail.jsx';
import { LogPeriodView } from './LogPeriodView.jsx';
import { LogShape } from './LogShapes.jsx';
import { Journal, LogActivity, LogArchive, LogMap, LogTrends, PhotoLibrary } from './logModules.js';

vi.mock('@/lib/api.mjs', async get => ({ ...await get(), DaysideAPI: vi.fn(), daysideApiResponse: vi.fn() }));

const frame = (view, username = 'one') => (
  <MantineProvider>
    <MemoryRouter>
      <LifeUserContext.Provider value={{ username }}>{view}</LifeUserContext.Provider>
    </MemoryRouter>
  </MantineProvider>
);
const wait = () => new Promise(() => {});
beforeEach(() => {
  resetApiResourceCache();
  DaysideAPI.mockReset().mockImplementation(wait);
  daysideApiResponse.mockReset().mockImplementation(wait);
});

it.each([
  ['timeline', <LogBrowser />, '.life-day-link', 7, 'Ending'],
  ['journal', <JournalDraftProvider><Journal /></JournalDraftProvider>, '.life-journal-day', 10, 'Search journal'],
  ['photos', <PhotoLibrary />, '.life-photo-item', 48, 'Photo collection'],
  ['map', <LogMap />, '.life-day-map', 1, 'Map date'],
  ['activity', <LogActivity />, '.life-log-records', 1, 'Period'],
  ['archive', <LogArchive />, '.life-log-records', 1, 'Period'],
  ['trends', <LogTrends />, '.life-trend', 1, 'Period'],
])('holds the %s layout during both code and data waits, keeping live controls outside the shape', (page, view, selector, count, label) => {
  const { container, rerender } = render(<LogShape page={page} />);
  expect(container.querySelectorAll(selector)).toHaveLength(count);
  expect(container.firstChild).toHaveAttribute('aria-hidden', 'true');
  expect(container.querySelector('a, input, button, select, textarea, [tabindex]')).toBeNull();
  rerender(frame(view));
  expect(screen.getByLabelText(label)).toBeEnabled();
  const shape = container.querySelector('.ds-slot--loading > .ds-slot__body');
  expect(shape).toHaveAttribute('aria-hidden', 'true');
  expect(shape.querySelectorAll(selector)).toHaveLength(count);
  expect(shape.querySelector('a, input, button, select, textarea, [tabindex], .ds-slot__fallback')).toBeNull();
});

it.each([['month', 5], ['season', 4], ['year', 5], ['decade', 11]])('holds %s groups below the heatmap', (scope, count) => {
  render(frame(<LogPeriodView scope={scope} />));
  const region = screen.getByRole('region', { name: 'Log results' });
  expect(region).toHaveAttribute('aria-busy', 'true');
  expect(region.querySelectorAll('.life-log-range')).toHaveLength(count);
  expect(region.querySelector('summary')).toBeNull();
});

it('leaves absent controls and disabled movement out of the direct day shape', () => {
  const { container } = render(<LogShape page="timeline" scope="day" standalone map={false} />);
  expect(container.querySelector('.life-day-map, .life-log-period')).toBeNull();
  expect(container.querySelector('.life-record')).toBeInTheDocument();
});

it('retains photos on transient errors but clears the grid if access is revoked', async () => {
  DaysideAPI.mockResolvedValueOnce({ items: [{ id: 'immich:abc', title: 'Vacation' }] })
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce(Object.assign(new Error('forbidden'), { status: 403 }));
  render(frame(<PhotoLibrary />));
  const photo = await screen.findByRole('button', { name: 'Open Vacation' });
  act(() => invalidateApiResources());
  expect(await screen.findByText(/Couldn’t refresh/)).toBeVisible();
  expect(photo).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(photo).not.toBeInTheDocument();
  expect(screen.getByLabelText('Photo collection')).toBeEnabled();
});

it('keeps the heading and focus destination in place through a failed category read and retry', async () => {
  const next = Promise.withResolvers();
  DaysideAPI.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(next.promise);
  render(frame(<LogCategoryView category="fitness" />));
  const region = screen.getByRole('region', { name: 'Log results' });
  const heading = screen.getByRole('heading', { name: /Fitness/ });
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  expect(region).toHaveFocus();
  expect(region).toHaveAttribute('aria-busy', 'true');
  expect(region.querySelector('.life-category-summary')).toBeInTheDocument();
  await act(async () => next.resolve({ days: {} }));
  expect(region).toHaveFocus();
  expect(screen.getByRole('heading', { name: 'Fitness' })).toBe(heading);
  expect(screen.getByText(/No records for this category/)).toBeVisible();
});

it('reserves the later movement read and keeps current member data through a failed refresh only', async () => {
  const day = <LogDayDetail date="2026-07-12" />;
  DaysideAPI.mockResolvedValueOnce({ summaries: [{ source: 'fitness', text: 'First member record' }] });
  const { container, rerender } = render(frame(day));
  expect(screen.getByRole('link', { name: 'My photos from this day' })).toBeVisible();
  expect(container.querySelector('.life-day-map')).toBeInTheDocument();
  expect(await screen.findByText('First member record')).toBeVisible();
  expect(container.querySelector('.ds-slot--loading .life-day-map')).toBeInTheDocument();
  // The map shape can paint before its passive effect starts the GET.
  await waitFor(() => expect(DaysideAPI.mock.calls.some(([path]) => path.endsWith('/location'))).toBe(true));
  const refresh = Promise.withResolvers();
  DaysideAPI.mockReturnValueOnce(refresh.promise);
  act(() => invalidateApiResources(path => path.endsWith('/2026-07-12')));
  expect(screen.getByText('First member record')).toBeVisible();
  await act(async () => refresh.reject(new Error('offline')));
  expect(screen.getByText('First member record')).toBeVisible();
  expect(screen.getByText(/Couldn’t refresh/)).toBeVisible();
  rerender(frame(day, 'two'));
  expect(screen.queryByText('First member record')).toBeNull();
  expect(container.querySelector('.ds-slot--loading .life-record')).toBeInTheDocument();
});

it('keeps previous entries through a refresh failure and clears them if journal access is refused', async () => {
  const refresh = Promise.withResolvers();
  daysideApiResponse
    .mockResolvedValueOnce({ ok: true, text: async () => '## Monday, June 1, 2026\n\n* Existing entry.\n' })
    .mockResolvedValueOnce({ ok: true })
    .mockReturnValueOnce(refresh.promise)
    .mockResolvedValueOnce({ ok: false, status: 403 });
  render(frame(<JournalDraftProvider><Journal /></JournalDraftProvider>));
  expect(await screen.findByText('Existing entry.')).toBeVisible();
  fireEvent.change(screen.getByLabelText('What would you like to remember?'), { target: { value: 'New entry.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save entry' }));
  await screen.findByRole('button', { name: 'Refresh recent entries' });
  expect(screen.getByText('Existing entry.')).toBeVisible();
  await act(async () => refresh.reject(new Error('offline')));
  expect(screen.getByText('Existing entry.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText(/Sign in with your own account/)).toBeVisible();
  expect(screen.queryByText('Existing entry.')).toBeNull();
});
