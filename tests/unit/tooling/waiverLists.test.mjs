// @vitest-environment node
/** An exception that excuses nothing any more must go, or it excuses the next offence by accident. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadCliBaseline, scanDirectFsImports } from '../../../tools/scripts/audit-direct-fs-imports.mjs';
import { scanVendorNames } from '../../../tools/scripts/audit-layer-imports.mjs';
import { VENDOR_ALLOWLIST } from '../../../tools/scripts/vendor-names.mjs';

const tracked = execFileSync('git', ['ls-files', '--', '__app_modules', '__capabilities', '__backend/src'], { encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\n').filter((file) => /\.(mjs|js)$/.test(file) && !/\.test\./.test(file));

describe('waiver lists (C03.4)', () => {
  it.each(VENDOR_ALLOWLIST.map((row) => [row.word, row.under, row.reason]))('the name %s is still used under %s, for a stated reason', (word, under, reason) => {
    expect(reason).toMatch(/\w{3,}/);
    const files = tracked.filter((file) => file.includes(under));
    expect(files).not.toEqual([]);
    // Read under another path of the same layer, where nothing is excused, the word is still a hit in code.
    const named = files.filter((file) => scanVendorNames(file.replace(/[^/]+$/, 'other.mjs'), readFileSync(file, 'utf8'))
      .some((hit) => hit.spec.split(', ').includes(word)));
    expect(named).not.toEqual([]);
  });

  it('every excused command line file is there and still imports fs', () => {
    const files = [...loadCliBaseline()];
    expect(files.length).toBeGreaterThan(0);
    const stale = files.filter((file) => !existsSync(file)
      || scanDirectFsImports(file, readFileSync(file, 'utf8'), { baseline: new Set() }).length === 0);
    expect(stale).toEqual([]);
  });
});
