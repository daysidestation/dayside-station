// @vitest-environment node
import { expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rehearse } from '#composition/access/operatorCutover.mjs';
import { snapshotAccessData } from '../../../../tools/cli/_accessSnapshot.mjs';

import { matchesInstalledEvidence } from '#composition/access/cutoverReadiness.mjs';

it('rejects synthetic and stale evidence', () => {
  const key={build:'a'.repeat(64),sourceDigest:'b'.repeat(64),householdId:'home',surfaceId:'admin'}
  const receipt={...key,kind:'installed',previewWrites:0}
  expect(matchesInstalledEvidence(key,receipt)).toBe(true)
  for (const changed of [{kind:'synthetic'},{build:'c'.repeat(64)},{previewWrites:null},{previewWrites:1},{surfaceId:'finance-household'},
    {householdId:'east'},{sourceDigest:'c'.repeat(64)}])
    expect(matchesInstalledEvidence(key,{...receipt,...changed})).toBe(false)
})

it('Prove installed acceptance', async () => {
  const child = spawn(process.execPath, ['scripts/access/rehearse-installed.mjs'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let output = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  const [exit] = await once(child, 'close');
  const result = JSON.parse(output);
  // An empty seven-day observation history must block this fresh installation.
  expect(exit).toBe(2);
  expect(result).toMatchObject({ kind: 'synthetic', promotion: 'blocked', rehearsalExit: 2, importExit: 0,
    restartVerified: true, anonymousChangedEntries: 0,
    rollback: { exit: 1, refusal: { status: 409, code: 'cutover_not_ready' } },
    beforeRestart: { revision: 0, mode: 'observe', ownerReady: true },
  });
  expect(result.build).toMatch(/^[a-f0-9]{64}$/);
  expect(result.inventoryExit).toBeGreaterThan(0);
  expect(result.coverage.mounted).toBeGreaterThan(0);
  expect(result.operations).toHaveLength(4);
  for (const householdId of ['default', 'east']) {
    for (const surfaceId of ['admin', 'finance-household']) {
      expect(result.operations).toContainEqual(expect.objectContaining({
        householdId, surfaceId, mode: 'observe', ready: false, buildMatches: true, previewWrites: 0,
        blockers: expect.arrayContaining(['observation_incomplete']),
      }));
    }
  }
  expect(result.recovery).toMatchObject({ exit: 0, passed: true, revoked: true, replayDenied: true, bounded: true });
  expect(result.scoped.repair).toMatchObject({ reset: 204, replay: 409, oldLogin: 401, passed: true });
  expect(result.scoped.delivery).toEqual({ counts: [1, 0, 0], seen: [1] });
  expect(result.scoped.steps.map(step => step.calendar)).toEqual([200, 503, 200]);
  expect(result.anonymous).toHaveLength(21);
  for (const { status } of result.anonymous) expect([401, 403, 404, 503]).toContain(status);
  expect(result.fixtures).toEqual({ passed: true, cases: {
    meal: 'passed', visitingChild: 'passed', recovery: 'passed', station: 'passed',
    delivery: 'passed', rollback: 'passed',
  } });
  expect(result.bridge).toMatchObject({ passed: true, steps: ['on', 'off', 'on'].map(mode => ({
    mode, ownerStatus: 200, anonymousStatus: 401, passed: true,
  })) });
  expect(result.coverage).toMatchObject({ exit: 0, opaque: 0, unclassified: 0, pendingEnforcement: 0 });
  expect(result.unverified).toEqual([]);
  expect(result.scenariosPassed).toBe(true);
  expect(result.scenarios).toEqual({
    'meal-capture': true, 'shared-tv': true, 'visiting-child': true, 'idle-piano': true,
    'sole-owner-repair': true, 'on-off-on': true, 'post-revocation-delivery': true, 'bridge-parity': true,
  });
  expect(output).not.toMatch(/password_hash|secretDigest|dayside_station=|v1_[A-Za-z0-9_-]{43}/);
}, 480000);

it('rejects incomplete, mismatched or writing previews', async ({ onTestFinished }) => {
  const build = 'a'.repeat(64);
  const households = ['default', 'east'];
  const surfaces = ['admin', 'finance-household'];
  const row = { channel: 'http', surfaceId: 'admin', operation: 'GET /private' };
  const runtime = { mounted: [{ ...row, unavailable: true }], opaque: [],
    registrations: { surfaces: [{ ...row, kind: 'unavailable', owner: 'access' }] } };
  const root = await mkdtemp(join(tmpdir(), 'dayside-preview-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  for (const name of ['system', 'household', 'users']) await mkdir(join(root, name));
  const file = join(root, 'household', 'private.yml');
  await writeFile(file, 'initial');
  let writes = 0;
  let mutate = false;
  const calls = [];
  const operator = async (command, input) => {
    calls.push(command);
    if (command === 'surface-inventory') return runtime;
    if (mutate) await writeFile(file, String(++writes));
    return { ...input, revision: 1, mode: 'observe', releaseBuild: build, sourceDigest: 'c'.repeat(64), ready: true,
      blockers: [], productionWrites: 0, conflicts: ['private'] };
  };
  const observed = { coverage: { complete: true }, callers: [], unknown: [] };
  const run = (snapshot = () => snapshotAccessData(root)) =>
    rehearse({ build, households, surfaces }, { operator, observed, snapshot });
  const report = await run();
  expect(report.operations).toHaveLength(4);
  expect(report.inventoryReady).toBe(true);
  expect(report.operations.every(op => op.ready && op.previewWrites === 0)).toBe(true);
  expect(calls).toEqual(['surface-inventory', 'preview', 'preview', 'preview', 'preview']);
  mutate = true;
  const writing = await run();
  mutate = false;
  expect(writing.operations.every(op => op.previewWrites === 1 && !op.ready)).toBe(true);
  const unavailable = await run(() => null);
  expect(unavailable.operations.every(op => op.previewWrites === null && !op.ready)).toBe(true);
  const mismatch = await rehearse({ build: 'b'.repeat(64), households, surfaces }, { operator, observed });
  expect(mismatch.inventoryReady).toBe(false);
  expect(mismatch.operations.every(op => !op.buildMatches && !op.ready)).toBe(true);
  runtime.mounted.push(...runtime.mounted);
  observed.unknown.push({ kind: 'caller', id: 'private' });
  const blocked = await run();
  expect(blocked.inventoryReady).toBe(false);
  expect(blocked.release.duplicates).toHaveLength(1);
  expect(blocked.release.opaque).toHaveLength(1);
  expect(blocked.operations.every(op => !op.ready)).toBe(true);
  expect(JSON.stringify([report, blocked])).not.toContain('private');
});

it('requires both inventory exits for the exact installed build before per-group activation', async () => {
  const { createOperatorCutover } = await import('#composition/access/operatorCutover.mjs');
  const householdId = 'default';
  const sourceDigest = 'a'.repeat(64);
  const releaseBuild = 'b'.repeat(64);
  const release = { sourceDigest, build: releaseBuild, passed: true, exitCode: 0, sourceCheckExitCode: 0 };
  const evidence = { householdId, schema: 'household-access-acceptance/v1', rehearsals: { 'release-inventory': release } };
  let networkPolicyRevision = 1;
  evidence.decisions = { 'lan-authority': { choice: 'scoped', revision: 1 },
    'local-operator-proof': { choice: 'loopback-key', revision: 1 }, 'second-factor': { choice: 'required', revision: 1 } };
  const cutover = createOperatorCutover({
    configService: { getAllHouseholdIds: () => [householdId, 'east'], householdExists: () => true },
    dataService: { system: { read: () => ({ network_access: { default: { revision: networkPolicyRevision } } }) }, household: { readStrictEntry: key => key === 'auth/access-acceptance'
      ? { found: true, value: evidence } : { found: false } } },
    releaseBuild,
    build: { diagnosticIdentity: () => ({ source: 'baked-build-metadata', commit: 'c'.repeat(40), metadataSha256: sourceDigest }) },
  });
  const preview = () => cutover.preview({ householdId, surfaceId: 'admin' });
  evidence.rehearsals['installed-surface'] = { ...release, householdId, surfaceId: 'admin', kind: 'installed', previewWrites: 0 };
  expect((await preview()).blockers).toContainEqual({ code: 'rehearsal_required', id: 'installed-surface' });
  const installedBlocker = { code: 'rehearsal_required', id: 'installed-surface' };
  const receipt = { ...release, householdId, surfaceId: 'admin', kind: 'installed', previewWrites: 0, foreignEffects: 0,
    networkPolicyRevision, decisions: structuredClone(evidence.decisions),
    positive: { action: 'open household admin', status: 200 }, denied: { action: 'open foreign admin', status: 403 } };
  evidence.installedReceipts = { admin: receipt };
  expect((await preview()).blockers).not.toContainEqual(installedBlocker);
  networkPolicyRevision = 2;
  expect((await preview()).blockers).toContainEqual(installedBlocker);
  receipt.networkPolicyRevision = 2;
  expect((await preview()).blockers).not.toContainEqual(installedBlocker);
  evidence.decisions['second-factor'].revision++;
  expect((await preview()).blockers).toContainEqual(installedBlocker);
  receipt.decisions['second-factor'].revision++;
  expect((await preview()).blockers).not.toContainEqual(installedBlocker);
  evidence.decisions['second-factor'].choice = 'password-only';
  expect((await preview()).blockers).toContainEqual(installedBlocker);
  receipt.decisions['second-factor'].choice = 'password-only';
  expect((await preview()).blockers).not.toContainEqual(installedBlocker);
  for (const invalid of [{ networkPolicyRevision: undefined }, { decisions: {} }, { kind: 'synthetic' }, { householdId: 'east' }, { surfaceId: 'finance-household' },
    { build: sourceDigest }, { sourceDigest: releaseBuild }, { previewWrites: 1 }, { foreignEffects: null },
    { foreignEffects: 1 }, { positive: null }, { denied: { action: 'foreign admin', status: 200 } }]) {
    evidence.installedReceipts.admin = { ...receipt, ...invalid };
    expect((await preview()).blockers).toContainEqual(installedBlocker);
  }
  const blocker = { code: 'rehearsal_required', id: 'release-inventory' };
  expect((await preview()).blockers).not.toContainEqual(blocker);
  for (const invalid of [{ exitCode: 2 }, { sourceCheckExitCode: 1 }, { build: sourceDigest }, { sourceDigest: releaseBuild }]) {
    evidence.rehearsals['release-inventory'] = { ...release, ...invalid };
    expect((await preview()).blockers).toContainEqual(blocker);
  }
});
