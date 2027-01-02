import { suggestTitle } from './deliver.js';

const ENOUGH = 1280;

/** Small enough to read the words in it, which is quicker to send and to read. */
async function smaller(data) {
  const image = new Image();
  image.src = data;
  await image.decode();
  const fit = ENOUGH / Math.max(image.naturalWidth, image.naturalHeight);
  if (fit >= 1) return data;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.naturalWidth * fit);
  canvas.height = Math.round(image.naturalHeight * fit);
  const brush = canvas.getContext('2d');
  brush.fillStyle = '#fff';
  brush.fillRect(0, 0, canvas.width, canvas.height);
  brush.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', .85);
}

/** A headline that the station read in the picture, or null when it has none in `patience` milliseconds. */
export async function readPictureTitle(data, patience = 8000, signal) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), patience);
  const late = new Promise(done => { stop.signal.addEventListener('abort', () => done(null)); });
  try { return await Promise.race([smaller(data).catch(() => data).then(small => signal?.aborted ? null : suggestTitle(small, stop.signal)), late]); }
  catch { return null; } finally { clearTimeout(timer); }
}

/** `an attached image` and `IMG_1234.jpg` say nothing about what is in it. */
export const saysNothing = words => !/\s/.test(words) || /^(an? |the |your |this )?(\w+ed |inline |new |user )?(image|picture|photo|photograph|screenshot|attachment|gif|media)( attachment| message| preview)?\.?$/i.test(words);
