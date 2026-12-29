import { describe, it, expect, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

const seen = [];
vi.mock('../../../../../__app_modules/media/media-library/browser/playback.mjs', () => ({ default: (props) => { seen.push(props); return <div data-testid="player" />; } }));
const { previewStore } = await import('../../../../../__app_modules/media/media-library/browser/content-filter/adminWorkspace.mjs');
const { SegmentPlayer } = await import('./SegmentPlayer.jsx');
const { REVIEW_QUALITY } = await import('../ContentFilter/ReviewPlayer.jsx');

describe('SegmentPlayer', () => {
  it('mounts the preview Player capped, without resume, and stops a cut on unmount', async () => {
    const stop = vi.spyOn(previewStore, 'stopSpan');
    render(<SegmentPlayer contentId="plex:457910" />);
    await screen.findByTestId('player');
    const p = seen.at(-1);
    expect(p.play).toEqual({ contentId: 'plex:457910', resume: false });
    expect(p).toMatchObject({ playerType: 'preview', auxiliary: true, ignoreKeys: true, maxResolution: REVIEW_QUALITY.maxResolution, maxVideoBitrate: REVIEW_QUALITY.maxVideoBitrate });
    cleanup();
    expect(stop).toHaveBeenCalled();
  });
});
