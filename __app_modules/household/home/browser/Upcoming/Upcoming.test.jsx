// @vitest-environment happy-dom
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const DaysideAPI = vi.hoisted(() => vi.fn());
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI }));
import Upcoming from './Upcoming.jsx';

const REFRESH = 3 * 60_000;
const events = [{ id: 'a', summary: 'Dentist', start: '2031-03-13T10:00:00' }, { id: 'b', summary: 'Concert', start: '2031-03-14T19:00:00' }];
const pass = ms => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => { vi.useFakeTimers({ now: new Date('2031-03-12T09:00:00') }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

it('keeps saying that nothing is coming up while the calendar is empty, and shows events once they arrive', async () => {
  DaysideAPI.mockResolvedValue([]);
  render(<Upcoming />);
  await pass(0);
  for (let refresh = 0; refresh < 2; refresh += 1) {
    await pass(REFRESH);
    expect(screen.getByRole('status').textContent).toContain('Nothing coming up');
  }
  DaysideAPI.mockResolvedValue(events);
  await pass(REFRESH);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getAllByText('Dentist').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Concert').length).toBeGreaterThan(0);
});

it('stays up when the calendar becomes empty while the list is moving', async () => {
  DaysideAPI.mockResolvedValue(events);
  const { container } = render(<Upcoming />);
  await pass(0);
  // The refresh and a turn of the list start in the same moment, so the list is empty before the turn ends.
  DaysideAPI.mockResolvedValue([]);
  await pass(REFRESH - 1);
  expect(container.querySelector('.animating')).toBeNull();
  await pass(1);
  expect(screen.getByRole('status').textContent).toContain('Nothing coming up');
  await pass(REFRESH);
  expect(screen.getByRole('status').textContent).toContain('Nothing coming up');
  DaysideAPI.mockResolvedValue(events);
  await pass(REFRESH);
  expect(screen.getAllByText('Dentist').length).toBeGreaterThan(0);
});
