#!/usr/bin/env node
/**
 * The server's half of pairing a screen from its installer: no code, nobody at the screen.
 *
 * Run it where the server runs. It takes the public key the screen made, which is no
 * secret. `pair-screens` calls it. __docs/reference/iam/shared-screens.md
 */
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { rootRefusal } from './_dataOwner.mjs';
import { SHARED_SCREEN_AREAS, sharedScreenAreas, sharedScreenGrants } from '#apps/auth/sharedScreen.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { NodeServiceCredentialSecrets, YamlServiceCredentialStore } from '#adapters/auth/YamlServiceCredentialStore.mjs';

const usage = `Usage: screen-key list
       screen-key pair <screen> --key <public key> [--areas media,home:use]
       screen-key remove <screen>
Areas: ${SHARED_SCREEN_AREAS.join(', ')}. Add :use where people may also operate it.
Without --areas a screen keeps the areas it had.`;

export function parseAreas(text) {
  if (text === undefined) return null;
  return text.split(',').map(part => {
    const [id, use, ...rest] = part.trim().split(':');
    if (!SHARED_SCREEN_AREAS.includes(id) || rest.length || ![undefined, 'use'].includes(use)) throw new Error(`Unknown area: ${part}\n${usage}`);
    return { id, act: use === 'use' };
  });
}

export function createScreenKeys({ dataService, householdId, screens, clock = Date.now }) {
  // Whoever can run this can already write these files.
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ dataService, householdIds: () => [householdId] }),
    secrets: new NodeServiceCredentialSecrets(), now: clock, runManagementAuthorized: (_request, effect) => effect(),
  });
  const ctx = { householdId, actor: { kind: 'operator', id: 'local-operator' } };
  const known = id => {
    if (!screens().includes(id)) throw new Error(`No screen named ${id}. Add it under Devices first.`);
    return id;
  };
  return {
    async list() {
      const rows = await registry.stations({ householdId, ids: screens() });
      return rows.map(({ id, credentialId = null, grants }) => ({ id, credentialId, areas: grants ? sharedScreenAreas(grants) : [] }));
    },
    async pair(id, { publicKey, areas }) {
      const grants = areas && sharedScreenGrants(known(id), areas);
      if (areas && !grants) throw new Error(usage);
      const { credentialId } = await registry.enrollStation({ ctx, householdId, id: known(id), grants, publicKey });
      return { householdId, credentialId };
    },
    async remove(id) {
      const [{ credentialId, version }] = await registry.stations({ householdId, ids: [known(id)] });
      if (!credentialId) throw new Error(`${id} is not paired.`);
      await registry.revoke({ ctx, householdId, credentialId, expectedVersion: version });
    },
  };
}

export async function main(argv, { keys, output = process.stdout }) {
  const { positionals: [command, id, ...rest], values } = parseArgs({ args: argv, allowPositionals: true,
    options: { key: { type: 'string' }, areas: { type: 'string' } } });
  const valid = { list: !id, pair: id && values.key, remove: Boolean(id) }[command];
  if (!valid || rest.length) throw new Error(usage);
  if (command === 'list') {
    for (const row of await keys.list()) {
      output.write(`${row.id}\t${row.credentialId ? row.areas.map(area => area.id + (area.act ? ':use' : '')).join(',') : 'not paired'}\n`);
    }
  } else if (command === 'pair') {
    output.write(JSON.stringify(await keys.pair(id, { publicKey: values.key, areas: parseAreas(values.areas) })) + '\n');
  } else {
    await keys.remove(id);
    output.write(`${id}: removed\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { resolveDataDir } = await import('./_bootstrap.mjs');
    const { createConfigService } = await import('#system/config/index.mjs');
    const { createSecretsProvider } = await import('#adapters/secrets/createSecretsProvider.mjs');
    const { DataService } = await import('#adapters/persistence/files/DataService.mjs');
    const { pairableScreens } = await import('#apps/auth/sharedScreen.mjs');
    const dataDir = process.env.DAYSIDE_DATA_PATH || resolveDataDir();
    const refusal = rootRefusal(dataDir, 'tools/cli/screen-key.cli.mjs');
    if (refusal) throw new Error(refusal);
    const configService = await createConfigService(dataDir, { secretsProviderFactory: createSecretsProvider });
    const householdId = configService.getDefaultHouseholdId();
    const keys = createScreenKeys({ dataService: new DataService({ configService }), householdId,
      screens: () => pairableScreens(configService.getHouseholdDevices(householdId)).map(row => row.id) });
    await main(process.argv.slice(2), { keys });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
