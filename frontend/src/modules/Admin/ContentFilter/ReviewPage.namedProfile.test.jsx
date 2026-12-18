import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ContentFilterReview } from './ContentFilterAdmin.jsx';

vi.mock('../../../lib/hooks/useApiResource.js', () => ({ useApiResource: () => ({
  data: { title: 'Test film', rows: [], status: {}, audit: { ok: true }, signOff: {}, total: 0, reviewed: 0 },
  loading: false, error: null, reload: () => {},
}) }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('opens the explicit Admin profile selection on the bound native video and holds an unsupported source', async () => {
  const part = '/api/v1/proxy/plex/library/parts/9/1/file.mp4';
  let transport = part;
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('probably');
  const fetch = vi.fn(async input => {
    const url = new URL(input, window.location.origin);
    if (url.pathname === '/api/v1/info/plex/77') return Response.json({ mediaType: 'video', mediaUrl: transport,
      metadata: { Media: [{ container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', videoProfile: 'high',
        Part: [{ id: '9', Stream: [{ streamType: 1, profile: 'high', level: 40 }, { streamType: 2, codec: 'aac', profile: 'lc' }] }] }] } });
    if (url.pathname.includes('/preview/')) return Response.json({ edl: { cues: [] }, profile: { name: url.pathname.split('/').pop() } });
    return Response.json({});
  });
  vi.stubGlobal('fetch', fetch);
  render(<MantineProvider><MemoryRouter initialEntries={['/admin/content/filter/77?previewProfile=family']}>
    <Routes><Route path="/admin/content/filter/:ratingKey" element={<ContentFilterReview />} /></Routes>
  </MemoryRouter></MantineProvider>);
  const select = name => {
    fireEvent.change(screen.getByLabelText('Profile name'), { target: { value: name } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply', hidden: true }));
  };
  select('older');
  await waitFor(() => expect(document.querySelector('video')?.getAttribute('src'))
    .toBe('/api/v1/proxy/preview/77/older/plex/library/parts/9/1/file.mp4'), { timeout: 6000 });
  const paths = fetch.mock.calls.map(([url]) => new URL(url, location.origin).pathname);
  expect(paths).toContain('/api/v1/content-filter/77/preview/older');
  expect(paths.filter(p => p.includes('/clips') || p.startsWith('/api/v1/play/'))).toEqual([]);
  transport = '/api/v1/proxy/plex/video/:/transcode/universal/start.mpd';
  select('children');
  expect(await screen.findByText('Named profile preview requires a directly playable Plex file.')).toBeTruthy();
  expect(document.querySelector('video')).toBeNull();
});
