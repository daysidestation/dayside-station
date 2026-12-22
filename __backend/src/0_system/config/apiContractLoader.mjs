import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';
import { readYamlFromPath, resolveRealPathStrict } from '../utils/FileIO.mjs';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));

export function isContractOwnerPath(owner) {
  return typeof owner === 'string' && /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(owner)
    && !owner.split('/').some(segment => ['.', '..'].includes(segment));
}

/** Installed owners are named by the composition root; no directory scanning.
 * Return source declarations intact for the compiler's shared validation and
 * expansion boundary. The file loader never infers operations from mounts.
 */
export function loadContractManifests(owners) {
  const root = resolveRealPathStrict(repoRoot);
  return owners.map(owner => {
    if (!isContractOwnerPath(owner)) throw new Error('Invalid contract owner path');
    const path = resolveRealPathStrict(resolve(root, owner, 'api.contract.yml'));
    if (!path.startsWith(root + sep)) throw new Error('Contract owner escapes installed repository');
    const declaration = readYamlFromPath(path);
    if (declaration?.owner !== owner) throw new Error('Contract owner does not match installed owner');
    return declaration;
  });
}
