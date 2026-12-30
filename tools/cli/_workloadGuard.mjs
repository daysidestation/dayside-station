import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readYamlFromPath, resolveYamlPath } from '#system/utils/FileIO.mjs';
import { readIdentityOperator } from './_identityOperator.mjs';

function scopedRoot(root) {
  const homes = readdirSync(root).filter(name => /^household(?:-|$)/.test(name));
  if (homes.length !== 1) return true;
  const path = resolveYamlPath(join(root, 'system/config/auth'));
  if (!path) return false;
  const auth = readYamlFromPath(path);
  return auth?.iam?.release_revision !== undefined ||
    Object.values(auth?.iam?.households ?? {}).some(home => home?.sessions === 'scoped');
}

export async function guardLocalWorkload(operation, env, fetchImpl, parsed, bootstrap) {
  const roots = new Set([env.DAYSIDE_DATA_PATH,
    env.DAYSIDE_BASE_PATH && join(env.DAYSIDE_BASE_PATH, 'data'),
    existsSync('/usr/src/app/data') && '/usr/src/app/data'].filter(Boolean));
  const inventory = operation === 'identity-access inventory';
  if (!roots.size && !inventory) throw new Error('CLI requires an explicit installation data root');
  if (roots.size && ![...roots].some(scopedRoot)) return;
  const request = await readIdentityOperator(env, fetchImpl);
  if (inventory) {
    const reply = await request('authorize-cli', { operation });
    if (reply.authorized !== true) throw new Error('CLI unavailable');
    // Retain the original surface-inventory proof check independently.
    await request('surface-inventory', null);
    return;
  }
  const dataRoot = bootstrap.resolveDataDir();
  if ([...roots].some(root => root !== dataRoot) || env.DSCLI_BACKEND_URL || parsed.flags.direct) {
    throw new Error('Scoped CLI rejects alternate roots and providers');
  }
  const cfg = await bootstrap.getConfigService();
  const householdId = cfg.getDefaultHouseholdId();
  if (!householdId || cfg.getDataDir() !== dataRoot) throw new Error('Scoped CLI data root mismatch');
  let personId = null;
  if (['health', 'life'].includes(parsed.subcommand)) {
    personId = parsed.flags.user ?? env.DSCLI_USER_ID;
    if (typeof personId !== 'string' || !personId.trim()) throw new Error('Scoped CLI requires an explicit user');
    parsed.flags.user = personId;
  }
  const reply = await request('authorize-cli', { operation, householdId, dataRoot, personId });
  if (reply.authorized !== true) throw new Error('CLI unavailable');
  return householdId;
}
