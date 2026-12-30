// The widths at which the Library changes its layout: every one of them stands in the table of media-app.md
// ("Widths"), with its reason, and nothing stands there that no style uses. 768 px is the one switch between
// the phone's layout and the rest.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
// Pages of their own, outside the Library's shell: the filter's rehearsal, the frame round a video, the bumper, a shared link.
const ELSEWHERE = /^(node_modules|content-filter|surround|provenance|share|quality|menu)\//;
const files = readdirSync(ROOT, { recursive: true }).map(String)
  .filter((file) => /\.(scss|jsx?)$/.test(file) && !/\.test\./.test(file) && !ELSEWHERE.test(file));

/** The width a query turns at, in px or in the text's own size: "max-width: 767px" and "min-width: 768px" are both "768px". */
function turnsAt([, edge, number, unit]) {
  const n = Number(number);
  return unit === 'px' ? `${edge === 'max' ? Math.ceil(n + 0.02) : n}px` : `${n}${unit}`;
}

const used = new Map();
for (const file of files) {
  const text = readFileSync(join(ROOT, file), 'utf8');
  if (/@include (tablet|mobile)-/.test(text)) used.set('768px', [...(used.get('768px') ?? []), file]);
  if (/@include desktop-up/.test(text)) used.set('1200px', [...(used.get('1200px') ?? []), file]);
  for (const line of text.split('\n')) {
    if (!/@media|useMediaQuery|_QUERY\b/.test(line)) continue;
    for (const found of line.matchAll(/\((min|max)-width: *([\d.]+)(px|rem|em)\)/g)) used.set(turnsAt(found), [...(used.get(turnsAt(found)) ?? []), file]);
  }
}
const doc = readFileSync(join(HERE, '../../../../../__docs/reference/media/media-app.md'), 'utf8');
const listed = [...(doc.split('\n### Widths\n')[1] ?? '').split('\n### ')[0].matchAll(/^\| ([\d.]+(?:px|rem|em)) \| [^|]{20,} \|$/gm)].map(([, width]) => width);

describe('the widths the Library turns at', () => {
  it('are those the design reference lists, each with its reason', () => {
    const missing = [...used].filter(([width]) => !listed.includes(width)).map(([width, at]) => `${width}: ${[...new Set(at)].join(', ')}`);
    expect(missing).toEqual([]);
    expect(listed.filter((width) => !used.has(width))).toEqual([]);
  });
});
