import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { auditOwnerBoundaries } from '../scripts/audit-owner-boundaries.mjs';
import { compileRegistrations } from '../scripts/registration/cli.mjs';
import { discover } from '../scripts/registration/read.mjs';
import { publish } from '../scripts/registration/write.mjs';
import { setupOwnerDependencies } from '../scripts/setup-owner-dependencies.mjs';
import { check as capabilities } from './checkers/capabilities.ts';
import { check as registration } from './checkers/registration.ts';

const app = '__app_modules/personal/reading-goal';
const capability = '__capabilities/duration-label';
const entries = [app + '/browser/widget.mjs', capability + '/browser/public.mjs'];

test('the example widget installs through the generated registry and uses a public capability', async t => {
  const root = mkdtempSync(join(tmpdir(), 'station-example-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const path = (name: string) => join(root, name);
  const read = (name: string) => readFileSync(path(name), 'utf8');

  // A different template category keeps Vitest's path filters from matching both copies.
  const templates = join(import.meta.dirname, 'templates');
  cpSync(join(templates, '__app_modules/category/reading-goal'), path(app), {recursive: true});
  cpSync(join(templates, capability), path(capability), {recursive: true});
  mkdirSync(path('frontend/node_modules'), {recursive: true});
  setupOwnerDependencies(root);
  assert.equal(setupOwnerDependencies(root, {check: true}).length, 2);

  const sources = [...entries, capability + '/browser/format.mjs'];
  const publicEntries = new Set(entries);
  const options = {projectRoot: root, imports: {}, publicEntries};
  assert.deepEqual(auditOwnerBoundaries(sources.map(path), options), []);
  const artifacts = compileRegistrations(discover(root), read, undefined, undefined, {publicEntries});
  await publish(root, artifacts, {check: false});
  await publish(root, artifacts, {check: true});

  const policy = 'tools/scripts/owner-entry-policy.mjs';
  const debt = 'tools/scripts/registration/placeholder-debt.mjs';
  mkdirSync(path('tools/scripts/registration'), {recursive: true});
  const approved = Object.fromEntries(entries.map(name => [name, null]));
  writeFileSync(path(policy), 'export const OWNER_ENTRY_POLICY = ' + JSON.stringify(approved));
  writeFileSync(path(debt), 'export const PLACEHOLDER_DEBT = new Set([])');
  const files = new Set([policy, debt, ...sources, app + '/manifest.yaml', ...artifacts.keys()]);
  const ctx = {root, files, read, full: true};
  for (const result of [...registration(ctx), ...capabilities(ctx)]) {
    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.discovered, result.registered);
  }

  const widgets = new Map<string, () => string>();
  const registry = path('frontend/src/composition/generated/widgets.mjs');
  const {installWidgets} = await import(pathToFileURL(registry).href);
  installWidgets({has: widgets.has.bind(widgets), register: widgets.set.bind(widgets)}, 'builtin');
  assert.equal(widgets.get('reading-goal')?.(), 'Read for 15 minutes');
});
