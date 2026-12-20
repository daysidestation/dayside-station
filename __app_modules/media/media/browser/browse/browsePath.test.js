import { describe, expect, it } from 'vitest';
import { canonicalBrowsePath } from './browsePath.js';

describe('canonicalBrowsePath', () => {
  it('maps legacy readalong audio folders to the readalong catalog', () => {
    expect(canonicalBrowsePath('files/audio/readalong/poetry/after-prayer'))
      .toBe('readalong/poetry/after-prayer');
  });

  it('maps legacy readalong video folders and strips an item extension', () => {
    expect(canonicalBrowsePath('/files/video/readalong/talks/ldsgc/12.mp4/'))
      .toBe('readalong/talks/ldsgc/12');
  });

  it('leaves ordinary filesystem paths alone', () => {
    expect(canonicalBrowsePath('files/audio/music/album')).toBe('files/audio/music/album');
  });
});
