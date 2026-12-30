import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';

const api = vi.fn();
const pop = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ normalizeImageUrl: (url) => url, DaysideAPI: (...args) => api(...args) }));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => ({ pop }) }));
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

  it('says so when it cannot be opened', async () => {
    api.mockRejectedValue(Object.assign(new Error('gone'), { status: 404 }));
    show();
    expect(await screen.findByTestId('read-error')).toBeTruthy();
  });
});

it('signed out, it asks for a sign-in in place of a Retry', async () => {
  api.mockRejectedValue(Object.assign(new Error('no'), { status: 401 }));
  show();
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /again|retry/i })).toBeNull();
});
