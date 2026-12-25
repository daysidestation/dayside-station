import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, cleanup, fireEvent } from '@testing-library/react';

vi.mock("../../../__app_modules/media/art/browser/music/useBackgroundMusic.js", () => ({
  useBackgroundMusic: () => ({ track: null, next: vi.fn(), prev: vi.fn() }),
}));
const asked = [];
vi.mock('../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(() => new Promise((ok, fail) => asked.push({ ok, fail }))),
  DaysideMediaPath: (p) => `/${p}`,
}));
vi.mock('../../../frontend/src/lib/logging/singleton.js', () => ({
  getChildLogger: () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }),
}));
vi.mock('../../../frontend/src/hooks/useWebSocket.js', () => ({ useWebSocketSubscription: vi.fn() }));

import ArtMode from '../../../frontend/src/composition/screens/widgets/ArtMode.jsx';

const artFor = (img) => ({ mode: 'single', panels: [{ image: img, meta: { title: img, width: 1600, height: 1000 } }] });
const image = (c) => c.querySelector('[data-testid="artmode-image"]');
const pass = (ms) => act(async () => { vi.advanceTimersByTime(ms); });
const refuse = (i) => act(async () => { asked[i].fail(new Error('offline')); });
const answer = (i, img) => act(async () => { asked[i].ok(artFor(img)); });

describe.each(['curtains', 'crossfade'])('ArtMode holding one picture (%s)', (transition) => {
  const props = { placard: false, collection: 'classic', advance: 'hold', transition };
  beforeEach(() => { asked.length = 0; vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('asks again after a failed request, slower each time, and stops once a picture is up', async () => {
    const { container } = render(<ArtMode {...props} />);
    await refuse(0);
    await pass(4999);
    expect(asked).toHaveLength(1);
    await pass(1);
    expect(asked).toHaveLength(2);
    await refuse(1);
    await pass(9999);
    expect(asked).toHaveLength(2);
    await pass(1);
    expect(asked).toHaveLength(3);

    await answer(2, 'A.jpg');
    await pass(3000);
    fireEvent.load(image(container));
    await pass(10 * 60_000);
    expect(image(container).getAttribute('src')).toBe('/A.jpg');
    expect(asked).toHaveLength(3);
  });

  it('asks for another picture when the one it got does not load', async () => {
    const { container } = render(<ArtMode {...props} />);
    await answer(0, 'broken.jpg');
    await pass(100);
    fireEvent.error(image(container));
    await pass(5000);
    expect(asked).toHaveLength(2);
    await answer(1, 'B.jpg');
    await pass(3000);
    fireEvent.load(image(container));
    await pass(10 * 60_000);
    expect(image(container).getAttribute('src')).toBe('/B.jpg');
    expect(asked).toHaveLength(2);
  });

  it('never waits longer than a minute, and stops when it closes', async () => {
    const { unmount } = render(<ArtMode {...props} />);
    for (let i = 0; i < 8; i += 1) { await refuse(i); await pass(60_000); }
    expect(asked).toHaveLength(9);
    await refuse(8);
    unmount();
    await pass(10 * 60_000);
    expect(asked).toHaveLength(9);
  });
});
