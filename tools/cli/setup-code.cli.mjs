#!/usr/bin/env node
/**
 * Issue the one-time code that sets up a new station: it creates the household
 * in an empty data folder, or sets the first password of a household from files.
 *
 *   node tools/cli/setup-code.cli.mjs [--username NAME]
 *
 * Works only while no account has a password. Being able to run this against the
 * station's data is the proof of control; the web page can only use the code.
 */
import { existsSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createConfigService } from '#system/config/index.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createSecretsProvider } from '#adapters/secrets/createSecretsProvider.mjs';
import { DataServiceAuthAccountRepository } from '#adapters/auth/DataServiceAuthAccountRepository.mjs';
import { NodeAuthenticationPrimitives } from '#adapters/auth/NodeAuthenticationPrimitives.mjs';
import { YamlSetupClaimStore } from '#adapters/auth/YamlSetupClaimStore.mjs';
import { AuthService } from '#apps/auth/AuthService.mjs';
import { SetupClaims } from '#apps/auth/SetupClaims.mjs';
import { createHouseholdSetup, isEmptyInstall } from '#composition/setupBoot.mjs';

export async function issueSetupCode({ dataDir, username = null }) {
  if (isEmptyInstall(dataDir)) {
    if (!username) throw new Error('This data folder is empty. Choose the administrator\'s username: add --username NAME');
    return createHouseholdSetup(dataDir).prepare(username);
  }
  const configService = await createConfigService(dataDir, { secretsProviderFactory: createSecretsProvider });
  const dataService = new DataService({ configService });
  const authentication = new NodeAuthenticationPrimitives();
  const auth = new AuthService({
    accounts: new DataServiceAuthAccountRepository({ dataService, configService }), authentication,
    setupClaims: new SetupClaims({ store: new YamlSetupClaimStore({ dataService }), authentication }),
  });
  const profiles = configService.getAllUserProfiles();
  // Same choice as the sign-in page: the first profile with the sysadmin role.
  const name = username ?? [...profiles].find(([, profile]) => (profile.roles || []).includes('sysadmin'))?.[0];
  return auth.prepareClaim(name, profiles.get(name));
}

function parse(argv) {
  if (argv.length === 0) return {};
  if (argv.length === 2 && argv[0] === '--username' && argv[1]) return { username: argv[1] };
  return null;
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (!options) {
    process.stderr.write('Usage: node tools/cli/setup-code.cli.mjs [--username NAME]\n');
    return 2;
  }
  const inContainer = existsSync('/.dockerenv');
  if (!inContainer && !process.env.DAYSIDE_BASE_PATH) {
    process.stderr.write('Set DAYSIDE_BASE_PATH to the folder that contains data/.\n');
    return 2;
  }
  const dataDir = inContainer ? '/usr/src/app/data' : `${process.env.DAYSIDE_BASE_PATH}/data`;
  // A file created by root would be unwritable for the server.
  if (process.getuid?.() === 0 && statSync(dataDir).uid !== 0) {
    process.stderr.write('Run this as the user that owns the data folder. In Docker: docker compose exec -u node dayside-station node tools/cli/setup-code.cli.mjs\n');
    return 2;
  }
  const { username, code, expiresAt } = await issueSetupCode({ dataDir, ...options });
  process.stdout.write(`Username:   ${username}\nSetup code: ${code}\nWorks once, until ${new Date(expiresAt).toLocaleTimeString()}. Enter it on the station's page in a browser.\n`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().then(code => { process.exitCode = code; }, error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
