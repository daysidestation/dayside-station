// Every wait ends: an outcome that stays 'loading' becomes a failure that can be asked again.
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { READ_WAIT_MS } from '../fleet/useConnection.js';
import { SectionSlot } from './SectionSlot.jsx';
import { WaitSlot, inTime, useEnded } from './waits.jsx';

const Shape = () => <p data-testid="shape">shape</p>;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const pass = (ms) => act(async () => { vi.advanceTimersByTime(ms); });

it('a wait fails when its time is up, Retry starts the time again, and a late answer still counts', async () => {
  const reload = vi.fn();
  const { result, rerender } = renderHook(({ outcome }) => useEnded(outcome, reload), { initialProps: { outcome: 'loading' } });
  await pass(READ_WAIT_MS - 1);
  expect(result.current.outcome).toBe('loading');
  await pass(1);
  expect(result.current.outcome).toBe('failed');
  act(() => { result.current.retry(); });
  expect(reload).toHaveBeenCalledTimes(1);
  expect(result.current.outcome).toBe('loading');
  await pass(READ_WAIT_MS);
  expect(result.current.outcome).toBe('failed');
  rerender({ outcome: 'loaded' });
  expect(result.current.outcome).toBe('loaded');
});

it('another page starts its own time', async () => {
  const { result, rerender } = renderHook(({ of }) => useEnded('loading', () => {}, { of }), { initialProps: { of: 'a' } });
  await pass(READ_WAIT_MS - 100);
  rerender({ of: 'b' });
  await pass(200);
  expect(result.current.outcome).toBe('loading');
});

it('a slot and a section hold their shape under the message', async () => {
  const reload = vi.fn();
  render(<MantineProvider>
    <WaitSlot name="the first" outcome="loading" placeholder={Shape} onRetry={reload} />
    <SectionSlot name="the second" resource={{ loading: true, reload }} items={[]} placeholder={Shape} />
  </MantineProvider>);
  expect(screen.queryByRole('alert')).toBeNull();
  await pass(READ_WAIT_MS);
  expect(screen.getAllByRole('alert').map((one) => one.textContent)).toEqual(['Couldn’t load the firstRetry', 'Couldn’t load the secondRetry']);
  expect(screen.getAllByTestId('shape')).toHaveLength(2);
  for (const button of screen.getAllByRole('button', { name: 'Retry' })) fireEvent.click(button);
  expect(reload).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('a promise in time keeps its answer; one that never comes is a failure', async () => {
  await expect(inTime(Promise.resolve(3))).resolves.toBe(3);
  const late = expect(inTime(new Promise(() => {}))).rejects.toThrow('No answer in time');
  vi.advanceTimersByTime(READ_WAIT_MS);
  await late;
});
