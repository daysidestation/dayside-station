import { MantineProvider } from '@mantine/core';
import { LocalSessionContext } from '../../media-library/browser/session/LocalSessionContext.js';
import { createLocalSessionController } from '../../media-library/browser/session/LocalSessionController.js';
import { FleetContext } from '../../media-library/browser/fleet/FleetProvider.jsx';
import { DispatchContext } from '../../media-library/browser/cast/DispatchProvider.jsx';
import FeedPlayerMiniBar from './players/FeedPlayerMiniBar.jsx';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import ArticleRow from './Reader/ArticleRow.jsx';
import { FeedPlayerProvider, useFeedPlayer } from './players/FeedPlayerContext.jsx';
import FeedCard from './Scroll/cards/FeedCard.jsx';

vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));

const readerVideo = {
  id: 'reader:1',
  contentType: 'youtube',
  title: 'First video',
  meta: { videoId: 'first123456', imageWidth: 640, imageHeight: 360, playable: true },
  state: { isRead: true },
};
const cardVideo = { ...readerVideo, id: 'youtube:cached-id', image: 'https://images.example/first.jpg' };
const secondVideo = {
  ...cardVideo,
  title: 'Second video',
  meta: { ...cardVideo.meta, videoId: 'second12345' },
};
const handOff = vi.hoisted(() => vi.fn());
vi.mock('../../media-library/browser/cast/useHandOff.js', () => ({ useHandOff: () => handOff }));
vi.mock('../../media-library/browser/cast/DispatchTargetPicker.jsx', () => ({
  DispatchTargetPicker: ({ source, onComplete }) => (
    <button onClick={() => onComplete({ targetIds: ['den'] })}>{source.play} on Den</button>
  ),
}));

function Controls() {
  const { activeMedia, target } = useFeedPlayer();
  return <>
    <output aria-label="target">{target}</output>
    <FeedPlayerMiniBar item={activeMedia?.item} />
  </>;
}

function mount(children) {
  const controller = createLocalSessionController({ clientId: 'feed-test' });
  const view = content => (
    <MantineProvider>
      <LocalSessionContext.Provider value={{ controller }}>
        <FleetContext.Provider value={{ devices: [{ id: 'den', name: 'Den', content_control: {} }] }}>
          <DispatchContext.Provider value={{}}>
            <FeedPlayerProvider>
              {content}
              <Controls />
            </FeedPlayerProvider>
          </DispatchContext.Provider>
        </FleetContext.Provider>
      </LocalSessionContext.Provider>
    </MantineProvider>
  );
  const result = render(view(children));
  return { ...result, controller, update: content => result.rerender(view(content)) };
}

describe('Feed inline YouTube playback', () => {
  beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      disconnect() {}
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  test('Reader keeps the same session when display metadata changes', async () => {
    DaysideAPI.mockResolvedValue({ annotations: [] });
    const { controller, update } = mount(<ArticleRow article={readerVideo} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /First video/ })));
    const initial = controller.getSnapshot().currentItem;
    expect(initial.contentId).toBe('youtube:first123456');
    update(<ArticleRow article={{ ...readerVideo, title: 'Updated title' }} />);
    expect(controller.getSnapshot().currentItem).toBe(initial);
  });

  test('a restored Reader row leaves another video playing and a late failure alone', () => {
    const { controller, update } = mount(<ArticleRow article={readerVideo} />);
    fireEvent.click(screen.getByRole('button', { name: /First video/ }));
    act(() => controller.onLookupFailure('youtube:first123456'));
    fireEvent.click(screen.getByRole('button', { name: 'Retry video' }));
    expect(controller.getSnapshot().currentItem.contentId).toBe('youtube:first123456');
    expect(screen.queryByRole('button', { name: 'Retry video' })).toBeNull();
    update(<ArticleRow key="second" article={secondVideo} />);
    fireEvent.click(screen.getByRole('button', { name: /Second video/ }));
    const playing = controller.getSnapshot().currentItem;
    expect(playing.contentId).toBe('youtube:second12345');
    update(<ArticleRow key="first" article={readerVideo} initiallyExpanded />);
    act(() => controller.onLookupFailure('youtube:first123456'));
    expect(controller.getSnapshot().currentItem).toBe(playing);
  });

  test('Reader measures portrait metadata and subsequent changes from the hosted decoder', () => {
    const { container } = mount(<ArticleRow article={readerVideo} />);
    fireEvent.click(screen.getByRole('button', { name: /First video/ }));
    const decoder = document.createElement('video');
    const frame = container.querySelector('.reader-video');
    frame.querySelector('.feed-video-host').appendChild(decoder);
    Object.defineProperties(decoder, { videoWidth: { value: 360, writable: true }, videoHeight: { value: 640 } });
    fireEvent.loadedMetadata(decoder);
    expect(frame.style.getPropertyValue('--video-ratio')).toBe('0.5625');
    decoder.videoWidth = 640;
    fireEvent(decoder, new Event('resize'));
    expect(frame.style.getPropertyValue('--video-ratio')).toBe('1');
  });

  test('a recycled card releases the host without replacing the playing item', () => {
    const { controller, container, update } = mount(<FeedCard item={cardVideo} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play First video' }));
    expect(container.querySelector('.feed-video-host')).toBeTruthy();
    expect(container.querySelector('iframe')).toBeNull();
    expect(DaysideAPI).not.toHaveBeenCalled();
    update(<FeedCard item={secondVideo} />);
    expect(container.querySelector('.feed-video-host')).toBeNull();
    expect(controller.getSnapshot().currentItem.contentId).toBe('youtube:first123456');
    fireEvent.click(screen.getByRole('button', { name: 'Play Second video' }));
    expect(controller.getSnapshot().currentItem.contentId).toBe('youtube:second12345');
  });

  test.each([['youtube:first123456', cardVideo], ['youtube:reddit12345', {
    id: 'reddit:post', title: 'Clip', meta: { playable: true, youtubeId: 'reddit12345' },
  }], ['plex:42', {
    id: 'plex:42', title: 'Track', meta: { playable: true, type: 'track' },
  }]])('selecting a screen for %s does not start a local player or open detail', (id, item) => {
    const detail = vi.fn();
    const { controller } = mount(<div onClick={detail}><FeedCard item={item} /></div>);
    const cast = screen.getByTestId(`cast-button-${id}`);
    fireEvent.click(cast);
    fireEvent.click(cast);
    expect(screen.getByLabelText('target')).toBeEmptyDOMElement();
    fireEvent.click(cast);
    fireEvent.click(screen.getByText(`${id} on Den`));
    expect(screen.getByLabelText('target')).toHaveTextContent('den');
    expect(controller.getSnapshot().currentItem).toBeNull();
    expect(detail).not.toHaveBeenCalled();
  });

  test('an unconfirmed fling leaves the item here and only a confirmed retry selects the screen', async () => {
    const { controller } = mount(<FeedCard item={cardVideo} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play First video' }));
    const initial = controller.getSnapshot().currentItem;
    act(() => controller.onPlayerStateChange('playing'));
    handOff.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true, sourceStopped: true });
    fireEvent.click(screen.getByTestId('fling-button'));
    fireEvent.click(await screen.findByTestId('fling-target-den'));
    expect(await screen.findByTestId('fling-error')).toHaveTextContent('Still playing here');
    expect(controller.getSnapshot().currentItem).toBe(initial);
    expect(screen.getByLabelText('target')).toBeEmptyDOMElement();
    await act(async () => fireEvent.click(screen.getByTestId('fling-target-den')));
    expect(screen.getByLabelText('target')).toHaveTextContent('den');
  });
});
