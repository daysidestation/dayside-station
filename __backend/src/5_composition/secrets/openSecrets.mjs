// __backend/src/5_composition/secrets/openSecrets.mjs

import { createConfigService } from '#system/config/index.mjs';
import { legacyCredentialHousehold } from '../access/browserCutover.mjs';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { createSecretsProvider } from '#adapters/secrets/createSecretsProvider.mjs';

/**
 * A ConfigService over the configured secrets provider, built exactly as the
 * server builds it, for command-line tools. Not the process singleton: a CLI
 * that already called initConfigService keeps its own.
 *
 * @param {object} opts
 * @param {string} opts.dataDir
 * @param {object} [opts.env=process.env]
 * @param {object} [opts.logger]
 * @returns {Promise<import('#system/config/ConfigService.mjs').ConfigService>}
 */
export async function openSecrets({ dataDir, env = process.env, logger } = {}) {
  if (!dataDir) throw new Error('openSecrets requires dataDir');
  const configService = await createConfigService(dataDir, {
    secretsProviderFactory: (dir, systemConfig) => createSecretsProvider(dir, systemConfig, { env, logger }),
  });
  configureLegacyCliCredentials(configService);
  return configService;
}

/** Resolve the sole legacy household for standalone commands. */
export function configureLegacyCliCredentials(configService) {
  const ids = configService.getAllHouseholdIds();
  if (ids.length !== 1) return;
  const dataService = new DataService({ configService });
  const iam = dataService.system.readStrict('config/auth')?.iam;
  configService.setLegacyCredentialHousehold(legacyCredentialHousehold(ids, iam));
}

export default openSecrets;
