import React from 'react';
import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { ZoomJoinDialog } from './ZoomJoinDialog.jsx';
import { joinZoom } from './zoomApi.js';

vi.mock('./zoomApi.js', () => ({ joinZoom: vi.fn() }));
const dialog = (opened = true) => <MantineProvider><ZoomJoinDialog opened={opened} deviceId="tv" deviceName="TV" onClose={() => {}} /></MantineProvider>;
const input = () => screen.getByLabelText('Zoom link or invitation');
const button = () => screen.getByRole('button', { name: 'Join on TV' });
const link = 'https://zoom.us/j/123456789?pwd=synthetic';
const paste = value => fireEvent.change(input(), { target: { value } });

it('blocks ambiguous links, prevents repeat sends and ignores a late launch after close', async () => {
  const view = render(dialog());
  paste(link + '\nhttps://zoom.us/j/987654321');
  expect(button()).toBeDisabled();
  let resolve;
  joinZoom.mockClear().mockReturnValueOnce(new Promise(done => { resolve = done; }));
  paste(link);
  fireEvent.click(button());
  fireEvent.click(button());
  expect(joinZoom).toHaveBeenCalledTimes(1);
  const { signal, dispatchId } = joinZoom.mock.calls[0][1];
  expect(dispatchId).toMatch(/^[a-f0-9-]{36}$/);
  view.rerender(dialog(false));
  expect(signal.aborted).toBe(true);
  view.rerender(dialog());
  await act(async () => resolve({ status: 'launched', observedInFront: true }));
  expect(input()).toHaveValue('');
  expect(screen.queryByText('Zoom opened on TV')).toBeNull();
});

it.each([
  [{ status: 'launched', observedInFront: true }, 'Zoom opened on TV'],
  [{ status: 'conflict' }, 'This request was already used for a different invitation.'],
  [{ status: 'busy' }, 'TV is busy'],
  [{ status: 'refused' }, 'TV refused the Zoom launch'],
  [{ status: 'unavailable' }, 'Zoom is unavailable on TV'],
  [{ status: 'unconfirmed' }, 'Couldn’t confirm Zoom opened'],
])('reports only the launcher outcome %j', async (result, message) => {
  joinZoom.mockResolvedValueOnce(result);
  render(dialog());
  paste(link);
  fireEvent.click(button());
  await screen.findByText(message);
  expect(screen.queryByDisplayValue(link)).toBeNull();
});
