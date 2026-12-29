import { useState } from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { expect, it } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { clip, requirements } from '../../../../../tests/_lib/playback-ux/contract.mjs';
import { createLocalSessionController } from '../../../media-library/browser/session/LocalSessionController.js';
import { LocalSessionContext } from '../../../media-library/browser/embedded.mjs';
import { FeedPlayerProvider, useFeedPlayer } from './FeedPlayerContext.jsx';
import { useFeedPlayback } from './useFeedPlayback.js';
import FeedPlayerSheet from './FeedPlayerSheet.jsx';
import FeedPlayerMiniBar from './FeedPlayerMiniBar.jsx';
import PlayerSection from '../Scroll/detail/sections/PlayerSection.jsx';

function Controls({ id }) {
  const { activeMedia } = useFeedPlayer();
  const playback = useFeedPlayback();
  const [open, setOpen] = useState(id === 'feed.sheet');
  const { item } = activeMedia;
  if (id === 'feed.detail') {
    return <PlayerSection data={activeMedia} activeMedia={activeMedia} item={item} playback={playback} />;
  }
  return <>
    {!open && <FeedPlayerMiniBar item={item} playback={playback} onOpen={() => setOpen(true)} />}
    <FeedPlayerSheet open={open} item={item} playback={playback} />
  </>;
}

for (const id of ['feed.mini', 'feed.sheet', 'feed.detail']) {
  it.each(['playing', 'paused'])(`${id} controls the current local clip while %s`, state => {
    const controller = createLocalSessionController({ clientId: 'feed-ux' });
    const { currentItem } = clip();
    controller.queue.playNow(currentItem);
    controller.onPlayerStateChange(state, currentItem.contentId);
    const snapshot = controller.getSnapshot();
    expect(snapshot.state).toBe(state);
    const { repeatItem } = requirements(id, 'local', snapshot);
    expect(repeatItem).toBeDefined();
    render(<MantineProvider>
      <LocalSessionContext.Provider value={{ controller }}>
        <FeedPlayerProvider><Controls id={id} /></FeedPlayerProvider>
      </LocalSessionContext.Provider>
    </MantineProvider>);
    if (id === 'feed.mini') {
      expect(repeatItem.mayDelegate).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Open player: Garden' }));
    }
    const button = screen.getByRole('button', { name: 'Repeat this' });
    for (const mode of [repeatItem.enable, repeatItem.disable]) {
      fireEvent.click(button);
      expect(controller.getSnapshot().config.repeat).toBe(mode);
      expect(button).toHaveAttribute('aria-pressed', String(mode === repeatItem.enable));
    }
  });
}

it('restores the spoken speed after music and keeps the music queue editable', () => {
  const controller = createLocalSessionController({ clientId: 'feed-rate' });
  const start = kind => {
    controller.queue.playNow({ contentId: 'audio:' + kind, format: 'audio', title: kind, terms: { kind } }, { clearRest: true });
    controller.onPlayerStateChange('playing', 'audio:' + kind);
  };
  start('podcast');
  render(<MantineProvider>
    <LocalSessionContext.Provider value={{ controller }}>
      <FeedPlayerProvider><Controls id="feed.mini" /></FeedPlayerProvider>
    </LocalSessionContext.Provider>
  </MantineProvider>);
  fireEvent.click(screen.getByRole('button', { name: /Playback speed/ }));
  const preferred = controller.getSnapshot().config.playbackRate;
  expect(preferred).toBeGreaterThan(1);
  act(() => start('music'));
  expect(screen.queryByRole('button', { name: /Playback speed/ })).toBeNull();
  expect(controller.getSnapshot().config.playbackRate).toBe(1);
  fireEvent.click(screen.getByRole('button', { name: 'Open player: music' }));
  expect(screen.queryByRole('group', { name: 'Playback speed' })).toBeNull();
  expect(screen.queryByText('Manage queue')).toBeNull();
  act(() => controller.queue.add({ contentId: 'audio:next', title: 'Next song' }));
  fireEvent.click(screen.getByText('Manage queue'));
  fireEvent.click(screen.getByRole('button', { name: 'More for item 2, Next song' }));
  fireEvent.click(screen.getByRole('menuitem', { name: /Remove from queue/ }));
  expect(controller.getSnapshot().queue.items).toHaveLength(1);
  act(() => start('audiobook'));
  expect(screen.getByRole('group', { name: 'Playback speed' })).toBeVisible();
  expect(controller.getSnapshot().config.playbackRate).toBe(preferred);
  fireEvent.click(screen.getByRole('button', { name: '1x' }));
});
