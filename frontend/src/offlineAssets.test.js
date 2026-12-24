import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const at = path => new URL('../' + path, import.meta.url);
const page = readFileSync(at('index.html'), 'utf8');
const css = readFileSync(at('public/fonts/ui/ui.css'), 'utf8');

// A screen in the house has to draw itself with no internet.
it('the page loads nothing from outside Station', () => {
  const loaded = [...page.matchAll(/<(?:link|script|img|iframe)\b[^>]*(?:href|src)=["']([^"']+)/g)].map(m => m[1]);
  expect(loaded.length).toBeGreaterThan(0);
  expect(loaded.filter(url => /^(?:https?:)?\/\//.test(url))).toEqual([]);
  expect(page).not.toMatch(/url\(\s*["']?(?:https?:)?\/\//);
});

it('every face of the interface font is bundled', () => {
  const files = [...css.matchAll(/url\(([^)]+)\)/g)].map(m => m[1]);
  expect(files.length).toBeGreaterThan(40);
  for (const file of files) {
    expect(file).toMatch(/^\/fonts\/ui\//);
    expect(existsSync(at('public' + file)), file).toBe(true);
  }
  for (const family of ['Roboto Condensed', 'Inter', 'IBM Plex Sans', 'JetBrains Mono', 'Cormorant Garamond', 'Gabarito']) expect(css).toContain(`'${family}'`);
});
