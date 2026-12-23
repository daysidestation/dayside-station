import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import OfficeOff from './OfficeOff/OfficeOff.jsx';

vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));

it('admits one automatic command under effect replay and closes through the latest owner', async () => {
  const request = Promise.withResolvers();
  DaysideAPI.mockClear().mockReturnValue(request.promise);
  const first = vi.fn();
  const current = vi.fn();
  const view = render(<StrictMode><OfficeOff clear={first} /></StrictMode>);
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledExactlyOnceWith('api/v1/home/office_tv/off'));
  view.rerender(<StrictMode><OfficeOff clear={current} /></StrictMode>);
  await act(async () => request.resolve({ ok: true }));

  expect(first).not.toHaveBeenCalled();
  expect(current).toHaveBeenCalledTimes(1);
  expect(DaysideAPI).toHaveBeenCalledTimes(1);
});

it('lets Close leave a pending action without applying the later acknowledgment', async () => {
  const request = Promise.withResolvers();
  DaysideAPI.mockClear().mockReturnValue(request.promise);
  const clear = vi.fn();
  render(<OfficeOff clear={clear} />);
  await waitFor(() => expect(DaysideAPI).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(clear).toHaveBeenCalledTimes(1);
  await act(async () => request.resolve({ ok: true }));
  expect(clear).toHaveBeenCalledTimes(1);
});

it('says plainly that the home controller is not connected', async () => {
  DaysideAPI.mockClear().mockRejectedValue(Object.assign(new Error('HTTP 503: Service Unavailable - {"error":"x"}'), { status: 503 }));
  render(<OfficeOff clear={vi.fn()} />);
  expect(await screen.findByText(/home controller is not connected/)).toBeTruthy();
  expect(screen.queryByText(/HTTP 503/)).toBeNull();
});
