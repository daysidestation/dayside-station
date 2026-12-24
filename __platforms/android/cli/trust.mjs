import { randomBytes, createHash } from 'node:crypto';
import { openSync, closeSync, fstatSync, fsyncSync, readFileSync, writeFileSync, constants } from 'node:fs';
import { pathToFileURL } from 'node:url';

const secret = () => randomBytes(32).toString('base64url');
const digest = token => createHash('sha256').update(token).digest('hex');

function pending(file, device, generate) {
  const fd = openSync(file, generate ? 'wx' : constants.O_RDONLY | constants.O_NOFOLLOW, 0o600);
  try {
    if (generate) {
      const pair = { device, controlToken: secret(), recoveryToken: secret() };
      writeFileSync(fd, JSON.stringify(pair));
      fsyncSync(fd);
      return pair;
    }
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.mode & 0o077 || stat.uid !== process.getuid()) throw new Error();
    const pair = JSON.parse(readFileSync(fd, 'utf8'));
    if (pair.device !== device || pair.controlToken === pair.recoveryToken ||
        ![pair.controlToken, pair.recoveryToken].every(t => typeof t === 'string' && /^[\w-]{43}$/.test(t))) throw new Error();
    return pair;
  } finally {
    closeSync(fd);
  }
}

export async function trust([action, device, file, port, ...extra], { request = fetch, active, host = '127.0.0.1' } = {}) {
  if (!device || !file || extra.length) throw new Error();
  if (action === 'generate' && !port) {
    const pair = pending(file, device, true);
    return `control ${digest(pair.controlToken)}\nrecovery ${digest(pair.recoveryToken)}`;
  }
  if (!['stage', 'commit', 'verify', 'revoke'].includes(action) ||
      !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Error();
  const pair = action === 'revoke' ? null : pending(file, device, false);
  const auth = action === 'stage' || action === 'revoke' ? await active(device) : pair;
  const headers = { 'X-Dayside-Token': auth.recoveryToken };
  if (action === 'stage') {
    headers['X-Dayside-Control-Hash'] = digest(pair.controlToken);
    headers['X-Dayside-Recovery-Hash'] = digest(pair.recoveryToken);
  }
  if (action === 'commit') headers['X-Dayside-Control'] = pair.controlToken;
  const verify = action === 'verify';
  const path = verify ? '/status' : '/trust/' + action;
  const res = await request(`http://${host}:${port}${path}`, {
    headers, method: verify ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (res.status !== 200) throw new Error();
  return action + ' acknowledged';
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { operatorDependencies } = await import('../../../tools/cli/androidOperator.mjs');
  const { credentialsFor, recoveryFor } = operatorDependencies();
  const active = async device => {
    const controlToken = await credentialsFor(device);
    const recoveryToken = await recoveryFor(device);
    if (!recoveryToken || controlToken === recoveryToken) throw new Error();
    return { controlToken, recoveryToken };
  };
  trust(process.argv.slice(2), { active }).then(console.log).catch(() => {
    console.error('Trust operation unconfirmed. Keep both credentials and verify before retrying.');
    process.exitCode = 1;
  });
}
