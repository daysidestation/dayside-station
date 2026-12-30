import { describe, expect, it } from 'vitest';
import { kindOf } from './moveProgress.js';
import { AUDIO_SOURCES } from '../../../../../__capabilities/content-catalog/browser/source-media.mjs';

// The move card's glyph: unchanged when the audio source list moved to content-catalog.
describe('kindOf', () => {
  it('takes a declared media type first', () => {
    expect(kindOf({ mediaType: 'audio', contentId: 'source-v:1' })).toBe('audio');
    expect(kindOf({ item: { format: 'Podcast' }, contentId: 'source-v:1' })).toBe('audio');
    expect(kindOf({ item: { mediaType: 'video' }, contentId: `${AUDIO_SOURCES[0]}:1` })).toBe('video');
  });
  it('a game is a game, by its format, its type or its id alone', () => {
    expect(kindOf({ contentId: 'retroarch:gb/sample-usa' })).toBe('game');
    expect(kindOf({ item: { contentId: 'arcade:gb/sample' } })).toBe('game');
    expect(kindOf({ contentId: 'arcade:menu' })).toBe('video');
    expect(kindOf({ item: { format: 'game' }, contentId: 'source-v:1' })).toBe('game');
    expect(kindOf({ item: { type: 'game' }, contentId: 'source-v:1' })).toBe('game');
  });
  it('falls back to the content source, the seven audio sources', () => {
    expect(AUDIO_SOURCES).toHaveLength(7);
    for (const source of AUDIO_SOURCES) {
      expect(kindOf({ contentId: `${source}:1` })).toBe('audio');
      expect(kindOf({ contentId: `${source.toUpperCase()}:1` })).toBe('audio');
    }
    expect(kindOf({ contentId: 'source-v:1' })).toBe('video');
    expect(kindOf({ contentId: `${AUDIO_SOURCES[0]}x:1` })).toBe('video');
    expect(kindOf({})).toBe('video');
  });
});
