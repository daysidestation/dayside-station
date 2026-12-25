/** Words on the demo's drawn pictures come from a font in the repo, never from the machine. */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GlobalFonts } from '@napi-rs/canvas';
import { expect, it } from 'vitest';
import { drawCover } from '../../../tools/config/demo/courseCovers.mjs';
import { TEXT, TITLE, useFont } from '../../../tools/config/demo/lettering.mjs';

const TOOLS = fileURLToPath(new URL('../../../tools/config/', import.meta.url));

it('writes different words with the same letters differently', () => {
  // Without a font every letter is the same empty box, so these two would be one picture.
  const [one, other, again] = ['Listen', 'Silent', 'Listen'].map((title) => drawCover({ title, posterColor: '#2f6f8f' }));
  expect(one.equals(other)).toBe(false);
  expect(one.equals(again)).toBe(true);
});

it('has its fonts registered, and stops when one is missing', () => {
  const families = GlobalFonts.families.map(({ family }) => family);
  for (const font of [TEXT, TITLE]) expect(families).toContain(JSON.parse(font));
  expect(() => useFont('NoSuchFont.ttf', 'Nothing')).toThrow('NoSuchFont.ttf could not be read');
});

it('uses those fonts in every demo file that writes words on a picture', () => {
  const writers = fs.readdirSync(TOOLS, { recursive: true }).filter((name) => name.endsWith('.mjs'))
    .map((name) => [name, fs.readFileSync(TOOLS + name, 'utf8')]).filter(([, code]) => /\b(fill|stroke)Text\(/.test(code));
  expect(writers.map(([name]) => name).sort()).toEqual(['demo-cameras.mjs', 'demo/albumCovers.mjs', 'demo/courseCovers.mjs', 'demo/pianoClips.mjs']);
  for (const [name, code] of writers) {
    const fonts = [...code.matchAll(/\.font = (.*);/g)].map(([, value]) => value);
    expect(fonts.length, name).toBeGreaterThan(0);
    for (const font of fonts) expect(font, name).toMatch(/\$\{(TEXT|TITLE)\}/);
  }
});
