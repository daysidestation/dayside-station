import { describe, it, expect } from 'vitest';
import { MediaDescriber, plainMediaDescriber } from './MediaDescriber.mjs';
import { ArtShapes } from './ArtShapes.mjs';

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('MediaDescriber: the shape of a picture no kind can tell', () => {
  it.each(['program', 'query'])('a %s takes its picture\'s own shape, and none until it is measured', async (type) => {
    const describer = new MediaDescriber({ artShapes: new ArtShapes({ measure: async () => ({ width: 1600, height: 900 }) }) });
    const item = { id: `${type}:sample`, thumbnail: '/a', metadata: { type } };
    expect(describer.describe(item).art).toEqual({ url: '/a', shape: null });
    await settle();
    expect(describer.describe(item).art).toEqual({ url: '/a', shape: 'landscape' });
  });

  it('a kind with a usual shape keeps it, unmeasured', () => {
    const describer = new MediaDescriber({ artShapes: new ArtShapes({ measure: async () => { throw new Error('asked'); } }) });
    expect(describer.describe({ thumbnail: '/a', metadata: { defaultKind: 'film' } }).art).toEqual({ url: '/a', shape: 'tall' });
  });

  it('with no measurer it answers the default shapes', () => {
    expect(plainMediaDescriber.describe({ thumbnail: '/a', metadata: { type: 'program' } }).art.shape).toBe('square');
  });
});
