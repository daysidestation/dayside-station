#!/usr/bin/env node
import { guardLocalWorkload } from './_workloadGuard.mjs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readIdentityOperator } from './_identityOperator.mjs';

const identifier = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,121}$/;
const digest = /^[a-f0-9]{64}$/;
const inspect = new Set(['preflight', 'surface-inventory']);
const enroll = new Set(['confirm-adult', 'bootstrap-installation-owner', 'bootstrap-owner', 'recover-owner', 'factor-enrollment', 'recover-factor']);
const cutover = new Set(['preview', 'activate', 'rollback']);

export const operatorKind = command => inspect.has(command) || command === 'preview' || command === 'inventory' ? 'data' : 'command';
export const operatorMethod = command => inspect.has(command) ? 'get' : 'post';
export const operatorCommands = Object.freeze([...inspect, 'import-memberships', ...enroll, ...cutover]);

export async function main(argv, { env = process.env, output = process.stdout, errors = process.stderr, createInventory, fetchImpl = globalThis.fetch } = {}) {
  let capturingRelease = false;
  try {
    const { positionals, values } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        since: { type: 'string' }, until: { type: 'string' }, 'log-store': { type: 'string' },
        evidence: { type: 'string' }, build: { type: 'string' },
        household: { type: 'string' }, person: { type: 'string' }, surface: { type: 'string' }, revision: { type: 'string' },
        'source-digest': { type: 'string' },
      },
    });
    const [command] = positionals;
    if (positionals.length === 1 && operatorCommands.includes(command)) {
      const input = operatorInput(command, values);
      const operator = await readIdentityOperator(env, fetchImpl);
      const report = await operator(command, input);
      output.write(JSON.stringify(report, null, 2) + '\n');
      return command === 'preview' && report.ready !== true ? 2 : 0;
    }
    if (positionals.length === 1 && command === 'starter-policy') {
      const operator = await readIdentityOperator(env, fetchImpl);
      const { registrations } = await operator('surface-inventory', null);
      const { starterPolicy } = await import('#apps/auth/starterPolicy.mjs');
      output.write(JSON.stringify(starterPolicy(registrations), null, 2) + '\n');
      return 0;
    }
    if (positionals.length !== 1 || positionals[0] !== 'inventory' || !values.since || !values.until) {
      throw new Error([
        'Usage: identity-access inventory --since <UTC-start> --until <UTC-end> [--log-store <url>] [--evidence <private.json>] [--build <sha256> [--household <ids> --surface <ids>]]',
        '       identity-access preflight|surface-inventory|starter-policy',
        '       identity-access import-memberships --source-digest <sha256>',
        '       identity-access confirm-adult|bootstrap-installation-owner|bootstrap-owner|recover-owner|factor-enrollment|recover-factor --household <id> --person <id>',
        '       Recovery also requires a separate private DAYSIDE_RECOVERY_KEY_FILE.',
        '       identity-access preview|activate|rollback --household <id> --surface <id> [--revision <n>] [--source-digest <sha256>]',
      ].join('\n'));
    }
    if (values.build !== undefined && !digest.test(values.build)) throw new Error('Expected --build <sha256>');
    const logStoreUrl = values['log-store'] ?? env.DAYSIDE_LOGSTORE;
    if (!logStoreUrl) throw new Error('Set DAYSIDE_LOGSTORE or supply --log-store');
    capturingRelease = values.build !== undefined;
    const options = { logStoreUrl, evidencePath: values.evidence };
    const rehearsal = values.household !== undefined || values.surface !== undefined;
    if (rehearsal && (!values.household || !values.surface || !values.build)) {
      throw new Error('Supply --build, --household and --surface for inventory rehearsal');
    }
    await guardLocalWorkload('identity-access inventory', env, fetchImpl);
    const inventory = await (createInventory ?? loadInventory)(options);
    let report;
    try {
      report = await inventory.report({ since: values.since, until: values.until });
    } catch (error) {
      if (!rehearsal) throw error;
      report = { coverage: { complete: false }, callers: [], unknown: [] };
    }
    if (values.build) {
      const { captureInstalledRelease } = await import('#composition/access/inventory.mjs');
      const operator = await readIdentityOperator(env, fetchImpl);
      if (rehearsal) {
        const { rehearse } = await import('#composition/access/operatorCutover.mjs');
        const { snapshotAccessData } = await import('./_accessSnapshot.mjs');
        const snapshot = () => snapshotAccessData(env.DAYSIDE_DATA_PATH);
        const result = await rehearse({ build: values.build, households: values.household.split(','),
          surfaces: values.surface.split(',') }, { operator, observed: report, snapshot });
        output.write(JSON.stringify(result, null, 2) + '\n');
        return result.operations.every(row => row.ready) ? 0 : 2;
      }
      const runtime = await operator('surface-inventory', null);
      const release = captureInstalledRelease({ build: values.build, runtime, observed: report });
      output.write(JSON.stringify(release, null, 2) + '\n');
      return release.ready ? 0 : 2;
    }
    output.write(JSON.stringify(report, null, 2) + '\n');
    return report.coverage.complete && report.unknown.length === 0 ? 0 : 2;
  } catch (error) {
    errors.write(`identity-access: ${capturingRelease ? 'release inventory unavailable' : error.message}\n`);
    return 1;
  }
}

function operatorInput(command, flags) {
  if (operatorMethod(command) === 'get') return null;
  if (command === 'import-memberships') {
    if (!digest.test(flags['source-digest'] ?? '')) throw new Error('The membership preview --source-digest is required');
    return { sourceDigest: flags['source-digest'] };
  }
  if (!identifier.test(flags.household ?? '')) throw new Error('An explicit --household is required');
  const householdId = flags.household;
  if (enroll.has(command)) {
    if (!identifier.test(flags.person ?? '')) throw new Error('An explicit --person is required');
    return { householdId, personId: flags.person };
  }
  if (!identifier.test(flags.surface ?? '')) throw new Error('An explicit --surface is required');
  const selection = { householdId, surfaceId: flags.surface };
  if (command === 'preview') return selection;
  const revision = Number(flags.revision);
  if (!/^\d+$/.test(flags.revision ?? '') || !Number.isSafeInteger(revision)) throw new Error('An expected --revision is required');
  if (command === 'rollback') return { ...selection, expectedRevision: revision };
  if (!digest.test(flags['source-digest'] ?? '')) throw new Error('The preview --source-digest is required for activation');
  return { ...selection, expectedRevision: revision, sourceDigest: flags['source-digest'] };
}

async function loadInventory({ logStoreUrl, evidencePath }) {
  const [{ getConfigService }, { createAccessInventory }] = await Promise.all([
    import('./_bootstrap.mjs'),
    import('#composition/access/inventory.mjs'),
  ]);
  return createAccessInventory({ configService: await getConfigService(), logStoreUrl, evidencePath });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
