import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readYamlFromPath, resolveRealPathStrict } from '../utils/FileIO.mjs';
import { isContractOwnerPath, registryEntries, registeredSources, registryPath } from './apiRegistry.mjs';

export { isContractOwnerPath };

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));

function installedYaml(root, source) {
  const path = resolve(root, source);
  if (resolveRealPathStrict(path) !== path) throw new Error('Contract path escapes installed location');
  return readYamlFromPath(path);
}

/** Installed owners are named by the composition root; no directory scanning.
 * Return source declarations intact for the compiler's shared validation and
 * expansion boundary. The file loader never infers operations from mounts.
 */
export function loadContractManifests(owners, installation = repoRoot) {
  const root = resolveRealPathStrict(installation);
  const sources = registeredSources(registryEntries(installedYaml(root, registryPath)));
  return owners.map(owner => {
    if (!isContractOwnerPath(owner)) throw new Error('Invalid contract owner path');
    if (!sources.has(owner)) throw new Error('Unregistered installed owner ' + owner);
    const declaration = installedYaml(root, sources.get(owner));
    if (declaration?.owner !== owner) throw new Error('Contract owner does not match installed owner');
    return declaration;
  });
}
