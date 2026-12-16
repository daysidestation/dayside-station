import { resolve, sep } from 'node:path';
import { AccountFactors } from '#apps/auth/AccountFactors.mjs';
import { NodeFactorVerifier } from '#adapters/auth/NodeFactorVerifier.mjs';
import { FileAccountFactorRepository } from '#adapters/auth/FileAccountFactorRepository.mjs';

export function createAccountFactors({ config, directory, dataRoot, clock = Date.now }) {
  if (config?.enabled !== true) return null;
  if (dataRoot && (resolve(config.directory) + sep).startsWith(resolve(dataRoot) + sep)) {
    throw new Error('Factor storage must be outside the synced data root');
  }
  const origins = new Map(Object.entries(config.origins ?? {}));
  if (!origins.size) throw new Error('Missing factor origins');
  for (const [origin, rpId] of origins) {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin || url.hostname !== rpId) {
      throw new Error('Expected an exact HTTPS origin and matching host RP ID');
    }
  }
  return new AccountFactors({
    repository:new FileAccountFactorRepository(config.directory),
    verifier:new NodeFactorVerifier(), directory, origins, clock,
  });
}
