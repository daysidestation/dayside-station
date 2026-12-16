import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Other owners reach the agenda only through its published entries:
 * `server/public.mjs`, `portable/AgendaContentId.mjs`, `portable/agendaRoutes.mjs`, the browser entries and the CLI. Composition roots may
 * also wire `server/composition.mjs`, `server/agenda.mjs` and `server/content.mjs`.
 * Test files are not scanned: a test may reach into what it exercises.
 */
const root = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(root, '../../..');
// Every tree that ships code: module CLIs live under __app_modules (scanned there);
// a top-level cli/ is included when a checkout has one; _extensions are the satellites.
const SCANNED = ['__app_modules', '__capabilities', '__backend/src', 'frontend/src', 'tools', 'cli', '_extensions']
  .filter((top) => existsSync(path.join(repo, top)));
const SKIPPED = new Set(['node_modules', '.claude', '__fixtures__', 'build', 'dist', '.gradle']);
const AGENDA = '__app_modules/household/agenda';
const PUBLIC = new Set([
  `${AGENDA}/server/public.mjs`,
  // The content id kernel (pure, no I/O): any owner or root that names an agenda list.
  `${AGENDA}/portable/AgendaContentId.mjs`,
  // The route table (pure): any root that links to an agenda page (the admin nav).
  `${AGENDA}/portable/agendaRoutes.mjs`,
  `${AGENDA}/browser/admin.mjs`,
  `${AGENDA}/browser/screen.mjs`,
  `${AGENDA}/browser/launch-services.mjs`,
  `${AGENDA}/cli/agenda.cli.mjs`,
]);
const COMPOSITION_ENTRIES = new Set([
  `${AGENDA}/server/composition.mjs`,
  `${AGENDA}/server/agenda.mjs`,
  `${AGENDA}/server/content.mjs`,
]);
const isCompositionRoot = (file) => file.startsWith('__backend/src/5_composition/') || file === '__backend/src/app.mjs';
const isTest = (name) => /\.test\.(mjs|js|jsx)$/.test(name) || /\.spec\.(mjs|js|jsx)$/.test(name);
const IMPORT = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function sources(folder) {
  const found = [];
  for (const name of readdirSync(folder)) {
    if (SKIPPED.has(name)) continue;
    const full = path.join(folder, name);
    if (statSync(full).isDirectory()) found.push(...sources(full));
    else if (/\.(mjs|js|jsx)$/.test(name) && !isTest(name)) found.push(full);
  }
  return found;
}

function violations() {
  const found = [];
  for (const top of SCANNED) {
    for (const full of sources(path.join(repo, top))) {
      const file = path.relative(repo, full).split(path.sep).join('/');
      if (file.startsWith(`${AGENDA}/`)) continue;
      for (const match of readFileSync(full, 'utf8').matchAll(IMPORT)) {
        const spec = match[1] ?? match[2];
        if (!spec.startsWith('.')) continue;
        const target = path.relative(repo, path.resolve(path.dirname(full), spec)).split(path.sep).join('/');
        if (!target.startsWith(`${AGENDA}/`)) continue;
        if (PUBLIC.has(target)) continue;
        if (COMPOSITION_ENTRIES.has(target) && isCompositionRoot(file)) continue;
        found.push(`${file} -> ${target}`);
      }
    }
  }
  return found;
}

describe('the agenda public surface', () => {
  it('other owners import the agenda only through its published entries', () => {
    expect(violations()).toEqual([]);
  });

  it('the satellites are scanned too', () => {
    expect(SCANNED).toContain('_extensions');
  });
});

/**
 * Agenda server code outside composition names no other context's data or
 * module path: an item type's files reach housekeeping through the layout its
 * owner publishes (IItemTypeFiles), injected by composition. Test files are
 * not scanned here.
 */
describe('agenda server code names no other context outside composition', () => {
  const OTHER_CONTEXT = /\bgam(?:ing|es)\//;
  const serverRoot = path.join(root, 'server');
  const files = sources(serverRoot)
    .map((full) => path.relative(root, full).split(path.sep).join('/'))
    .filter((file) => file !== 'server/composition.mjs' && !isTest(path.basename(file)));
  it('scans the server tree', () => {
    expect(files.length).toBeGreaterThan(0);
  });
  for (const file of files) {
    it(file, () => {
      expect(readFileSync(path.join(root, file), 'utf8')).not.toMatch(OTHER_CONTEXT);
    });
  }
});
