// What a device does is worked out and worded in one place (`statusIn`). This fails when another file starts to.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// The last says why a device's controls wait, which is another question.
const OWNERS = ['fleet/deviceStatus.js', 'shell/stateCopy.js', 'fleet/deviceDisplay.js'];
const files = readdirSync(ROOT, { recursive: true }).map(String)
  .filter((file) => !file.includes('node_modules') && /\.(jsx?|mjs)$/.test(file) && !/\.test\.|\.fixture\./.test(file) && !OWNERS.includes(file));
const code = (file) => readFileSync(join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

// A state in words, as a string or as text on the page.
const WORDS = /['"`>]\s*(Out of date|Offline|Online|Asleep|Not reporting|Not sure|Not heard from|Unreachable|Not reachable|Last seen|Last heard)\b[^=\n]{0,24}['"`<]/g;
// Words, or a piece of the page, drawn straight from a report's own flags.
const FLAGS = /\b(offline|isStale)\s*\)?\s*(&&|\?)\s*\(?\s*(<|['"`](?=[A-Z]))/g;

export const strays = (text) => [...text.matchAll(WORDS), ...text.matchAll(FLAGS)].map(([found]) => found.trim());

describe('what a device does is said by one rule', () => {
  it('sees a place that has a rule of its own', () => {
    expect(strays("{entry?.isStale && <span>Late</span>}")).toHaveLength(1);
    expect(strays("const word = entry.offline ? 'Gone' : null;")).toHaveLength(1);
    expect(strays('<span className="x">Offline</span>')).toHaveLength(1);
  });
  it('finds no such place in the Library', () => {
    expect(files.length).toBeGreaterThan(200);
    const found = files.flatMap((file) => strays(code(file)).map((words) => `${relative('.', file)}: ${words}`));
    expect(found).toEqual([]);
  });
});
