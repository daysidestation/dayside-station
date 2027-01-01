import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, expect, it, vi } from 'vitest';
import { daysideApiResponse } from '../../../../../frontend/src/lib/api.mjs';
import { AccessSessionContext } from '../../../../../frontend/src/modules/Auth/useAccessSession.js';
import EntropyPanel from './EntropyPanel.jsx';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ daysideApiResponse: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});
const panel = sessionId => (
  <MantineProvider>
    <AccessSessionContext.Provider value={{ sessionId }}>
      <EntropyPanel />
    </AccessSessionContext.Provider>
  </MantineProvider>
);
const known = () => Response.json({ items: [{ id: 'test', value: 42 }] }, { headers: { 'X-Entropy-Source': 'personal' } });

it('retires the prior session’s pending read and clears known reminders synchronously', async () => {
  vi.useFakeTimers();
  const late = Promise.withResolvers();
  daysideApiResponse.mockResolvedValueOnce(known()).mockReturnValueOnce(late.promise).mockReturnValue(new Promise(() => {}));
  const view = render(panel('first'));
  await act(async () => {});
  expect(screen.getByText('42')).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(300000));
  const signal = daysideApiResponse.mock.calls[1][1].signal;
  view.rerender(panel('second'));
  expect(screen.queryByText('42')).toBeNull();
  expect(signal.aborted).toBe(true);
  await act(async () => late.resolve(known()));
  expect(view.container.querySelector('.ds-slot--loading .entropy-panel')).toBeTruthy();
});

it.each([401, 403, 'unavailable'])('clears known data after %s on refresh', async status => {
  vi.useFakeTimers();
  const denied = status === 'unavailable'
    ? Response.json({ items: [] }, { headers: { 'X-Entropy-Source': status } }) : new Response(null, { status });
  daysideApiResponse.mockResolvedValueOnce(known()).mockResolvedValueOnce(denied);
  render(panel('first'));
  await act(async () => {});
  expect(screen.getByText('42')).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(300000));
  expect(screen.queryByText('42')).toBeNull();
  expect(screen.queryByText('No reminders are set up')).toBeNull();
  expect(screen.getByRole('alert')).toBeTruthy();
});

it('shows populated legacy answers but never calls an unmarked fallback empty', async () => {
  vi.useFakeTimers();
  daysideApiResponse.mockResolvedValueOnce(Response.json({ items: [{ id: 'test', value: 42 }] }))
    .mockResolvedValueOnce(Response.json({ items: [] }));
  render(panel('first'));
  await act(async () => {});
  expect(screen.getByText('42')).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(300000));
  expect(screen.queryByText('42')).toBeNull();
  expect(screen.queryByText('No reminders are set up')).toBeNull();
  expect(screen.getByRole('alert')).toBeTruthy();
});
