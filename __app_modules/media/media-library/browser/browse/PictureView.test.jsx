import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';

const api = vi.fn();
const pop = vi.fn();
const nameEntry = vi.fn();
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ normalizeImageUrl: (url) => url, DaysideMediaPath: (path) => path, DaysideAPI: (...args) => api(...args) }));
vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => ({ pop, nameEntry, view: 'picture', params: {} }) }));
import { PictureView } from './PictureView.jsx';

const show = (props) => render(<MantineProvider><PictureView contentId="immich:a" {...props} /></MantineProvider>);

describe('PictureView', () => {
  beforeEach(() => { vi.clearAllMocks(); resetApiResourceCache(); });

  it('shows the small copy at once and the whole picture when it has loaded, with no player', async () => {
    api.mockResolvedValue({ title: 'Wave', imageUrl: '/full.jpg' });
    const { container } = show({ label: 'Wave', thumbnail: '/small.jpg' });
    expect(container.querySelector('img').getAttribute('src')).toBe('/small.jpg');
    const full = await screen.findByTestId('picture-view-full');
    fireEvent.load(full);
    expect([...container.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual(['/full.jpg']);
    expect(screen.getByTestId('picture-view').textContent).not.toMatch(/play|start/i);
    expect(nameEntry).toHaveBeenLastCalledWith('Wave');
  });

  it('Escape and Close go back', async () => {
    api.mockResolvedValue({ title: 'Wave', imageUrl: '/full.jpg' });
    show();
    await screen.findByTestId('picture-view-full');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.click(screen.getByTestId('picture-close'));
    expect(pop).toHaveBeenCalledTimes(2);
  });

  it('says so when the picture does not load', async () => {
    api.mockResolvedValue({ title: 'Wave', imageUrl: '/full.jpg' });
    show();
    fireEvent.error(await screen.findByTestId('picture-view-full'));
    expect(screen.getByTestId('picture-error').textContent).toContain("Couldn't load this picture.");
  });
});
