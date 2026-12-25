import React from 'react';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/api.mjs', async original => ({ ...await original(), DaysideAPI: api }));
const { default: LostDeviceSection } = await import('./LostDeviceSection.jsx');

let mark;
beforeEach(() => {
  mark = null;
  api.mockReset().mockImplementation(async (_path, body, method) => {
    if (method === 'PUT') mark = body.lost ? { at: '2026-01-01T12:00:00.000Z', by: 'pat' } : null;
    return { ok: true, keys: [], lost: mark };
  });
});
const show = () => render(<MantineProvider><LostDeviceSection deviceId="phone" /></MantineProvider>);
const saved = () => api.mock.calls.filter(([, , method]) => method === 'PUT').map(([path, body]) => [path, body]);

it('asks first, marks the phone lost, and lets it back in when found', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Mark as lost' }));
  const dialog = await screen.findByRole('dialog');
  expect(saved()).toEqual([]);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as lost' }));
  fireEvent.click(await screen.findByRole('button', { name: 'I found it' }));
  await waitFor(() => expect(saved()).toEqual([
    ['/api/v1/device-trust/devices/phone/lost', { lost: true }], ['/api/v1/device-trust/devices/phone/lost', { lost: false }]]));
});

it('says when the mark was not saved', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Mark as lost' }));
  api.mockRejectedValueOnce(new Error('refused'));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Mark as lost' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('not saved');
  expect(screen.queryByRole('button', { name: 'I found it' })).not.toBeInTheDocument();
});
