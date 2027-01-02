// @vitest-environment dayside-dom
import React from 'react';
import { waitFor, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { afterEach, expect, it, vi } from 'vitest';
import { DaysideAPI } from '../../lib/api.mjs';
import { ServerStats } from './ServerStats.jsx';

vi.mock('../../lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function mount(scope, featuresOff) {
  return render(<ServerStats adminScope={scope} featuresOff={featuresOff} />, { wrapper: MantineProvider });
}

it('skips guests and disabled devices', () => {
  const { rerender } = mount(null);
  rerender(<ServerStats adminScope="one" featuresOff={[{ admin: ['/admin/household/devices'] }]} />);
  expect(DaysideAPI).not.toHaveBeenCalled();
});

it('discards metrics when the scope changes or access is denied', async () => {
  DaysideAPI.mockResolvedValueOnce({ info: [{key:'machineUp',value:'9 h'}] })
    .mockRejectedValueOnce(Object.assign(new Error('denied'), { status:403 }));
  const { rerender } = mount('one');
  await screen.findByText('9 h');
  rerender(<ServerStats adminScope="two" />);
  expect(screen.queryByText('9 h')).toBeNull();
  await waitFor(() => expect(screen.queryByText('Server')).toBeNull());
});

it('retries errors and shows only recognized metrics', async () => {
  DaysideAPI.mockRejectedValueOnce(new Error('secret')).mockResolvedValueOnce({
    info: [{key:'node',value:'v22.0.0'}, {key:'env',value:'secret'}], logs:['secret'],
  });
  mount('one');
  fireEvent.click(await screen.findByRole('button', { name:'Retry server' }));
  await screen.findByText('v22.0.0');
  expect(screen.queryByText('secret')).toBeNull();
  expect(screen.getAllByText('Unavailable').length).toBeGreaterThan(0);
});

it('holds the readings and removes known metrics on a refused refresh', async () => {
  const first = Promise.withResolvers();
  DaysideAPI.mockReturnValueOnce(first.promise).mockRejectedValueOnce({ status: 403 });
  const { container } = mount('one');
  expect(container.querySelectorAll('.ds-slot--loading .station-grid dd')).toHaveLength(4);
  first.resolve({ info: [{ key: 'machineUp', value: '9 h' }] });
  await screen.findByText('9 h');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh server' }));
  await waitFor(() => expect(screen.queryByText('9 h')).toBeNull());
});

it('treats an empty metric list as a confirmed answer without rendering invented values', async () => {
  DaysideAPI.mockResolvedValueOnce({ info: [] });
  const { container } = mount('one');
  expect(await screen.findByText('Server unavailable')).toBeVisible();
  expect(container.querySelector('.station-snapshot.ds-slot--empty')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: 'Retry server' })).toBeEnabled();
});
