#!/usr/bin/env node
/**
 * Keys for the background services: issue, replace, revoke, list.
 *
 * Run it where the server runs. It works before enforcement is on, so warning mode
 * can show that each service is ready. A key is written to a new private file and
 * never printed. __docs/reference/iam/background-services.md
 */
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { closeSync, constants, openSync, unlinkSync, writeSync } from 'node:fs';
import { BACKGROUND_SERVICES, SERVICE_USAGE } from '#apps/auth/backgroundService.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { rootRefusal } from './_dataOwner.mjs';

const usage = `Usage: service-key list
       service-key issue|replace <service> --out <new file> [--header]
       service-key revoke <service>
Services: ${Object.keys(BACKGROUND_SERVICES).join(', ')}
--header writes "Authorization: Bearer <key>", which curl reads with -H @<file>.
replace keeps the old key working for five minutes.`;

export function createServiceKeys({ dataService, householdId, clock = Date.now }) {
  const repository = new YamlServiceCredentialStore({ dataService, householdIds: () => [householdId] });
  // Whoever can run this can already write these files.
  const registry = new ServiceCredentialRegistry({ repository, secrets: new NodeServiceCredentialSecrets(), now: clock,
    runManagementAuthorized: (_request, effect) => effect() });
  const ctx = { householdId, actor: { kind: 'operator', id: 'local-operator' } };
  // A revoked record is final, so the next key takes the next name.
  function current(id) {
    for (let turn = 1; turn <= 100; turn += 1) {
      const credentialId = 'service.' + id + (turn > 1 ? '.' + turn : '');
      const record = repository.read(householdId, credentialId);
      if (!record?.revoked) return { credentialId, record };
    }
    throw new Error('This service was given too many keys');
  }
  const known = id => {
    if (!Object.hasOwn(BACKGROUND_SERVICES, id ?? '')) throw new Error('Unknown service');
    return current(id);
  };
  return {
    list: () => Object.values(BACKGROUND_SERVICES).map(({ id, name }) => ({ id, name, version: current(id).record?.version ?? null })),
    async issue(id) {
      const { credentialId, record } = known(id);
      if (record) throw new Error('This service already has a key. Use replace or revoke.');
      return registry.issue({ ctx, householdId, credentialId, kind: 'service', id, usages: [SERVICE_USAGE], grants: [] });
    },
    async replace(id) {
      const { credentialId, record } = known(id);
      if (!record) throw new Error('This service has no key yet. Use issue.');
      return registry.rotate({ ctx, householdId, credentialId, expectedVersion: record.version, overlapMs: 300_000 });
    },
    async revoke(id) {
      const { credentialId, record } = known(id);
      if (!record) throw new Error('This service has no key.');
      return registry.revoke({ ctx, householdId, credentialId, expectedVersion: record.version });
    },
  };
}

export async function main(argv, { keys, output = process.stdout }) {
  const { positionals: [command, id, ...rest], values } = parseArgs({ args: argv, allowPositionals: true,
    options: { out: { type: 'string' }, header: { type: 'boolean', default: false } } });
  const writes = ['issue', 'replace'].includes(command);
  if (rest.length || !(command === 'list' ? !id : id && (command === 'revoke' || (writes && values.out)))) throw new Error(usage);
  if (command === 'list') {
    for (const row of keys.list()) output.write(`${row.id}\t${row.version ? 'key ' + row.version : 'no key'}\n`);
    return;
  }
  if (command === 'revoke') {
    await keys.revoke(id);
    output.write(`${id}: revoked\n`);
    return;
  }
  // The file comes first, so no key is made that cannot be handed over.
  const file = openSync(values.out, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  let done = false;
  try {
    const { credential, metadata } = await keys[command](id);
    writeSync(file, (values.header ? 'Authorization: Bearer ' : '') + credential + '\n');
    done = true;
    output.write(`${id}: key ${metadata.version} written to ${values.out}\n`);
  } finally {
    closeSync(file);
    if (!done) unlinkSync(values.out);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { resolveDataDir } = await import('./_bootstrap.mjs');
    const { createConfigService } = await import('#system/config/index.mjs');
    const { createSecretsProvider } = await import('#adapters/secrets/createSecretsProvider.mjs');
    const { DataService } = await import('#adapters/persistence/files/DataService.mjs');
    const dataDir = process.env.DAYSIDE_DATA_PATH || resolveDataDir();
    const refusal = rootRefusal(dataDir, 'tools/cli/service-key.cli.mjs');
    if (refusal) throw new Error(refusal);
    const configService = await createConfigService(dataDir, { secretsProviderFactory: createSecretsProvider });
    const keys = createServiceKeys({ dataService: new DataService({ configService }), householdId: configService.getDefaultHouseholdId() });
    await main(process.argv.slice(2), { keys });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
