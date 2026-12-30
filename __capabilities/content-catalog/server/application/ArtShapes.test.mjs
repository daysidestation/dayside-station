import { describe, it, expect, vi } from 'vitest';
import { ArtShapes, plainArtShapes } from './ArtShapes.mjs';

const settle = () => new Promise((resolve) => setImmediate(resolve));
const sizes = { '/square.png': { width: 500, height: 500 }, '/tall.png': { width: 400, height: 600 }, '/wide.png': { width: 1600, height: 900 } };
const build = (extra = {}) => {
  const measure = vi.fn(async (url) => sizes[url] ?? null);
  return { measure, shapes: new ArtShapes({ measure, logger: {}, ...extra }) };
};

describe('ArtShapes', () => {
  it('answers null at once for a picture it has not measured, and its shape from then on', async () => {
    const { shapes, measure } = build();
    const program = { id: 'program:a', type: 'program', thumbnail: '/square.png' };
    expect(shapes.artOf(program)).toEqual({ url: '/square.png', shape: null });
    await settle();
    expect(shapes.artOf(program)).toEqual({ url: '/square.png', shape: 'square' });
    expect(measure).toHaveBeenCalledTimes(1);
  });

  it('an item with no picture has no shape, whatever its type', () => {
    expect(plainArtShapes.artOf({ type: 'movie', thumbnail: null })).toEqual({ url: null, shape: null });
    expect(plainArtShapes.artOf(null)).toEqual({ url: null, shape: null });
  });

  it('takes the known size first, then the measured one, then what the source states', async () => {
    const { shapes, measure } = build();
    expect(shapes.artOf({ thumbnail: '/x', metadata: { width: 10, height: 20, artShape: 'square' } }).shape).toBe('vertical');
    expect(measure).not.toHaveBeenCalled();
    const book = { thumbnail: '/tall.png', metadata: { artShape: 'square' } };
    expect(shapes.artOf(book).shape).toBe('square');
    await settle();
    expect(shapes.artOf(book).shape).toBe('tall');
  });

  it('a search trusts what the source states and asks for no picture it need not', async () => {
    const { shapes, measure } = build();
    expect(shapes.artOf({ thumbnail: '/tall.png', metadata: { artShape: 'square' } }, { trustStated: true }).shape).toBe('square');
    await settle();
    expect(measure).not.toHaveBeenCalled();
  });

  it('withArt keeps a row\'s own shape only while it is about the same picture', async () => {
    const { shapes } = build();
    expect(shapes.withArt({ id: 1, thumbnail: '/a', art: { url: '/a', shape: 'tall' } })).toEqual({ id: 1, thumbnail: '/a', art: { url: '/a', shape: 'tall' } });
    expect(shapes.withArt({ thumbnail: '/b', art: { url: '/a', shape: 'tall' } }).art).toEqual({ url: '/b', shape: null });
    expect(shapes.withArt({ thumbnail: '/b', art: { url: '/b', shape: 'poster' } }).art.shape).toBeNull();
  });

  it('a picture that cannot be measured stays null, never fails the answer, and is not asked for again at once', async () => {
    let now = 0;
    const measure = vi.fn(async () => { throw new Error('refused'); });
    const shapes = new ArtShapes({ measure, clock: { now: () => now }, logger: {} });
    expect(shapes.shapeOf('/gone')).toBeNull();
    await settle();
    expect(shapes.shapeOf('/gone')).toBeNull();
    await settle();
    expect(measure).toHaveBeenCalledTimes(1);
    now = 60 * 60 * 1000;
    shapes.shapeOf('/gone');
    expect(measure).toHaveBeenCalledTimes(2);
  });

  it('measures two at a time and drops what does not fit in the line', async () => {
    const open = [];
    const measure = vi.fn(() => new Promise((resolve) => open.push(resolve)));
    const shapes = new ArtShapes({ measure, maxWaiting: 3, logger: {} });
    for (let i = 0; i < 10; i += 1) shapes.shapeOf(`/p${i}`);
    expect(measure).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 5; i += 1) { open[i]({ width: 1, height: 1 }); await settle(); }
    expect(measure).toHaveBeenCalledTimes(5);
  });

  it('keeps what it measured in the store it is given', async () => {
    const kept = new Map();
    const store = { get: (url) => kept.get(url), set: (url, shape) => kept.set(url, shape) };
    const { shapes } = build({ store });
    shapes.shapeOf('/wide.png');
    await settle();
    expect(kept.get('/wide.png')).toBe('landscape');
    const later = build({ store });
    expect(later.shapes.shapeOf('/wide.png')).toBe('landscape');
    expect(later.measure).not.toHaveBeenCalled();
  });
});
