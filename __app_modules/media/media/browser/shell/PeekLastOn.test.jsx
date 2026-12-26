// What a screen (or this device) last played, shown when nothing is on.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const apiMock = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ normalizeImageUrl: (url) => url, DaysideAPI: (...args) => apiMock(...args) }));
vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

import { useLastPlayed, PeekLastOnArt, PeekLastOnLine } from "./PeekLastOn.jsx";
import { resetApiResourceCache } from "../../../../../frontend/src/lib/hooks/useApiResource.js";

function Probe({ deviceId }) {
  const row = useLastPlayed(deviceId);
  return (<div><PeekLastOnArt row={row} /><PeekLastOnLine row={row} /></div>);
}

beforeEach(() => {
  vi.clearAllMocks();
  resetApiResourceCache();
});

describe('PeekLastOn', () => {
  it('names the newest play of the screen with its picture and when', async () => {
    apiMock.mockResolvedValue({ items: [
      { contentId: 'plex:2', startedAt: new Date(Date.now() - 60_000).toISOString(), title: 'Arrival', thumbnail: '/a.jpg', type: 'movie' },
      { contentId: 'plex:1', startedAt: new Date(Date.now() - 3_600_000).toISOString(), title: 'Older', thumbnail: '/o.jpg', type: 'movie' },
    ] });
    render(<Probe deviceId="livingroom-tv" />);
    await waitFor(() => expect(screen.getByTestId('peek-last-on')).toHaveTextContent(/^Last onArrival/));
    expect(screen.getByTestId('peek-last-art')).toHaveAttribute('src', '/a.jpg');
    expect(apiMock.mock.calls[0][0]).toContain('screens/livingroom-tv/played-earlier');
  });

  it('shows nothing for a screen with no plays, and reads nothing without a screen', async () => {
    apiMock.mockResolvedValue({ items: [] });
    const { rerender } = render(<Probe deviceId="office-tv" />);
    await waitFor(() => expect(apiMock).toHaveBeenCalled());
    expect(screen.queryByTestId('peek-last-on')).toBeNull();
    apiMock.mockClear();
    rerender(<Probe deviceId={null} />);
    expect(apiMock).not.toHaveBeenCalled();
  });
});
