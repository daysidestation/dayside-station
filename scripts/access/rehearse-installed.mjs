#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { install, withBackend } from './preflight/install.mjs';
import { fixtures } from './preflight/fixtures.mjs';
import { probeBrowsers } from './preflight/browser.mjs';
import { snapshotAccessData } from '../../tools/cli/_accessSnapshot.mjs';

const root = mkdtempSync(join(tmpdir(), 'dayside-rehearsal-'));
const inventory = join(root, 'inventory.json');
const household = ['--household', 'default'];
const owner = [...household, '--person', 'admin'];
const admin = [...household, '--surface', 'admin'];

function command(env, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, args, {
    env, timeout: 120000, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8',
  });
  const result = { exit: status ?? 1 };
  try { result.value = JSON.parse(stdout); } catch { /* Some failed commands only emit stderr. */ }
  const refusal = stderr?.match(/Operator request returned (\d{3}) ([a-z_]+)/);
  if (refusal) result.refusal = { status: Number(refusal[1]), code: refusal[2] };
  return result;
}

async function installed() {
  if (existsSync('.env') || process.platform !== 'linux') throw new Error('Requires a clean Linux installation');
  const env = await install(root);
  const cli = (...args) => command(env, 'tools/cli/identity-access.cli.mjs', ...args);
  const data = () => snapshotAccessData(env.DAYSIDE_DATA_PATH);
  const result = { promotion: 'blocked' };
  const state = () => {
    const preview = cli('preview', ...admin).value;
    if (!preview) throw new Error('Preview unavailable');
    const { revision, mode, ownerReady, releaseBuild } = preview;
    return { revision, mode, ownerReady, releaseBuild };
  };
  await withBackend(env, cli, async preflight => {
    const runtime = cli('surface-inventory').value;
    writeFileSync(inventory, JSON.stringify(runtime));
    const coverage = command(env, 'scripts/access/check-surface-coverage.mjs', '--inventory', inventory, '--source-check');
    result.coverage = { exit: coverage.exit, mounted: runtime.mounted.length };
    for (const field of ['unclassified', 'pendingEnforcement', 'duplicateOperations', 'opaque', 'unmounted', 'unowned', 'legacyHeld',
      'dataOperationsWithoutProjection', 'effectsWithoutTarget']) result.coverage[field] = coverage.value?.[field]?.length ?? null;
    // Report only declared policy IDs and aggregate counts, never captured
    // paths, arguments, household names or caller identities.
    const pending = new Map();
    for (const { channel, inheritedPolicy } of coverage.value?.pendingEnforcement ?? []) {
      const { owner, action } = inheritedPolicy;
      const key = JSON.stringify([channel, owner, action]);
      const summary = pending.get(key) ?? { channel, owner, action, count: 0 };
      summary.count++;
      pending.set(key, summary);
    }
    result.pendingByPolicy = [...pending.values()].sort((a, b) =>
      b.count - a.count || a.action.localeCompare(b.action));
    result.importExit = cli('import-memberships', '--source-digest', preflight.digest).exit;
    result.build = state().releaseBuild;
    const now = Date.now();
    const args = ['inventory', '--build', result.build, '--since', new Date(now - 7 * 86400000).toISOString(),
      '--until', new Date(now).toISOString()];
    result.inventoryExit = cli(...args).exit;
    const rehearsal = cli(...args, '--household', 'default,east', '--surface', 'admin,finance-household');
    result.rehearsalExit = rehearsal.exit;
    result.operations = rehearsal.value?.operations ?? [];
    result.missing = rehearsal.value?.release?.missing.length ?? null;
    const before = await data();
    result.anonymous = await probeBrowsers();
    const after = await data();
    result.anonymousChangedEntries = before && after
      ? [...new Set([...before.keys(), ...after.keys()])].filter(path => before.get(path) !== after.get(path)).length : null;
    const bootstrap = cli('bootstrap-installation-owner', ...owner);
    const recovery = cli('recover-owner', ...owner);
    result.recovery = { bootstrapExit: bootstrap.exit, exit: recovery.exit, refusal: recovery.refusal,
      dataAccessRefused: recovery.value?.canReadRecords === false };
    const initial = state();
    // This new installation starts in observation. A rollback must not create a grant.
    if (initial.mode !== 'observe') throw new Error('Unexpected existing policy');
    const rollback = cli('rollback', ...admin, '--revision', String(initial.revision));
    result.rollback = { exit: rollback.exit, refusal: rollback.refusal };
    result.beforeRestart = state();
  });
  await withBackend(env, cli, async () => {
    result.afterRestart = state();
    result.restartVerified = result.importExit === 0 && result.afterRestart.ownerReady === true
      && JSON.stringify(result.afterRestart) === JSON.stringify(result.beforeRestart);
  });
  // These need an authorized, verified baseline. Anonymous refusals cannot satisfy them.
  result.unverified = ['meal-capture', 'shared-tv', 'visiting-child', 'idle-piano', 'sole-owner-repair',
    'on-off-on', 'post-revocation-delivery', 'bridge-parity'];
  return result;
}

try {
  const result = await installed();
  result.fixtures = fixtures(root);
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = 2;
} catch {
  console.log(JSON.stringify({ promotion: 'blocked', error: 'incomplete_installed_rehearsal' }));
  process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
