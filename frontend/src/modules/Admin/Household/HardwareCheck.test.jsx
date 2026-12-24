import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', async original => ({ ...(await original()), DaysideAPI: api }));
const { default: HardwareCheck } = await import('./HardwareCheck.jsx');
const { ago, nextWaiting } = await import('./hardwareCheckModel.js');

let server;
const check = (id, more) => ({ id, place: 'Garage', name: id, do: `Try ${id}`, help: null, ask: null, automatic: true,
  state: 'waiting', by: null, at: null, lastWorkedAt: null, heardAt: null, ...more });
beforeEach(() => {
  server = { ok: true, at: '2026-01-01T00:00:00Z', startedAt: null, checks: [check('Bike'), check('Screen', { automatic: false, ask: 'Is it on?' })] };
  const set = (id, more) => { server = { ...server, checks: server.checks.map(c => (c.id === id ? { ...c, ...more } : c)) }; };
  api.mockImplementation(async (path, body, method) => {
    if (method === 'POST' && path.endsWith('/start')) server = { ...server, startedAt: server.at };
    else if (method === 'POST') set(path.split('/').pop(), { state: body.state, by: 'person' });
    return server;
  });
  server.set = set;
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
const open = () => render(<MantineProvider><MemoryRouter><HardwareCheck /></MemoryRouter></MantineProvider>);

it('walks through each device, passing it when its signal arrives', async () => {
  const { set } = server;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Start with 2 devices' }));
  await screen.findByText('Try Bike');
  expect(screen.queryByRole('button', { name: 'Yes' })).toBeNull();
  set('Bike', { state: 'passed', by: 'signal' });
  await act(() => vi.advanceTimersByTimeAsync(2100));
  expect(screen.getAllByText('Working. Station got its signal.').length).toBeGreaterThan(0);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  await screen.findByText('Is it on?');
  fireEvent.click(screen.getByRole('button', { name: 'No' }));
  await screen.findByText('1 not working');
  fireEvent.click(screen.getByRole('button', { name: /Screen/ }));
  await screen.findByText('Is it on?');
});

it('keeps the checklist on screen when Station stops answering', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  open();
  await screen.findByRole('button', { name: 'Start with 2 devices' });
  api.mockRejectedValue(new Error('offline'));
  await act(() => vi.advanceTimersByTimeAsync(2100));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Trying again'));
  expect(screen.getByText('Bike, Screen')).toBeTruthy();
});

it('finds the next waiting check past the end, and tells time plainly', () => {
  const list = [check('a'), check('b', { state: 'passed' }), check('c')];
  expect(nextWaiting(list, 'c').id).toBe('a');
  expect(nextWaiting(list, 'a').id).toBe('c');
  expect(nextWaiting([], null)).toBeNull();
  expect(ago('2026-01-01T00:00:00Z', Date.parse('2026-01-01T01:30:00Z'))).toBe('1 hour ago');
});
