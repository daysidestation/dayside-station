import React from 'react';
import { MantineProvider } from '@mantine/core';
import { expect, it, vi, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EnrollmentPanel } from './EnrollmentPanel.jsx';

afterEach(cleanup);
const row = { credentialId: 'tv', id: 'tv', kind: 'device', version: null, revoked: false };
it('clears a one-use claim when dismissed', async () => {
  const submit = vi.fn().mockResolvedValue({ credential: 'once', metadata: { version: 1 } });
  render(<MantineProvider><EnrollmentPanel rows={[row]} submit={submit} reload={vi.fn()} /></MantineProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Issue tv' }));
  expect(await screen.findByText('once')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByText('once')).toBeNull();
});
it('refreshes once after a stale rotation', async () => {
  const submit = vi.fn().mockRejectedValue({ status: 409 });
  const reload = vi.fn();
  render(<MantineProvider><EnrollmentPanel rows={[{ ...row, version: 2 }]} submit={submit} reload={reload} /></MantineProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Rotate tv' }));
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(submit.mock.calls).toEqual([['rotate', { credentialId: 'tv', expectedVersion: 2 }]]);
});
