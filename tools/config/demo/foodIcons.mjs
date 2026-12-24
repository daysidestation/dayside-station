/**
 * The small pictures beside foods in Health. Each is one of the SVG drawings in
 * content/health/icons; the app reads PNG files, so they are drawn as those into
 * the media folder, and listed in the app's icon manifest by their file names.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import YAML from 'yaml';
import { contentFiles, readContent } from './content.mjs';
import { writeWhole } from './wholeFile.mjs';

const FOLDER = 'img/nutrition/icons';
const MANIFEST = 'household/apps/health/icon-manifest.yml';
const SIZE = 192;

const DRAWINGS = contentFiles('health/icons', '.svg').map((file) => ({ slug: path.basename(file, '.svg'), file }));

async function toPng(file) {
  const canvas = createCanvas(SIZE, SIZE);
  canvas.getContext('2d').drawImage(await loadImage(fs.readFileSync(file)), 0, 0, SIZE, SIZE);
  return canvas.toBuffer('image/png');
}

/** Draws the icons that are missing. A manifest that is already there is the household's own and stays. */
export async function seedFoodIcons({ dataDir, mediaDir, dryRun = false }) {
  if (!mediaDir) return 0;
  if (dryRun) return DRAWINGS.length;
  for (const { slug, file } of DRAWINGS) {
    const picture = path.join(mediaDir, FOLDER, `${slug}.png`);
    if (!fs.existsSync(picture)) writeWhole(picture, await toPng(file));
  }
  const manifest = path.join(dataDir, MANIFEST);
  if (!fs.existsSync(manifest)) {
    writeWhole(manifest, YAML.stringify({
      icons: Object.fromEntries(DRAWINGS.map(({ slug }) => [slug, { path: `${FOLDER}/${slug}.png` }])),
      foodNames: Object.fromEntries(Object.entries(readContent('health/foods')).map(([name, { icon }]) => [name, icon])),
    }));
  }
  return DRAWINGS.length;
}
