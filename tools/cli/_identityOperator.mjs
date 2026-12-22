import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import path from 'node:path';

const operatorError = message => new Error(message);
const keyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const codePattern = /^[a-z][a-z0-9_]{0,80}$/;

function localOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw operatorError('An explicit local operator listener is required'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || !url.port || url.origin !== value) {
    throw operatorError('The operator listener must be an exact loopback origin with a port');
  }
  return url.origin;
}

async function readPrivateKey(keyFile, dataPaths) {
  let handle;
  try {
    if (typeof keyFile !== 'string' || !path.isAbsolute(keyFile)) throw operatorError('Invalid key path');
    for (const directory of dataPaths.filter(Boolean)) {
      const resolved = path.relative(await realpath(directory), await realpath(keyFile));
      if (!resolved || (!path.isAbsolute(resolved) && resolved !== '..' && !resolved.startsWith('..' + path.sep))) {
        throw operatorError('The operator key is inside the data tree');
      }
    }
    handle = await open(keyFile, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 256 || (stat.mode & 0o077) !== 0 || (process.getuid && process.getuid() !== stat.uid)) {
      throw operatorError('Invalid key permissions');
    }
    const key = (await handle.readFile('utf8')).trim();
    if (!keyPattern.test(key)) throw operatorError('Invalid key format');
    return key;
  } catch {
    throw operatorError('A private operator key file outside the synced data tree is required');
  } finally {
    await handle?.close();
  }
}

export const requiresRecoveryKey = operation => operation === 'recover-owner' || operation === 'recover-factor';

export async function readIdentityOperator(env, fetch) {
  const origin = localOrigin(env.DAYSIDE_OPERATOR_URL);
  const key = await readPrivateKey(env.DAYSIDE_OPERATOR_KEY_FILE, [env.DAYSIDE_DATA_PATH, env.DAYSIDE_BASE_PATH]);
  return async function request(operation, body) {
    const emergency = requiresRecoveryKey(operation);
    const offline = emergency && await readPrivateKey(env.DAYSIDE_RECOVERY_KEY_FILE, [env.DAYSIDE_DATA_PATH, env.DAYSIDE_BASE_PATH]);
    const response = await fetch(`${origin}/${operation}`, {
      method: body === null ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { ...(offline && { 'X-Dayside-Recovery-Key': offline }), 'X-Dayside-Operator-Key': key, ...(body !== null && { 'Content-Type': 'application/json' }) },
      ...(body !== null && { body: JSON.stringify(body) }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result || typeof result !== 'object' || Array.isArray(result)) {
      const reason = codePattern.test(result?.code ?? '') ? ` ${result.code}` : '';
      throw operatorError(`Operator request returned ${response.status}${reason}`);
    }
    return result;
  };
}
