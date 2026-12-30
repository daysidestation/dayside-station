import { describe, it, expect } from 'vitest';
import { ART_SHAPES, artShapeOf, artUrlOf } from './artShape.js';

describe('artShapeOf', () => {
  it.each(ART_SHAPES)('reads the server\'s %s', (shape) => {
    expect(artShapeOf({ type: 'movie', art: { url: '/a', shape } })).toBe(shape);
  });
  it('draws a vertical picture in the tall frame', () => {
    expect(artShapeOf({ type: 'clip', art: { url: '/a', shape: 'vertical' } })).toBe('tall');
  });
  it('is null when the server sent none, or a word it does not know: never a guess by type', () => {
    expect(artShapeOf({ type: 'movie', thumbnail: '/a' })).toBeNull();
    expect(artShapeOf({ type: 'album', art: { url: '/a', shape: null } })).toBeNull();
    expect(artShapeOf({ art: { shape: 'poster' } })).toBeNull();
    expect(artShapeOf(null)).toBeNull();
  });
});

describe('artUrlOf', () => {
  it('is the item\'s thumbnail, else its art\'s address, else null', () => {
    expect(artUrlOf({ thumbnail: '/a', art: { url: '/b' } })).toBe('/a');
    expect(artUrlOf({ art: { url: '/b' } })).toBe('/b');
    expect(artUrlOf({ art: { url: null } })).toBeNull();
    expect(artUrlOf(null)).toBeNull();
  });
});
