// @vitest-environment dayside-dom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { withDisplay } from './SessionStatePublisher.jsx';
import { setPlaybackFit, offerPlaybackFullscreen } from '../../../playback/browser/playback-fit.mjs';
import { drawPicture } from '../../../playback/browser/player/lib/playbackPicture.js';
import { resetPlaybackFit } from '../../../playback/browser/player/lib/playbackFit.js';
import { resetPlaybackFullscreen } from '../../../playback/browser/player/lib/playbackFullscreen.js';

const snap = () => ({ state: 'playing', config: { shuffle: false, repeat: 'off', shader: null, volume: 50 } });

describe('withDisplay', () => {
  beforeEach(() => { localStorage.clear(); resetPlaybackFit(); resetPlaybackFullscreen(); });

  it('adds the screen fit, and no fullscreen while no app offers one', () => {
    setPlaybackFit('zoom');
    expect(withDisplay(snap()).config).toEqual({ shuffle: false, repeat: 'off', shader: null, volume: 50, fit: 'zoom' });
  });

  it('adds the part of the film that is shown, only while one is drawn', () => {
    vi.stubGlobal('CSS', { supports: () => true });
    const end = drawPicture('plex:1');
    expect(withDisplay(snap()).config.picture).toEqual({ zoom: 1, x: 0.5, y: 0.5 });
    end();
    expect(withDisplay(snap()).config).not.toHaveProperty('picture');
    vi.unstubAllGlobals();
  });

  it('adds fullscreen while the screen app offers it', () => {
    offerPlaybackFullscreen(true, () => {});
    expect(withDisplay(snap()).config.fullscreen).toBe(true);
  });

  it('leaves a snapshot without config alone', () => {
    expect(withDisplay(null)).toBeNull();
    expect(withDisplay({ state: 'idle' })).toEqual({ state: 'idle' });
  });
});
