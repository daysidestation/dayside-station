import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The agenda's tests import no item-type owner: not the games' modules
 * (`__app_modules/games/…`), nor the gaming capability. A test that wires the
 * agenda to a game's real code is a composition test and lives with the
 * composition (`__backend/src/5_composition/participants/`); one that tests a
 * game's own code lives with that game. Production code is held to the same
 * rule by `npm run audit:owners`, which does not read tests.
 */
const root = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(root, '../../..');
const ITEM_TYPE_OWNERS = ['__app_modules/games/', '__capabilities/gaming/'];
const TEST = /\.test\.(mjs|js|jsx)$/;
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\1/g;

function testFiles(folder) {
  const found = [];
  for (const name of readdirSync(folder).sort()) {
    if (name === 'node_modules') continue;
    const full = path.join(folder, name);
    if (statSync(full).isDirectory()) found.push(...testFiles(full));
    else if (TEST.test(name)) found.push(full);
  }
  return found;
}

/** `file: specifier` for each relative import of `text` (in `file`) that lands in an item-type owner. */
export function ownerImports(file, text) {
  const hits = [];
  for (const [, , specifier] of text.matchAll(SPECIFIER)) {
    if (!specifier.startsWith('.')) continue;
    const target = path.relative(repo, path.resolve(path.dirname(file), specifier)).split(path.sep).join('/');
    if (ITEM_TYPE_OWNERS.some((owner) => target.startsWith(owner))) hits.push(`${path.relative(repo, file)}: ${specifier}`);
  }
  return hits;
}

describe('agenda tests import no item-type owner', () => {
  it('finds static and dynamic imports into a game or the gaming capability', () => {
    const file = path.join(root, 'server/application/x.test.mjs');
    const text = [
      "import { a } from '../../../../games/app-x/server/thing.mjs';",
      "const k = await import('../../../../../__capabilities/gaming/portable/kernel/index.mjs');",
      "import { b } from './ownCode.mjs';",
      "import { c } from '../../../../../__capabilities/content-catalog/server/list-codec.mjs';",
    ].join('\n');
    expect(ownerImports(file, text)).toEqual([
      '__app_modules/household/agenda/server/application/x.test.mjs: ../../../../games/app-x/server/thing.mjs',
      '__app_modules/household/agenda/server/application/x.test.mjs: ../../../../../__capabilities/gaming/portable/kernel/index.mjs',
    ]);
  });

  it('none in the agenda tree', () => {
    const files = testFiles(root);
    expect(files.length).toBeGreaterThan(20);
    expect(files.flatMap((file) => ownerImports(file, readFileSync(file, 'utf8')))).toEqual([]);
  });
});
