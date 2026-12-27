#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { configureMeal, prepareMeal } from './preflight/meal.mjs';
import { captureUnscoped } from './preflight/unscoped.mjs';
import { configureEverything } from './preflight/configured.mjs';
import { prepareStations } from './preflight/stations.mjs';
import { prepareScoped, exerciseScoped } from './preflight/scoped.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { install, withBackend } from './preflight/install.mjs';
import { rehearseBridge } from './preflight/bridge.mjs';
import { rehearseRecovery } from './preflight/recovery.mjs';
import { fixtures } from './preflight/fixtures.mjs';
import { probeBrowsers } from './preflight/browser.mjs';
import { snapshotAccessData } from '../../tools/cli/_accessSnapshot.mjs';

// The differential run imports `command`. Only a direct run builds an installation.
const direct = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
const root = direct ? mkdtempSync(join(tmpdir(), 'dayside-rehearsal-')) : null;
const inventory = direct ? join(root, 'inventory.json') : null;
const household = ['--household', 'default'];
const owner = [...household, '--person', 'admin'];
const admin = [...household, '--surface', 'admin'];

/** Runs one of the installation's own commands. Used by scripts/access/differential/run.mjs too. */
export function command(env, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, args, {
    env, timeout: 120000, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8',
  });
  const result = { exit: status ?? 1 };
  try { result.value = JSON.parse(stdout); } catch { /* Some failed commands only emit stderr. */ }
  const refusal = stderr?.match(/Operator request returned (\d{3}) ([a-z_]+)/);
  if (refusal) result.refusal = { status: Number(refusal[1]), code: refusal[2] };
  return result;
}

// Capture only from the same outbound-fenced, disposable installation as
// rehearsal. Exercise the starter, a reviewed NFC rollout, and a household that
// has set everything up. Capture the extra single-household routers separately.
async function captureInstalled(out) {
  if (existsSync('.env') || process.platform !== 'linux' || !existsSync('frontend/dist/index.html')) {
    throw new Error('Capture requires a clean Linux checkout and built frontend');
  }
  const env = await install(root, { ownerPassword: randomBytes(32).toString('hex') });
  configureMeal(env);
  const cli = (...args) => command(env, 'tools/cli/identity-access.cli.mjs', ...args);
  const capture = () => withBackend(env, cli, async () => {
    const result = cli('surface-inventory');
    if (result.exit !== 0 || !result.value?.mounted?.length) throw new Error('Surface inventory unavailable');
    return result.value;
  });
  env.DAYSIDE_IAM_CONTRACTS = '0';
  const disabled = await capture();
  if (disabled.registrations.contracts?.length || disabled.mounted.some(row => JSON.stringify(row).includes('/admin/access/catalog'))) {
    throw new Error('Disabled installation exposed IAM contracts');
  }
  env.DAYSIDE_IAM_CONTRACTS = '1';
  const starter = await capture();
  const auth = join(env.DAYSIDE_DATA_PATH, 'system/auth');
  mkdirSync(auth, { recursive: true });
  writeFileSync(join(auth, 'nfc-contract-review.yml'), JSON.stringify({
    schema: 'nfc-contract-rollout/v1', householdId: 'default', approved: true, reviewId: 'synthetic-empty-fleet', phones: [],
  }));
  const reviewed = await capture();
  // Without a reviewed NFC rollout, only the two meeting permissions are installed.
  const starterDevice = (starter.registrations.contracts ?? []).filter(row => row.owner === '__capabilities/device-dispatch');
  const owners = report => [...new Set(report.registrations.contracts?.map(row => row.owner) ?? [])].sort();
  if (!owners(starter).includes('__backend') || !owners(reviewed).includes('__backend')
      || !owners(starter).includes('__app_modules/learning/school') || !owners(reviewed).includes('__app_modules/learning/school')
      || !owners(starter).includes('__capabilities/iam') || !starterDevice.length || starterDevice.some(row => !row.operation.endsWith('/meetings/zoom'))
      || !owners(reviewed).includes('__capabilities/iam') || !owners(reviewed).includes('__capabilities/device-dispatch')) {
    throw new Error('Unexpected contract owners during starter/reviewed capture');
  }
  configureEverything(env);
  const configured = await capture();
  const operation = row => JSON.stringify([row.channel, row.operation, row.variant ?? '']);
  const everything = new Set(configured.mounted.map(operation));
  const lost = reviewed.mounted.map(operation).filter(row => !everything.has(row));
  if (lost.length) throw new Error('Setting features up removed operations: ' + lost.slice(0, 5).join(', '));
  const single = await captureUnscoped();
  configured.mounted.push(...single.mounted);
  configured.opaque.push(...single.opaque);
  configured.registrations.surfaces.push(...single.registrations.surfaces);
  configured.registrations.contracts.push(...single.registrations.contracts);
  for (const action of single.registrations.actions) {
    const existing = configured.registrations.actions.find(row => row.id === action.id);
    if (!existing) configured.registrations.actions.push(action);
    else if (!isDeepStrictEqual(existing, action)) throw new Error('Conflicting access action ' + action.id);
  }
  writeFileSync(out, JSON.stringify(configured, null, 2) + '\n');
  process.stdout.write(JSON.stringify({ starter: owners(starter), reviewed: owners(reviewed), configured: owners(configured),
    mounted: configured.mounted.length, singleHousehold: single.mounted.length, onlyWhenConfigured: configured.mounted.length - reviewed.mounted.length - single.mounted.length }) + '\n');
}

