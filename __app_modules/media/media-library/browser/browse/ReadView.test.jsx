import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';

const api = vi.fn();
const pop = vi.fn();
const nameEntry = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ normalizeImageUrl: (url) => url, DaysideAPI: (...args) => api(...args) }));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => ({ pop, nameEntry, view: 'read', params: { contentId: 'komga:b' } }) }));
vi.mock('../../../../../__capabilities/playback/browser/reader.mjs', () => ({
  PagedReader: ({ contentId, initialData, clear }) => <button type="button" onClick={clear}>{`${contentId} ${initialData.manifestUrl}`}</button>,
}));
import { ReadView } from './ReadView.jsx';

const show = () => render(<MantineProvider><ReadView contentId="komga:b" /></MantineProvider>);

describe('ReadView', () => {
  beforeEach(() => { vi.clearAllMocks(); resetApiResourceCache(); });

  it('opens the document in the reader, and closing it goes back', async () => {
    api.mockResolvedValue({ manifestUrl: '/api/v1/content/manifest/komga/b' });
    show();
    fireEvent.click(await screen.findByText('komga:b /api/v1/content/manifest/komga/b'));
    expect(api.mock.calls[0][0]).toBe('api/v1/play/komga:b');
    expect(pop).toHaveBeenCalledTimes(1);
  });

  it('opened by its address, it gives the window its title', async () => {
    api.mockResolvedValue({ title: 'Sample Issue 14', manifestUrl: '/m' });
    show();
    await screen.findByText('komga:b /m');
    await waitFor(() => expect(nameEntry).toHaveBeenLastCalledWith('Sample Issue 14'));
  });

  it('says so when it cannot be opened, and asks again', async () => {
    api.mockRejectedValue(Object.assign(new Error('down'), { status: 503 }));
    show();
    expect(await screen.findByTestId('read-error')).toBeTruthy();
    expect(screen.queryByTestId('not-found')).toBeNull();
  });

  it('a document the house does not have is missing, not failed', async () => {
    api.mockRejectedValue(Object.assign(new Error('gone'), { status: 404 }));
    show();
    expect(await screen.findByTestId('not-found')).toBeTruthy();
    expect(screen.queryByTestId('read-error')).toBeNull();
  });

  it('a document whose pages were refused, while its source has it or cannot be asked, is not called missing', async () => {
    for (const info of [() => Promise.resolve({ id: 'files:a.pdf' }), () => Promise.reject(Object.assign(new Error('down'), { status: 503 }))]) {
      api.mockImplementation((path) => (String(path).startsWith('api/v1/info/') ? info() : Promise.reject(Object.assign(new Error('no'), { status: 404 }))));
      resetApiResourceCache();
      const { unmount } = show();
      expect(await screen.findByTestId('read-error')).toBeTruthy();
      expect(screen.queryByTestId('not-found')).toBeNull();
      unmount();
    }
  });

  it('asks for a document by its whole name', () => {
    api.mockReturnValue(new Promise(() => {}));
    render(<MantineProvider><ReadView contentId="files:a#1?.pdf" /></MantineProvider>);
    expect(api.mock.calls[0][0]).toBe('api/v1/play/files:a%231%3F.pdf');
  });
});

it('signed out, it asks for a sign-in in place of a Retry', async () => {
  api.mockRejectedValue(Object.assign(new Error('no'), { status: 401 }));
  show();
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /again|retry/i })).toBeNull();
});
