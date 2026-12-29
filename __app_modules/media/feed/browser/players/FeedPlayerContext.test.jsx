import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createLocalSessionController } from '../../../media-library/browser/session/LocalSessionController.js';
import { LocalSessionContext } from '../../../media-library/browser/session/LocalSessionContext.js';
import { FeedPlayerProvider, useFeedPlayer } from './FeedPlayerContext.jsx';

function playingAudio(options = {}) {
  const controller = createLocalSessionController({ clientId: 'feed-test' });
  const { result } = renderHook(useFeedPlayer, {
    wrapper: ({ children }) => (
      <LocalSessionContext.Provider value={{ controller }}>
        <FeedPlayerProvider>{children}</FeedPlayerProvider>
      </LocalSessionContext.Provider>
    ),
  });
  const audio = { title: 'Audio', meta: { duration: 30 } };
  act(() => result.current.play(audio, 'plex:1'));
  const node = { currentTime: options.native ?? 5, duration: 30 };
  controller.setPlayerHandle({
    getMountedContentId: () => options.id ?? 'plex:1',
    getMediaElement: () => node,
    getContentTime: () => 'position' in options ? options.position : 5,
  });
  if (options.live || options.timeline) {
    act(() => controller.onPlayerObservation('plex:1', {
      media: { isLive: options.live, contentTimeline: options.timeline },
    }));
  }
  act(() => result.current.play({ title: 'Video' }, 'youtube:fixture'));
  return { result, controller, audio };
}

it.each([
  ['the previous renderer is still mounted', { id: 'other' }],
  ['the native timeline has ended', { native: 30 }],
  ['the clock has no original-content mapping', { position: null }],
  ['the original clock and decoder use different origins', {
    position: 4325, timeline: { rendererStartSeconds: 0, contentStartSeconds: 4320 },
  }],
  ['the source is live', { live: true }],
])('keeps the regular launch for Resume previous when %s', (_reason, options) => {
  const { result } = playingAudio(options);
  act(() => result.current.resumePaused());
  expect(result.current.activeMedia).toMatchObject({ contentId: 'plex:1', position: null });
});

it('parks the current source and resumes it through the same controller', () => {
  const { result, controller, audio } = playingAudio();
  expect(result.current.pausedMedia).toEqual({ item: audio, contentId: 'plex:1', position: 5 });
  act(() => result.current.resumePaused());
  expect(controller.getSnapshot().currentItem).toMatchObject({ contentId: 'plex:1', seconds: 5, resume: false });
  expect(result.current.pausedMedia.contentId).toBe('youtube:fixture');
});
