// ContentScroller publishes its media node and logs what happens to play().
//
// A refused play() (kiosk autoplay policy: NotAllowedError) used to be
// swallowed by `.catch(() => {})`, so a blocked readalong left no trace.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import ContentScroller from './ContentScroller.jsx';
import { getRecentEvents } from '../../../../../frontend/src/lib/logging/Logger.js';

vi.mock('../../../../../frontend/src/lib/api.mjs', async (importOriginal) => ({
  ...await importOriginal(),
  DaysideAPI: vi.fn(() => Promise.resolve({})),
}));

const setPlay = (impl) => Object.defineProperty(HTMLMediaElement.prototype, 'play', {
  configurable: true, writable: true, value: vi.fn(impl),
});
Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
  configurable: true, writable: true, value: vi.fn(),
});

const renderScroller = (props = {}) => render(
  <ContentScroller
    type="scriptures"
    title="Daniel 3"
    assetId="readalong:scripture/ot/nirv/21809"
    mainMediaUrl="/api/v1/stream/readalong/scripture/ot/nirv/21809"
    contentData={[]}
    parseContent={() => <p>text</p>}
    {...props}
  />
);

const loggedSince = (mark, event) => getRecentEvents(300)
  .filter((e) => e.event === event && Date.parse(e.ts) >= mark);

afterEach(() => cleanup());

describe('ContentScroller media publication', () => {
  it('publishes its audio node with the content id it plays', () => {
    setPlay(() => Promise.resolve());
    const onMediaRef = vi.fn();
    const { container } = renderScroller({ onMediaRef });
    const audio = container.querySelector('audio');
    expect(onMediaRef).toHaveBeenCalledWith(audio, { contentId: 'readalong:scripture/ot/nirv/21809' });
  });

  it('logs a refused play() once, with the DOMException name', async () => {
    const mark = Date.now();
    const refusal = Object.assign(new Error('play() failed because the user did not interact'), { name: 'NotAllowedError' });
    setPlay(() => Promise.reject(refusal));
    const { container } = renderScroller();
    const audio = container.querySelector('audio');
    // The retry on loadedmetadata is refused too; still one log line.
    await act(async () => { audio.dispatchEvent(new Event('loadedmetadata')); await Promise.resolve(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const refused = loggedSince(mark, 'playback.content-play-refused');
    expect(refused).toHaveLength(1);
    expect(refused[0].data.payload).toEqual(expect.objectContaining({
      mediaKey: 'readalong:scripture/ot/nirv/21809', error: 'NotAllowedError', trigger: 'mount',
    }));
  });

  it('does not log an AbortError (a newer load superseded the play)', async () => {
    const mark = Date.now();
    setPlay(() => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    renderScroller();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(loggedSince(mark, 'playback.content-play-refused')).toHaveLength(0);
  });
});
