/**
 * The fonts for words in drawn pictures. The demo container has no fonts of its
 * own, and a picture drawn without one shows a row of empty boxes.
 */
import { fileURLToPath } from 'node:url';
import { GlobalFonts } from '@napi-rs/canvas';

export function useFont(file, family) {
  if (!GlobalFonts.registerFromPath(fileURLToPath(new URL(`../../../__backend/assets/fonts/roboto-condensed/${file}`, import.meta.url)), family)) {
    throw new Error(`The font ${file} could not be read, so nothing can be written on the demo's pictures.`);
  }
  return `"${family}"`;
}

export const TEXT = useFont('RobotoCondensed-Regular.ttf', 'Demo Text');
export const TITLE = useFont('RobotoCondensed-SemiBold.ttf', 'Demo Title');
