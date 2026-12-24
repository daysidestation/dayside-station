#!/usr/bin/env node
/**
 * device-keys: list, confirm and revoke the Keystore keys household devices enroll,
 * and mark a device lost or found.
 *
 *   node tools/cli/device-keys.cli.mjs list [deviceId]
 *   node tools/cli/device-keys.cli.mjs confirm <deviceId> <keyId> [--by <name>]
 *   node tools/cli/device-keys.cli.mjs revoke <deviceId> <keyId> [--reason <text>] [--by <name>]
 *   node tools/cli/device-keys.cli.mjs lost|found <deviceId> [--by <name>]
 *
 * Works on the household key file directly (`household/device-trust/keys.yml` in
 * the data directory: /usr/src/app/data in the container, $DAYSIDE_DATA_PATH or
 * $DAYSIDE_BASE_PATH/data elsewhere; --keys <path without .yml> overrides). The
 * backend reads that file on every proof, so a confirmed key counts at once. It
 * starts nothing else: no backend, no device. Prints no key material.
 *
 * Reference: __docs/reference/device-trust/README.md
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileExists } from '#system/utils/FileIO.mjs';
import { createDeviceTrustModule } from '../server/public.mjs';

const USAGE = `usage:
  device-keys list [deviceId]
  device-keys confirm <deviceId> <keyId> [--by <name>]
  device-keys revoke <deviceId> <keyId> [--reason <text>] [--by <name>]
  device-keys lost|found <deviceId> [--by <name>]   (sessions it holds end only when Admin marks it)
  options: --keys <path to keys file, without .yml>`;

function parse(argv) {
  const positional = [];
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      options[arg.slice(2)] = argv[i + 1];
      i++;
    } else {
      positional.push(arg);
    }
  }
  return { positional, options };
}

function dataDir(env) {
  if (fileExists('/.dockerenv')) return '/usr/src/app/data';
  if (env.DAYSIDE_DATA_PATH) return env.DAYSIDE_DATA_PATH;
  if (env.DAYSIDE_BASE_PATH) return path.join(env.DAYSIDE_BASE_PATH, 'data');
  return null;
}

function row(key) {
  const when = key.status === 'active' ? key.confirmedAt : key.status === 'revoked' ? key.revokedAt : key.enrolledAt;
  const extra = key.status === 'revoked' && key.revokedReason ? ` (${key.revokedReason})` : '';
  return `${key.deviceId.padEnd(12)} ${key.keyId.padEnd(34)} ${key.purpose.padEnd(10)} ${key.status.padEnd(8)} ${String(key.securityLevel).padEnd(18)} ${when ?? ''}${extra}`;
}

/** @returns {Promise<number>} the exit code */
export async function run(argv, { env = process.env, out = process.stdout, err = process.stderr, module = null } = {}) {
  const { positional: [command, deviceId, keyId], options } = parse(argv);
  if (!['list', 'confirm', 'revoke', 'lost', 'found'].includes(command)) {
    err.write(`${USAGE}\n`);
    return 2;
  }
  let trust = module;
  if (!trust) {
    const base = options.keys ?? (dataDir(env) ? path.join(dataDir(env), 'household', 'device-trust', 'keys') : null);
    if (!base) {
      err.write('device-keys: no data directory (set DAYSIDE_BASE_PATH or DAYSIDE_DATA_PATH, or pass --keys)\n');
      return 2;
    }
    trust = createDeviceTrustModule({
      keysPath: () => base, ownerOf: () => null, checkDeviceToken: () => 'not_served_by_the_cli',
      logger: { info() {}, warn() {}, error() {}, debug() {} },
    });
  }
  const by = options.by ?? env.USER ?? 'owner-cli';

  if (command === 'list') {
    const keys = await trust.listKeys({ deviceId: deviceId ?? null });
    if (!keys.length) out.write('no device keys\n');
    for (const key of keys) out.write(`${row(key)}\n`);
    return 0;
  }
  if (deviceId && (command === 'lost' || command === 'found')) {
    const marked = await trust.markLost({ deviceId, lost: command === 'lost', by });
    if (!marked.ok) { err.write(`device-keys ${command}: ${marked.code}\n`); return 1; }
    out.write(`${deviceId} is ${marked.lost ? `lost since ${marked.lost.at}` : 'not lost'}\n`);
    return 0;
  }
  if (!deviceId || !keyId) {
    err.write(`${USAGE}\n`);
    return 2;
  }
  const result = command === 'confirm'
    ? await trust.confirmKey({ deviceId, keyId, by })
    : await trust.revokeKey({ deviceId, keyId, by, reason: options.reason ?? 'revoked' });
  if (!result.ok) {
    err.write(`device-keys ${command}: ${result.code}${result.status ? ` (${result.status})` : ''}\n`);
    return 1;
  }
  out.write(`${row(result.key)}\n`);
  if (result.replaced?.length) out.write(`replaced: ${result.replaced.join(', ')}\n`);
  return 0;
}

export async function runCliEntry() {
  process.exitCode = await run(process.argv.slice(2));
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  await runCliEntry();
}
