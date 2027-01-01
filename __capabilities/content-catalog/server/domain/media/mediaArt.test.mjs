import { describe, expect, it } from 'vitest';
import { artOf, withArt } from './mediaArt.mjs';

describe('a picture that has to be seen whole', () => {
  const box = { type: 'game', thumbnail: '/box.png', metadata: { thumbRatio: 0.72 } };

  it('says so for a game box, whatever its shape', () => {
    expect(artOf(box)).toEqual({ url: '/box.png', shape: 'landscape', fit: 'whole' });
  });

  it('keeps saying so on a row that already has its art', () => {
    expect(withArt({ ...box, art: { shape: 'tall' } }).art).toEqual({ url: '/box.png', shape: 'tall', fit: 'whole' });
  });

  it('says nothing of a poster or a cover, which fill their frames', () => {
    expect(artOf({ type: 'movie', thumbnail: '/poster.jpg' })).toEqual({ url: '/poster.jpg', shape: 'tall' });
    expect(withArt({ type: 'album', thumbnail: '/cover.jpg' }).art).not.toHaveProperty('fit');
  });
});
