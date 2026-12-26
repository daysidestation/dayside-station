import { describe, expect, it } from 'vitest';
import { createCanvas, loadImage } from 'canvas';
import { renderPageRendition } from './pageRendition.mjs';

function fixture(width, height, type = 'image/png') {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#c00';
  ctx.fillRect(0, 0, width / 2, height / 2);
  return type === 'image/jpeg' ? canvas.toBuffer('image/jpeg', { quality: 0.95 }) : canvas.toBuffer('image/png');
}

const isJpeg = (buffer) => buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;

describe('renderPageRendition', () => {
  it('scales a page down to the width, keeping its proportions, as a JPEG', async () => {
    const out = await renderPageRendition(fixture(3200, 4810), 1200);
    expect(isJpeg(out)).toBe(true);
    const image = await loadImage(out);
    expect(image.width).toBe(1200);
    expect(image.height).toBe(Math.round(4810 * 1200 / 3200));
  });

  it('never enlarges a page narrower than the width', async () => {
    const out = await renderPageRendition(fixture(600, 900, 'image/jpeg'), 1200);
    expect(isJpeg(out)).toBe(true);
    const image = await loadImage(out);
    expect([image.width, image.height]).toEqual([600, 900]);
  });

  it('rejects bytes that are not an image, and a bad width', async () => {
    await expect(renderPageRendition(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 800)).rejects.toThrow();
    await expect(renderPageRendition(Buffer.alloc(0), 800)).rejects.toThrow();
    await expect(renderPageRendition(fixture(10, 10), 0)).rejects.toThrow(/width/);
  });
});
