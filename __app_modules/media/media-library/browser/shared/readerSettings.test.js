// @vitest-environment node
// Text grows with the reader's own size, on every page: no style of the Library sets it in pixels.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { wordsOfReason } from '../cast/castCopy.js';

const BROWSER = join(dirname(fileURLToPath(import.meta.url)), '..');
// Linked packages are not ours. The filter editor, the TV's menu and the screen's surround have sizes of their own.
const OTHER = /^(?:node_modules|content-filter|menu|surround|provenance|admin)\//;
const styles = readdirSync(BROWSER, { recursive: true }).filter((name) => name.endsWith('.scss') && !OTHER.test(name));

describe('reader settings', () => {
  it('finds the styles', () => expect(styles.length).toBeGreaterThan(10));

  it.each(styles)('%s sets no text in pixels', (name) => {
    const lines = readFileSync(join(BROWSER, name), 'utf8').split('\n');
    expect(lines.filter((line) => /font-size: *[\d.]+px|font: [^;/]*\d+px/.test(line))).toEqual([]);
  });
});

describe('why this device could not', () => {
  it('says words, never a code', () => {
    expect(wordsOfReason('EMPTY_COLLECTION')).toBe('There is nothing in it to play.');
    expect(wordsOfReason('ITEM_ACTION_REFUSED')).toBeNull();
    expect(wordsOfReason('The file is missing')).toBe('The file is missing');
    expect(wordsOfReason(undefined)).toBeNull();
  });
});
