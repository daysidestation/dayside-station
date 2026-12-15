// __backend/src/1_adapters/secrets/keySources.mjs

import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { readSecretFile } from './secretFiles.mjs';

/**
 * Where the encrypted provider's one 32-byte key comes from:
 *
 *   { source: env,     var: DAYSIDE_SECRETS_KEY }
 *   { source: file,    path: /etc/dayside/secrets.key }        (never inside the data folder)
 *   { source: command, command: [op, read, "op://Vault/dayside/key"] }   (no shell, 10 s)
 *
 * The key is base64 or hex. Errors name the source type, never the key.
 */

export class KeySourceError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'KeySourceError';
    this.code = code;
  }
}

const COMMAND_TIMEOUT_MS = 10_000;
const defaultExecFile = promisify(execFileCb);

function decodeKey(text, source) {
  const t = String(text ?? '').trim();
  let key = null;
  if (/^[0-9a-fA-F]{64}$/.test(t)) key = Buffer.from(t, 'hex');
  else if (/^[A-Za-z0-9+/]+={0,2}$/.test(t)) key = Buffer.from(t, 'base64');
  if (!key || key.length !== 32) {
    throw new KeySourceError(`encryption key from ${source} must be 32 bytes, base64 or hex`, 'bad_length');
  }
  return key;
}

/**
 * @param {{source: 'env'|'file'|'command', var?: string, path?: string, command?: string[]}} cfg
 * @param {{dataDir?: string, env?: object, execFile?: Function}} [ctx]
 * @returns {Promise<Buffer>}
 */
export async function resolveKey(cfg, { dataDir, env = process.env, execFile = defaultExecFile } = {}) {
  switch (cfg?.source) {
    case 'env': {
      const raw = cfg.var ? env[cfg.var] : undefined;
      if (!raw) throw new KeySourceError(`encryption key variable ${cfg.var ?? '(unset)'} is not set`, 'missing');
      return decodeKey(raw, 'env');
    }
    case 'file': {
      let raw;
      try {
        raw = readSecretFile(cfg.path, { dataDir, label: 'encryption key file' });
      } catch (err) {
        throw new KeySourceError(err.message, err.code ?? 'unreadable');
      }
      return decodeKey(raw, 'file');
    }
    case 'command': {
      const [cmd, ...args] = Array.isArray(cfg.command) ? cfg.command : [];
      if (!cmd) throw new KeySourceError('encryption key command is empty', 'missing');
      let stdout;
      try {
        ({ stdout } = await execFile(cmd, args, { timeout: COMMAND_TIMEOUT_MS, shell: false, maxBuffer: 64 * 1024 }));
      } catch {
        throw new KeySourceError(`encryption key command "${cmd}" failed`, 'command_failed');
      }
      return decodeKey(stdout, 'command');
    }
    default:
      throw new KeySourceError(`unknown encryption key source "${cfg?.source}"`, 'unknown_source');
  }
}
