// SinglePlayer hands a content renderer the Player's onMediaRef.
//
// AudioPlayer/VideoPlayer always got it; content formats (readalong,
// singalong) only got onRegisterMediaAccess, so the Player never knew which
// item their node played and the session bridge reported nothing for them.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SinglePlayer } from './SinglePlayer.jsx';
import { fetchMediaInfo } from '../lib/api.js';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';

const seen = [];
vi.mock('../lib/api.js', () => ({ fetchMediaInfo: vi.fn() }));
vi.mock('../renderers/ReadalongScroller.jsx', () => ({
  ReadalongScroller: (props) => { seen.push(props); return <output data-testid="readalong" />; },
}));

vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({ ...await original(), DaysideAPI: vi.fn(async () => ({})) }));

describe('SinglePlayer content renderer wiring', () => {
  // What one test says is in a queue is not there for the next.
  beforeEach(() => { DaysideAPI.mockResolvedValue({}); });
  it('draws a photo sent by itself from its queue row, since /play has no picture for one', async () => {
    fetchMediaInfo.mockResolvedValue({ id: 'immich:one', title: 'One', format: 'image', mediaType: 'image' });
    DaysideAPI.mockResolvedValue({ items: [{ id: 'immich:one', contentId: 'immich:one', format: 'image', mediaType: 'image', mediaUrl: '/one.jpg' }] });
    const { container } = render(<SinglePlayer contentId="immich:one" clear={vi.fn()} advance={vi.fn()} />);
    await vi.waitFor(() => expect(container.querySelector('img[src="/one.jpg"]')).toBeTruthy());
  });
  it('says in words that it cannot show an item, and never prints its data', async () => {
    fetchMediaInfo.mockResolvedValue({ id: 'files:minuet.mxl', title: 'Minuet', format: 'notation', mediaType: 'notation', mediaUrl: '/api/v1/x' });
    const { container } = render(<SinglePlayer contentId="files:minuet.mxl" clear={vi.fn()} advance={vi.fn()} />);
    expect(await screen.findByText('Minuet')).toBeTruthy();
    expect(container.textContent).toContain('can’t show');
    expect(container.textContent).not.toContain('mediaUrl');
  });
  it('says it cannot show a game, and never hands one to the video player', async () => {
    fetchMediaInfo.mockResolvedValue({ id: 'retroarch:gb/sample-usa', title: 'Sample', format: 'game' });
    const { container } = render(<SinglePlayer contentId="retroarch:gb/sample-usa" clear={vi.fn()} advance={vi.fn()} />);
    expect(await screen.findByText('Sample')).toBeTruthy();
    expect(container.textContent).toContain('can’t show');
    expect(container.querySelector('video, dash-video, .video-player')).toBeNull();
  });
  it('passes onMediaRef to a readalong renderer', async () => {
    fetchMediaInfo.mockResolvedValue({
      id: 'readalong:scripture/ot/nirv/21809', title: 'Daniel 3', format: 'readalong',
      mediaType: 'audio', mediaUrl: '/api/v1/stream/readalong/scripture/ot/nirv/21809',
    });
    const onMediaRef = vi.fn();
    const onRegisterMediaAccess = vi.fn();
    render(
      <SinglePlayer
        contentId="readalong:scripture/ot/nirv/21809"
        onMediaRef={onMediaRef}
        onRegisterMediaAccess={onRegisterMediaAccess}
        clear={vi.fn()}
        advance={vi.fn()}
      />,
    );
    await screen.findByTestId('readalong');
    expect(seen.at(-1).onMediaRef).toBe(onMediaRef);
    expect(seen.at(-1).onRegisterMediaAccess).toBe(onRegisterMediaAccess);
  });
});
