// The device fleet (host + token per device) from the secrets provider: household
// credential `dayside-android`, read from the data dir the CLI resolves.
import { openSecrets } from '#composition/secrets/openSecrets.mjs';

export async function fleetFromProvider({ env = process.env, open = openSecrets } = {}) {
  const dataDir = env.DAYSIDE_DATA_PATH || (env.DAYSIDE_BASE_PATH ? `${env.DAYSIDE_BASE_PATH}/data` : null);
  if (!dataDir) {
    throw new Error('no tokens: set DAYSIDE_ANDROID_TOKENS (a file), or DAYSIDE_BASE_PATH so the household dayside-android credential can be read');
  }
  let fleet;
  try {
    fleet = (await open({ dataDir, env })).getHouseholdAuth('dayside-android');
  } catch (e) {
    throw new Error(`secrets provider unavailable (${e?.code || e?.name || 'error'})`);
  }
  if (!fleet || typeof fleet !== 'object') throw new Error('the household dayside-android credential is not set');
  return fleet;
}
