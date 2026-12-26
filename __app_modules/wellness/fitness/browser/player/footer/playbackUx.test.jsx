import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { clip, requirements } from '../../../../../../tests/_lib/playback-ux/contract.mjs';
import FitnessPlayerFooterSeekThumbnails from './FitnessPlayerFooterSeekThumbnails.jsx';

it('fulfills workout seeking through the thumbnail timeline, keeping zoom separate', () => {
  const snapshot = clip();
  const required = requirements('fitness.workout', 'local', snapshot);
  expect(required.seek.via).toBe('thumbnailTimeline');
  const seek = vi.fn();
  const playerRef = { current: { seek } };
  const view = disabled => <FitnessPlayerFooterSeekThumbnails
    currentTime={1} duration={120} playerRef={playerRef}
    currentItem={snapshot.currentItem} disabled={disabled} />;
  const { rerender } = render(view(false));
  const marker = () => screen.getAllByRole('button', { name: /Seek marker/ })[2];
  const seconds = Number(marker().getAttribute('data-range-start'));
  expect(seconds).toBeGreaterThan(0);
  fireEvent.pointerDown(marker(), { button: 0 });
  expect(seek).toHaveBeenCalledWith(seconds);
  fireEvent(marker(), new MouseEvent('pointerdown', { bubbles: true, button: 2 }));
  expect(seek).toHaveBeenCalledTimes(1);
  rerender(view(true));
  fireEvent.pointerDown(marker(), { button: 0 });
  expect(seek).toHaveBeenCalledTimes(1);
});