async function installed() {
  if (existsSync('.env') || process.platform !== 'linux') throw new Error('Requires a clean Linux installation');
  const ownerPassword = randomBytes(32).toString('hex');
  const env = await install(root, { ownerPassword });
  configureMeal(env);
  let runtime, claim;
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
    runtime = cli('surface-inventory').value;
    writeFileSync(inventory, JSON.stringify(runtime));
    const coverage = command(env, 'scripts/access/check-surface-coverage.mjs', '--inventory', inventory, '--source-check');
    result.coverage = { exit: coverage.exit, mounted: runtime.mounted.length };
    result.channels = Object.fromEntries(['http', 'spa', 'ws', 'cli', 'job', 'mqtt'].map(channel =>
      [channel, runtime.mounted.filter(row => row.channel === channel).length]));
    for (const field of ['unclassified', 'unboundTerminal', 'pendingEnforcement', 'duplicateOperations', 'opaque', 'unmounted', 'unowned', 'legacyHeld',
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
    result.recovery = await rehearseRecovery(env, cli, owner, secret => { claim = secret; });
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
  result.bridge = await rehearseBridge();
  // Only the disposable installation may publish a synthetic baseline. The
  // observation and production readiness checks above remain independent.
  if (result.coverage.exit === 0 && result.restartVerified && result.recovery.passed) {
    prepareScoped(env, runtime, result.build);
    const meal = await prepareMeal(env);
    const stations = await prepareStations(env);
    env.NODE_OPTIONS += ' --import=./scripts/access/preflight/publisher.mjs';
    await withBackend(env, cli, async (_, server) => {
      result.scoped = await exerciseScoped(env, server, ownerPassword, claim);
      result.stations = await stations();
      result.meal = await meal();
    });
  }
  const { bridge, scoped, stations } = result;
  const scenarios = {
    'meal-capture': result.meal,
    'shared-tv': stations?.['shared-tv'],
    'shared-screen': stations?.['shared-screen'],
    'visiting-child': stations?.['visiting-child'],
    'idle-piano': stations?.['idle-piano'],
    'sole-owner-repair': result.recovery.passed && scoped?.repair.passed,
    'on-off-on': bridge.passed && scoped?.switchVerified,
    'post-revocation-delivery': stations?.['station-revoked'] && scoped?.revocationVerified,
    'bridge-parity': bridge.workload.passed && scoped?.workload?.passed
      && bridge.workload.requests === scoped.workload.requests && bridge.workload.allowed === scoped.workload.allowed,
  };
  result.unverified = Object.keys(scenarios).filter(key => scenarios[key] !== true);
  result.scenarios = Object.fromEntries(Object.keys(scenarios).map(key => [key, scenarios[key] === true]));
  return result;
}

if (direct) try {
  const { values } = parseArgs({ options: { 'capture-only': { type: 'string' }, 'verify-scenarios': { type: 'boolean' } } });
  if (values['capture-only']) {
    await captureInstalled(values['capture-only']);
  } else {
    const result = await installed();
    result.fixtures = fixtures(root);
    result.scenariosPassed = result.coverage.exit === 0 && !result.unverified.length && result.fixtures.passed
      && result.anonymousChangedEntries === 0 && result.restartVerified;
    console.log(JSON.stringify(result, null, 2));
    // The synthetic environment has no seven-day observation history.
    process.exitCode = values['verify-scenarios'] && result.scenariosPassed ? 0 : 2;
  }
} catch (error) {
  if (process.argv.includes('--capture-only')) process.stderr.write(error.message + '\n');
  console.log(JSON.stringify({ promotion: 'blocked', error: 'incomplete_installed_rehearsal' }));
  process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
