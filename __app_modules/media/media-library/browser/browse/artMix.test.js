// What a set of covers shown together is made of, worked out once.
import { describe, it, expect } from 'vitest';
import { artMix, frameShapeOf } from './artMix.js';

const of = (shape, n = 1) => Array.from({ length: n }, (_, i) => ({ id: `${shape}${i}`, art: { url: `/${shape}-${i}.jpg`, shape } }));
const bare = { id: 'bare', art: { url: null, shape: null } };

describe('artMix', () => {
  it('none: no item, or no item with a picture', () => {
    expect(artMix([])).toEqual({ mix: 'none', shape: null, shapes: [], missing: 0 });
    expect(artMix(null)).toEqual({ mix: 'none', shape: null, shapes: [], missing: 0 });
    expect(artMix([bare, bare, null])).toEqual({ mix: 'none', shape: null, shapes: [], missing: 3 });
  });

  it('uniform: one shape, also when some have no picture', () => {
    expect(artMix([...of('tall', 3), bare])).toEqual({ mix: 'uniform', shape: 'tall', shapes: ['tall'], missing: 1 });
  });

  it('mixed: names the commonest shape and lists each one', () => {
    expect(artMix([...of('square'), ...of('tall', 4)])).toEqual({ mix: 'mixed', shape: 'tall', shapes: ['square', 'tall'], missing: 0 });
  });

  it('a tie goes to the shape that comes first in the list', () => {
    expect(artMix([...of('landscape'), ...of('tall')]).shape).toBe('landscape');
    expect(artMix([...of('tall'), ...of('landscape')]).shape).toBe('tall');
    expect(artMix([...of('square'), ...of('tall', 2), ...of('square')]).shape).toBe('square');
  });

  it('reads a bare thumbnail as a picture, and a shape nobody said as square', () => {
    expect(artMix([{ id: 'a', thumbnail: '/a.jpg' }])).toEqual({ mix: 'uniform', shape: 'square', shapes: ['square'], missing: 0 });
    expect(artMix([{ id: 'a', thumbnail: '/a.jpg', art: { shape: 'vertical' } }]).shape).toBe('tall');
  });
});

describe('frameShapeOf', () => {
  it('a uniform set takes its own shape; a mixed one and one with no picture take the square', () => {
    expect(frameShapeOf(artMix(of('tall', 2)))).toBe('tall');
    expect(frameShapeOf(artMix([...of('tall', 2), ...of('landscape')]))).toBe('square');
    expect(frameShapeOf(artMix([]))).toBe('square');
  });
});
