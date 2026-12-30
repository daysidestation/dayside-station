import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { expect, it, vi } from 'vitest';
import DemoReset from './DemoReset.jsx';
import { DaysideAPI } from '../../../lib/api.mjs';

vi.mock('../../../lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));

it('hides reset by default and requires fresh typed confirmation after cancel', async () => {
  const view = challenge => <MantineProvider env="test"><DemoReset challenge={challenge} /></MantineProvider>;
  const { rerender } = render(view());
  expect(screen.queryByText('Reset demo station')).toBeNull();
  rerender(view('test'));
  const open = () => fireEvent.click(screen.getByText('Reset demo station'));
  const erase = () => screen.getByRole('button', { name: /Erase everything/ });
  const type = () => fireEvent.change(screen.getByLabelText(/Type RESET/), { target: { value: 'RESET DEMO' } });
  open();
  expect(erase().disabled).toBe(true);
  type();
  fireEvent.click(screen.getByText('Cancel'));
  open();
  expect(erase().disabled).toBe(true);
  expect(DaysideAPI).not.toHaveBeenCalled();
  type();
  DaysideAPI.mockRejectedValueOnce(new Error('Expired'));
  fireEvent.click(erase());
  await waitFor(() => expect(screen.getByText(/could not be confirmed/)).toBeTruthy());
  expect(DaysideAPI).toHaveBeenCalledWith('api/v1/admin/director/reset', { challenge: 'test', confirmation: 'RESET DEMO' }, 'POST');
});
