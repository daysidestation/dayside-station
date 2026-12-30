import { describe, it, expect } from 'vitest';
import { ART_SHAPES, artShapeOf, ratioFor } from './artShape.js';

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

describe('ratioFor', () => {
  it.each([['landscape', '16 / 9'], ['square', '1 / 1'], ['tall', '2 / 3']])('%s is %s', (shape, ratio) => {
    expect(ratioFor(shape)).toBe(ratio);
  });
  it('gives the neutral frame when no shape is known', () => {
    expect(ratioFor(null)).toBe('1 / 1');
    expect(ratioFor('poster')).toBe('1 / 1');
  });
});
