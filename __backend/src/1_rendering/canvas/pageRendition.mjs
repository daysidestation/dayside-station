/**
 * Page Rendition
 * @module 1_rendering/canvas/pageRendition
 *
 * One page image scaled down to a width, as a JPEG.
 */

import { createCanvas, loadImage } from 'canvas';

/**
 * Scale a page image to a width, keeping its proportions. A page narrower than
 * the width keeps its own size: a rendition never enlarges.
 *
 * @param {Buffer} imageBuffer - The page (PNG/JPEG).
 * @param {number} width - Target width in pixels.
 * @param {Object} [options]
 * @param {number} [options.quality=0.82] - JPEG quality (0-1)
 * @returns {Promise<Buffer>} JPEG buffer
 */
export async function renderPageRendition(imageBuffer, width, options = {}) {
  if (!Number.isInteger(width) || width < 1) throw new Error('renderPageRendition requires a positive width');
  if (!imageBuffer || imageBuffer.length === 0) throw new Error('renderPageRendition requires an image buffer');

  const image = await loadImage(imageBuffer);
  const scale = Math.min(1, width / image.width);
  const outWidth = Math.max(1, Math.round(image.width * scale));
  const outHeight = Math.max(1, Math.round(image.height * scale));

  const canvas = createCanvas(outWidth, outHeight);
  const ctx = canvas.getContext('2d');
  // JPEG has no transparency: a page with an alpha channel sits on white paper.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, outWidth, outHeight);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // 'best' takes about a second for a scanned page, and nothing else runs in that time. 'good' takes a fifth of it.
  ctx.patternQuality = 'good';
  ctx.quality = 'good';
  ctx.drawImage(image, 0, 0, outWidth, outHeight);

  return canvas.toBuffer('image/jpeg', { quality: options.quality ?? 0.82 });
}
