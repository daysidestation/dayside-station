#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readIdentityOperator } from './_identityOperator.mjs';

const identifier = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,121}$/;
const digest = /^[a-f0-9]{64}$/;
const inspect = new Set(['preflight', 'surface-inventory']);
const enroll = new Set(['confirm-adult', 'bootstrap-owner', 'recover-owner', 'factor-enrollment', 'recover-factor']);
const cutover = new Set(['preview', 'activate', 'rollback']);

export const operatorCommands = Object.freeze([...inspect, 'import-memberships', ...enroll, ...cutover]);

export async function main(argv, { env = process.env, output = process.stdout, errors = process.stderr, createInventory, fetchImpl = globalThis.fetch } = {}) {
  try {
    const { positionals, values } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        since: { type: 'string' }, until: { type: 'string' }, 'log-store': { type: 'string' },
        evidence: { type: 'string' },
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
    if (positionals.length !== 1 || positionals[0] !== 'inventory' || !values.since || !values.until) {
      throw new Error([
        'Usage: identity-access inventory --since <UTC-start> --until <UTC-end> [--log-store <url>] [--evidence <private.json>]',
        '       identity-access preflight|surface-inventory',
        '       identity-access import-memberships --source-digest <sha256>',
        '       identity-access confirm-adult|bootstrap-owner|recover-owner|factor-enrollment|recover-factor --household <id> --person <id>',
        '       identity-access preview|activate|rollback --household <id> --surface <id> [--revision <n>] [--source-digest <sha256>]',
      ].join('\n'));
    }
    const logStoreUrl = values['log-store'] ?? env.DAYSIDE_LOGSTORE;
    if (!logStoreUrl) throw new Error('Set DAYSIDE_LOGSTORE or supply --log-store');
    const options = { logStoreUrl, evidencePath: values.evidence };
    const inventory = await (createInventory ?? loadInventory)(options);
    const report = await inventory.report({ since: values.since, until: values.until });
    output.write(JSON.stringify(report, null, 2) + '\n');
    return report.coverage.complete && report.unknown.length === 0 ? 0 : 2;
  } catch (error) {
    errors.write(`identity-access: ${error.message}\n`);
    return 1;
  }
}

function operatorInput(command, flags) {
  if (inspect.has(command)) return null;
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
