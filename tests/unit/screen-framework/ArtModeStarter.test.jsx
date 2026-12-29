import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../__app_modules/media/art/browser/music/useBackgroundMusic.js', () => ({
  useBackgroundMusic: () => ({ track: null, next: vi.fn(), prev: vi.fn() }),
}));
vi.mock('../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: api, DaysideMediaPath: p => p }));
vi.mock('../../../frontend/src/lib/logging/singleton.js', () => ({
  getChildLogger: () => ({ info() {}, warn() {}, debug() {}, error() {} }),
}));
vi.mock('../../../frontend/src/hooks/useWebSocket.js', () => ({ useWebSocketSubscription: vi.fn() }));

import ArtMode from '../../../frontend/src/composition/screens/widgets/ArtMode.jsx';

const sha256 = 'a'.repeat(64);
const image = '/api/v1/starter-library/assets/wheat/' + sha256;
const metadata = { title: 'Wheat Field', artist: 'Fixture Painter' };
const credits = [{ assetId: 'wheat', attribution: 'Fixture museum' }];
const item = { id: 'starter:art-landscape', itemId: 'art-landscape', kind: 'artwork', reader: 'art', readerVersion: '1', metadata, credits,
  assets: [{ id: 'wheat', role: 'artwork', mime: 'image/jpeg', sha256, url: image }] };
const starter = { mode: 'single', panels: [{ image, meta: metadata }], starter: { id: item.id, metadata, credits } };
const own = { mode: 'single', panels: [{ image: '/own.jpg', meta: { title: 'Own', width: 1600, height: 1000 } }] };

let installed, featured;
// In steps, so React renders between timers the way it does on a screen.
const flush = async ms => { for (let at = 0; at < ms; at += 100) await act(async () => { await vi.advanceTimersByTimeAsync(100); }); };
const pictures = () => screen.queryAllByTestId('artmode-image').map(node => node.getAttribute('src'));

describe.each([['curtains'], ['crossfade']])('ArtMode with installed artwork (%s)', transition => {
  beforeEach(() => {
    vi.useFakeTimers();
    installed = true; featured = () => starter;
    api.mockImplementation(async path => {
      if (path.includes('/items/')) { if (installed) return item; throw Object.assign(new Error('gone'), { status: 404 }); }
      const next = featured();
      if (!next) throw Object.assign(new Error('No artwork available'), { status: 503 });
      return next;
    });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); api.mockReset(); });

  const open = async () => {
    render(<ArtMode transition={transition} />);
    await flush(100);
    screen.getAllByTestId('artmode-image').forEach(node => fireEvent.load(node));
    await flush(3000);
  };

  it('shows the whole picture with its credits, which Tab can reach', async () => {
    await open();
    expect(pictures()).toEqual([image]);
    expect(screen.getByTestId('artmode').dataset.mode).toBe('framed-contain');
    expect(screen.getByText(/Fixture museum/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(screen.getByTestId('artmode').dataset.mode).toBe('framed-contain');
  });

  it('takes a withdrawn work down and shows what the server offers instead', async () => {
    await open();
    installed = false; featured = () => own;
    await flush(9000);
    expect(pictures()).toEqual(['/own.jpg']);
    expect(screen.queryByText('Credits')).toBeNull();
  });

  it('keeps a work up while the server gives no answer', async () => {
    await open();
    const loads = () => api.mock.calls.filter(([path]) => path.includes('art/featured')).length;
    const before = loads();
    api.mockRejectedValue(Object.assign(new Error('restarting'), { status: 503 }));
    await flush(12000);
    expect(pictures()).toEqual([image]);
    expect(loads()).toBe(before);
  });

  it('comes back by itself when nothing could replace the work at first', async () => {
    await open();
    installed = false; featured = () => null;
    await flush(9000);
    expect(pictures()).toEqual([]);
    installed = true; featured = () => starter;
    await flush(35000);
    screen.getAllByTestId('artmode-image').forEach(node => fireEvent.load(node));
    const loads = api.mock.calls.filter(([path]) => path.includes('art/featured')).length;
    await flush(12000);
    expect(pictures()).toEqual([image]);
    expect(api.mock.calls.filter(([path]) => path.includes('art/featured')).length).toBe(loads);
  });
});
