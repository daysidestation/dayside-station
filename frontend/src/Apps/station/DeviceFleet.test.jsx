// @vitest-environment dayside-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MantineProvider } from '@mantine/core';
import { afterEach, expect, it, vi } from 'vitest';
import { DaysideAPI } from '../../lib/api.mjs';
import { DeviceFleet } from './DeviceFleet.jsx';

vi.mock('../../lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('holds the filters and defers private reads through failure until an empty inventory is confirmed', async () => {
  const pending = Promise.withResolvers();
  DaysideAPI.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ devices: [] })
    .mockResolvedValue({ screens: [], info: [] });
  const { container } = render(<MemoryRouter><MantineProvider><DeviceFleet adminScope="test" /></MantineProvider></MemoryRouter>);
  expect(container.querySelector('.ds-slot--loading .station-device')).toBeTruthy();
  const search = screen.getByRole('searchbox');
  pending.reject(new Error('offline'));
  await screen.findByRole('alert');
  expect(DaysideAPI).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('No devices registered.');
  await screen.findByText('No saved screen layouts');
  expect(screen.getByRole('searchbox')).toBe(search);
  expect(DaysideAPI).toHaveBeenCalledTimes(4);
});
