// The device fleet (host + token per device) from the secrets provider: household
// credential `dayside-android`, read from the data dir the CLI resolves.
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { androidToken } from '#shared/contracts/androidCredentials.mjs';

async function openSecrets(options) {
  const provider = await import('#composition/secrets/openSecrets.mjs');
  return provider.openSecrets(options);
}

export async function fleetFromProvider({ env = process.env, open = openSecrets } = {}) {
  const dataDir = env.DAYSIDE_DATA_PATH || (env.DAYSIDE_BASE_PATH ? `${env.DAYSIDE_BASE_PATH}/data` : null);
  if (!dataDir) {
    throw new Error('no tokens: set DAYSIDE_ANDROID_TOKENS (a file), or DAYSIDE_BASE_PATH so the household dayside-android credential can be read');
  }
  let fleet;
  try {
    fleet = (await open({ dataDir, env })).getHouseholdAuth('dayside-android');
  } catch (e) {
    throw new Error(`secrets provider unavailable (${e?.code === 'malformed' ? 'malformed' : 'error'})`);
  }
  if (!fleet || typeof fleet !== 'object') throw new Error('the household dayside-android credential is not set');
  return fleet;
}

function readTokens(path) {
  try {
    return parse(readFileSync(path, 'utf8'), { logLevel: 'error' });
  } catch (e) {
    const line = e?.linePos?.[0]?.line;
    if (line) throw new Error(`tokens file is not valid YAML (line ${line})`);
    throw new Error(e?.code === 'ENOENT' ? 'the tokens file does not exist' : 'tokens file could not be read');
  }
}

export function operatorDependencies({ env = process.env, open, out = console } = {}) {
  let snapshot;
  const secrets = new Set();
  async function entryFor(id) {
    snapshot ??= env.DAYSIDE_ANDROID_TOKENS ? readTokens(env.DAYSIDE_ANDROID_TOKENS) : await fleetFromProvider({ env, open });
    const entry = snapshot?.[id];
    if (!entry) throw new Error('unknown device in private credentials');
    const token = androidToken(entry);
    if (typeof token !== 'string' || !token.trim() ||
        (entry.recoveryToken && (typeof entry.recoveryToken !== 'string' || !entry.recoveryToken.trim()))) {
      throw new Error('missing or invalid device credentials');
    }
    secrets.add(token);
    if (entry.recoveryToken) secrets.add(entry.recoveryToken);
    return entry;
  }
  const clean = text => [...secrets].sort((a, b) => b.length - a.length)
    .reduce((line, token) => line.replaceAll(token, '[token]'), String(text));
  return {
    credentialsFor: async id => androidToken(await entryFor(id)),
    recoveryFor: async id => (await entryFor(id)).recoveryToken,
    hostFor: async id => (await entryFor(id)).host,
    out: line => out.log(clean(line)),
    output: { log: line => out.log(clean(line)), error: line => out.error(clean(line)) },
  };
}

export async function runOperator(main) {
  const deps = operatorDependencies();
  try {
    process.exitCode = await main(process.argv.slice(2), deps);
  } catch (e) {
    deps.output.error('✗ ' + (e.message || e));
    process.exitCode = 1;
  }
}
