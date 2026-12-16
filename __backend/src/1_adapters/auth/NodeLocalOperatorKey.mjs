import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { getFileStats, readOwnedPrivateText, resolveRealPath, writeBinaryAtomic } from '#system/utils/FileIO.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

const keyFormat = /^v([1-9]\d{0,13})_([A-Za-z0-9_-]{43})$/;
const unavailable = () => new InfrastructureError('Local operator key unavailable', { code: 'policy_adapter_unavailable' });
const digest = value => createHash('sha256').update(value).digest();

function within(root, filename) {
  const relative = path.relative(root, filename);
  return !relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
}

export class NodeLocalOperatorKey {
  #filename;
  #directory;
  #uid;

  constructor({ keyFile, syncedRoots, uid }) {
    if (typeof keyFile !== 'string' || !path.isAbsolute(keyFile) || !Number.isSafeInteger(uid)) throw unavailable();
    const directory = resolveRealPath(path.dirname(keyFile));
    if (!directory) throw unavailable();
    this.#directory = directory;
    this.#filename = path.join(directory, path.basename(keyFile));
    this.#uid = uid;
    for (const root of syncedRoots.filter(Boolean)) {
      const real = resolveRealPath(root);
      if (!real || within(real, this.#filename)) throw unavailable();
    }
    this.#read();
  }

  #read() {
    try {
      const parent = getFileStats(this.#directory);
      if (!parent.isDirectory() || parent.uid !== this.#uid || (parent.mode & 0o077) !== 0
        || resolveRealPath(this.#directory) !== this.#directory) throw unavailable();
      const key = readOwnedPrivateText(this.#filename, { uid: this.#uid, maxBytes: 128 }).trim();
      const match = keyFormat.exec(key);
      if (!match) throw unavailable();
      return { keyVersion: Number(match[1]), verifier: digest(key) };
    } catch {
      throw unavailable();
    }
  }

  verify = proof => {
    if (typeof proof !== 'string' || !keyFormat.test(proof)) return null;
    const key = this.#read();
    return timingSafeEqual(key.verifier, digest(proof)) ? key : null;
  };

  rotate = ({ keyVersion, verifier }) => {
    const current = this.#read();
    if (current.keyVersion !== keyVersion || !timingSafeEqual(current.verifier, verifier)) throw unavailable();
    const next = `v${keyVersion + 1}_${randomBytes(32).toString('base64url')}`;
    if (!keyFormat.test(next)) throw unavailable();
    writeBinaryAtomic(this.#filename, Buffer.from(next + '\n'), { durable: true, mode: 0o600 });
  };
}
