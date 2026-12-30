import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const apiMock = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...args) => apiMock(...args), normalizeImageUrl: (url) => url }));
vi.mock("../logging/mediaLog.js", () => { const log = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) }); return { default: log, mediaLog: log }; });
import { BrowseLook } from './BrowseLook.jsx';

afterEach(() => { vi.useRealTimers(); });

it('shows the first verse of a text whose info answers under another id', async () => {
  vi.useFakeTimers();
  apiMock.mockResolvedValue({ id: 'text:hymn/2', metadata: { verses: [['The first line']] } });
  render(<MantineProvider><BrowseLook row={{ id: 'singalong:hymn/2', metadata: { textKind: 'hymn' } }} title="A hymn" onOpen={() => {}} /></MantineProvider>);
  await act(async () => { vi.advanceTimersByTime(200); });
  await act(async () => {});
  expect(apiMock).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('browse-look-verse')).toHaveTextContent('The first line');
});

it('a verse this viewer may not read is said as that', async () => {
  vi.useFakeTimers();
  apiMock.mockRejectedValue(Object.assign(new Error('no'), { status: 403 }));
  render(<MantineProvider><BrowseLook row={{ id: 'singalong:hymn/3', metadata: { textKind: 'hymn' } }} title="A hymn" onOpen={() => {}} /></MantineProvider>);
  await act(async () => { vi.advanceTimersByTime(200); });
  await act(async () => {});
  expect(screen.getByText(/can’t see the first verse/)).toBeInTheDocument();
});
