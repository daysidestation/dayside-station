/**
 * `dscli device update`: build a Linux package from pushed code, sign it, send it through the station and watch the
 * device take it. The device's own root helper decides whether to install (__platforms/linux/host/dayside-update.py).
 */
import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// A proxy in front of the station may refuse more in one request.
const PART = 32 * 1024 * 1024;

/** The newest pushed commit this folder holds exactly, or why it does not. */
export function pushedCommit(root, git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()) {
  if (git('status', '--porcelain', '--untracked-files=no')) throw new Error('This folder has changes that are not committed');
  const commit = git('rev-parse', 'HEAD');
  git('fetch', '-q', 'origin', 'main');
  try { git('merge-base', '--is-ancestor', commit, 'origin/main'); } catch { throw new Error('This commit is not pushed to main'); }
  return commit;
}

/** The private key, from Infisical into memory only. Its project must be one the station cannot read. */
export function signingKey(env = process.env, run = execFileSync) {
  const project = env.DAYSIDE_SIGNING_PROJECT_ID;
  if (!project) throw new Error('Set DAYSIDE_SIGNING_PROJECT_ID to the Infisical project that holds DAYSIDE_LINUX_SIGNING_KEY');
  const pem = run('infisical', ['secrets', 'get', 'DAYSIDE_LINUX_SIGNING_KEY', '--projectId', project, '--env', env.DAYSIDE_INFISICAL_ENV || 'prod',
    ...(env.DAYSIDE_INFISICAL_DOMAIN ? ['--domain', env.DAYSIDE_INFISICAL_DOMAIN] : []), '--plain', '--silent'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('The signing key must be ECDSA P-256');
  return key;
}

export function signed({ bytes, target, key, now = Date.now() }) {
  const statement = JSON.stringify({ target, digest: createHash('sha256').update(bytes).digest('hex'), size: bytes.length, builtAt: Math.floor(now / 1000) });
  return { statement, signature: sign('sha256', Buffer.from(statement), key).toString('base64') };
}

export function buildPackage({ root, target, devices }) {
  const out = mkdtempSync(join(tmpdir(), 'dayside-package-'));
  const { path, digest } = JSON.parse(execFileSync(process.execPath, [join(root, 'tools/cli/device.cli.mjs'), 'build', target, '--devices', devices, '--out', out],
    { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'inherit'] }));
  return { bytes: readFileSync(path), digest };
}

/**
 * @param {object} deps
 * @param {(action: string, params: object) => Promise<object>} deps.send a command for the device, answering a `state`
 * @param {(digest: string, at: number, part: Buffer) => Promise<object>} deps.put
 * @param {() => Promise<object|undefined>} deps.last how the device says its last update went
 */
export async function update({ id, back, prepare, send, put, last, say = () => {}, pause = sleep, limitMs = 720_000, clock = Date.now }) {
  const before = await last();
  let params = { back: true };
  if (!back) {
    const { bytes, statement, signature } = await prepare();
    const { digest } = JSON.parse(statement);
    say(`sending ${Math.round(bytes.length / 1e6)} MB`);
    for (let at = 0, tries = 0; at < bytes.length;) {
      const answer = await put(digest, at, bytes.subarray(at, at + PART));
      if (!answer.ok && (answer.size === undefined || ++tries > 5)) throw new Error('the station did not take the package: ' + answer.error);
      at = answer.size;
    }
    params = { statement, signature };
  }
  say(back ? 'asking it to go back' : 'asking it to install');
  const answer = await send('update', params);
  // No answer can mean that the switch came first. The report says how it went.
  if (!['done', 'no_answer'].includes(answer.state)) return { id, ok: false, ...answer };
  let told = null;
  for (const end = clock() + limitMs; clock() < end; await pause(5_000)) {
    const now = await last().catch(() => undefined);
    if (!now || (now.at === before?.at && now.state === before?.state)) continue;
    if (now.state !== told) say(told = now.state);
    if (['running', 'refused'].includes(now.state)) return { id, ok: now.state === 'running', ...now };
  }
  return { id, ok: false, state: 'no_answer', error: 'It has not said how the update went. See `dscli device status`' };
}
