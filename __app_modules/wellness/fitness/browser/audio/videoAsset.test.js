import { describe, it, expect } from 'vitest';
import { videoAssetOf } from './videoAsset.js';

describe('videoAssetOf', () => {
  it('a Plex episode: plex:<id>, trimmed by the episode then the show', () => {
    expect(videoAssetOf({ contentId: 'plex:334', grandparentId: '111' })).toEqual({ assetId: 'plex:334', contentSelectors: ['plex:334', 'plex:show:111'] });
    expect(videoAssetOf({ plex: 335 })).toEqual({ assetId: 'plex:335', contentSelectors: ['plex:335'] });
  });
  it('anything the fitness player shows is Video, whatever its source', () => {
    expect(videoAssetOf({ contentId: 'files:clip.mp4' }).assetId).toBe('plex:files:clip.mp4');
    expect(videoAssetOf(null).assetId).toBe('plex:unknown');
  });
});
