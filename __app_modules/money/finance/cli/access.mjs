import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { readFile } from '#system/utils/FileIO.mjs';

// DAYSIDE_BASE_PATH from the repo-root .env, the way the media CLIs find it.
function readRepoDotEnv(key) {
  const file = fileURLToPath(new URL('../../../../.env', import.meta.url));
  try {
    const text = readFile(file);
    return text !== null ? dotenv.parse(text)[key] || undefined : undefined;
  } catch { return undefined; }
}

/**
 * Buxfer credentials without the app server or the bootstrap chain: env first,
 * else the household `buxfer` credential from the secrets provider of the data dir.
 */
export async function readBuxferCredsDirect({ env = process.env, openSecretsFn = null } = {}) {
  if (env.BUXFER_EMAIL && env.BUXFER_PASSWORD) {
    return { email: env.BUXFER_EMAIL, password: env.BUXFER_PASSWORD };
  }
  const base = env.DAYSIDE_BASE_PATH || (env === process.env ? readRepoDotEnv('DAYSIDE_BASE_PATH') : undefined);
  const dataDir = env.DAYSIDE_DATA_PATH || (base ? `${base}/data` : null);
  if (!dataDir) {
    throw new Error('Buxfer credentials missing: set BUXFER_EMAIL+BUXFER_PASSWORD or DAYSIDE_BASE_PATH.');
  }
  const open = openSecretsFn || (await import('#composition/secrets/openSecrets.mjs')).openSecrets;
  let auth;
  try { auth = (await open({ dataDir, env })).getHouseholdAuth('buxfer'); }
  catch (err) {
    throw new Error(`Buxfer credentials unreadable from the secrets provider (${err.message}).`);
  }
  if (!auth?.email || !auth?.password) {
    throw new Error('Buxfer credentials missing: the household `buxfer` credential needs email + password.');
  }
  return { email: auth.email, password: auth.password };
}

export async function createFinanceAccess({ getConfigService, getHttpClient, householdId }) {
    const cfg = await getConfigService();
    const auth = cfg.getHouseholdAuth('buxfer', householdId);
    if (!auth?.email || !auth?.password) {
      throw new Error('Buxfer credentials missing (the household `buxfer` credential requires email + password).');
    }
    const { BuxferAdapter } = await import('../server/adapters/BuxferAdapter.mjs');
    return new BuxferAdapter(
      { email: auth.email, password: auth.password },
      { httpClient: getHttpClient() },
    );
}
export async function createDirectFinanceAccess({ getHttpClient }) {
  const auth = await readBuxferCredsDirect();
  const { BuxferAdapter } = await import('../server/adapters/BuxferAdapter.mjs');
  return new BuxferAdapter(
    { email: auth.email, password: auth.password },
    { httpClient: getHttpClient() },
  );
}
