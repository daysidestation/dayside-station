// Pair one device with fresh control credentials, or renew them, and save them.
//   enroll.mjs <device> first|renew <pending-dir>
// Reads and writes the secret with the developer's own `infisical login`.
// The pending pair stays on disk until the saved copy has been read back, so an
// interrupted run is finished by running the same command again.
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { parse, parseDocument } from 'yaml';
import { trust } from './trust.mjs';
import { deviceSetup, readDevice, runAdb } from './device-setup.mjs';

const run = promisify(execFile);
const digest = token => createHash('sha256').update(token).digest('hex');
const PAIR = 'dev.daysidestation.dayside.shell.PairControl';

/** The credentials file with this device's pair replaced, and every alias of the same host. */
export function withPair(text, device, pair) {
  const doc = parseDocument(text);
  const all = doc.toJS();
  const host = all?.[device]?.host;
  if (!host) throw new Error('unknown device in private credentials');
  for (const [id, entry] of Object.entries(all)) {
    if (entry?.host !== host) continue;
    doc.setIn([id, 'controlToken'], pair.controlToken);
    doc.setIn([id, 'recoveryToken'], pair.recoveryToken);
    doc.deleteIn([id, 'token']);
  }
  return doc.toString();
}

const holds = (text, device, pair) => {
  const entry = parse(text)?.[device];
  return entry?.controlToken === pair.controlToken && entry?.recoveryToken === pair.recoveryToken;
};

export async function enroll({ device, mode, dir }, { adb, load, save, setup, request = fetch, log = console.log }) {
  if (!/^[a-z][a-z0-9-]*$/.test(device ?? '') || !['first', 'renew'].includes(mode) || !dir) {
    throw new Error('usage: enroll.mjs <device> first|renew <pending-dir>');
  }
  const current = parse(await load())?.[device];
  if (!current?.host) throw new Error('unknown device in private credentials');
  if (mode === 'renew' && !current.recoveryToken) throw new Error(`${device} was never enrolled: use "first"`);
  const serial = `${current.host}:5555`;
  const file = join(dir, `${device}.json`);
  // The ADB tunnel when there is one. Otherwise the lifeline over the home network, which can
  // renew a pair or finish one the device already holds, and can never start a first pairing.
  await adb(['connect', serial]).catch(() => {});
  const tunnel = await adb(['-s', serial, 'forward', 'tcp:0', 'tcp:8781']).then(out => out.trim(), () => null);
  if (!tunnel) log(`${device}: no ADB, using the home network`);
  try {
    const step = action => trust([action, device, file, tunnel ?? '8781'],
      { request, active: async () => current, host: tunnel ? '127.0.0.1' : current.host });
    const resumed = existsSync(file);
    if (!resumed) await trust(['generate', device, file]);
    const pair = JSON.parse(readFileSync(file, 'utf8'));
    const live = resumed && await step('verify').then(() => true, () => false);
    if (!live) {
      if (mode === 'first') {
        if (!tunnel) throw new Error('a first pairing needs ADB, and the device does not answer it');
        const out = await adb(['-s', serial, 'shell', 'am', 'broadcast',
          '-n', `dev.daysidestation.dayside.${device}/${PAIR}`, '-a', 'dayside.control.STAGE',
          '--es', 'control', digest(pair.controlToken), '--es', 'recovery', digest(pair.recoveryToken)]);
        if (!/result=1\b/.test(out)) throw new Error('the device did not accept the pairing');
      } else await step('stage');
      await step('commit');
      await step('verify');
    }
    log(`${device}: the device accepts the new credentials`);
    // Read again just before writing: another device may have been saved meanwhile.
    await save(withPair(await load(), device, pair));
    if (!holds(await load(), device, pair)) throw new Error('the saved copy does not match; run the same command again');
    unlinkSync(file);
    log(`${device}: saved`);
    // A first pairing follows a fresh install, often on a device that was just reset.
    if (mode === 'first') await setup?.({ device, controlToken: pair.controlToken }, current.host);
  } finally {
    if (tunnel) await adb(['-s', serial, 'forward', '--remove', `tcp:${tunnel}`]).catch(() => {});
  }
}

function infisical(env = process.env) {
  if (!env.INFISICAL_PROJECT_ID) throw new Error('set INFISICAL_PROJECT_ID');
  const args = ['--projectId', env.INFISICAL_PROJECT_ID, '--env', env.DAYSIDE_INFISICAL_ENV || 'prod',
    '--path', env.DAYSIDE_INFISICAL_PATH || '/home/dayside-android', '--silent'];
  if (env.DAYSIDE_INFISICAL_DOMAIN) args.push('--domain', env.DAYSIDE_INFISICAL_DOMAIN);
  const call = async words => {
    try { return (await run('infisical', words, { timeout: 30000 })).stdout; }
    catch { throw new Error(`infisical ${words[1]} failed`); } // its own message can hold the value
  };
  return {
    load: () => call(['secrets', 'get', 'DAYSIDE_ANDROID_PRIVATE', ...args, '--plain']),
    save: async text => {
      const dir = mkdtempSync(join(tmpdir(), 'dayside-save-'));
      try {
        const path = join(dir, 'private.yml');
        writeFileSync(path, text, { mode: 0o600 });
        await call(['secrets', 'set', `DAYSIDE_ANDROID_PRIVATE=@${path}`, ...args]);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    },
  };
}

/** Puts back what the device file's `setup:` lists. The pairing is already saved, so a problem here is reported, not thrown. */
async function setUp({ device, controlToken }, host) {
  try {
    const file = readDevice(device);
    // Android offers our app as a home app only once the app itself has switched that on.
    if (file.setup?.home) {
      await fetch(`http://${host}:${file.control.port}/lockdown/home`, { method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { 'X-Dayside-Token': controlToken, 'Content-Type': 'application/json' }, body: '{"enabled":true}' })
        .then(response => { if (!response.ok) console.error(`${device}: the app did not offer itself as the home app (${response.status})`); });
    }
    if (!await deviceSetup({ device: file, mode: 'apply' }, { adb: runAdb })) console.error(`${device}: the setup is not complete, see the ✗ lines`);
  } catch (error) { console.error(`${device}: paired, but its setup was not applied: ${error.message}`); }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [device, mode, dir] = process.argv.slice(2);
  const adb = async args => (await run('adb', args, { timeout: 20000 })).stdout;
  Promise.resolve().then(() => enroll({ device, mode, dir }, { adb, setup: setUp, ...infisical() })).catch(error => {
    console.error(`${error.message || 'the device refused a step'}. Nothing is lost: run the same command again.`);
    process.exitCode = 1;
  });
}
