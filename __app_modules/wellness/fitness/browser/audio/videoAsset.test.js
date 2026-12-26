import { describe, it, expect } from 'vitest';
import { videoAssetOf } from './videoAsset.js';

describe('videoAssetOf', () => {
  it('a Plex episode: plex:<id>, trimmed by the episode then the show', () => {
    expect(videoAssetOf({ contentId: 'plex:334', grandparentId: '111' })).toEqual({ assetId: 'plex:334', contentSelectors: ['plex:334', 'plex:show:111'], trimSelector: 'plex:show:111', label: null });
    expect(videoAssetOf({ plex: 335 })).toEqual({ assetId: 'plex:335', contentSelectors: ['plex:335'], trimSelector: 'plex:335', label: null });
  });
  it('is named by its show, or by its own title when it has no show', () => {
    expect(videoAssetOf({ plex: 1, grandparentId: 9, grandparentTitle: 'Insanity', title: 'Cardio Power' }).label).toBe('Insanity');
    expect(videoAssetOf({ plex: 1, title: 'One Off', grandparentTitle: 'Ignored' }).label).toBe('One Off');
  });
  it('the in-player volume control moves the show\'s trim (the old per-show level), else the episode\'s; nothing for an unknown item', () => {
    expect(videoAssetOf({ contentId: 'plex:602095', grandparentId: 11039 }).trimSelector).toBe('plex:show:11039');
    expect(videoAssetOf({ contentId: 'plex:9' }).trimSelector).toBe('plex:9');
    expect(videoAssetOf(null).trimSelector).toBeNull();
  });
  it('anything the fitness player shows is Video, whatever its source', () => {
    expect(videoAssetOf({ contentId: 'files:clip.mp4' }).assetId).toBe('plex:files:clip.mp4');
    expect(videoAssetOf(null).assetId).toBe('plex:unknown');
  });
});
