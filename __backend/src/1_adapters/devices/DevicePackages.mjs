/**
 * Packages on their way from the operator's computer to a device. Nothing here is trusted: the device itself checks the
 * signature, so a wrong file is refused there. Only on this server's own disk, one for each device, and gone after
 * `keepMs`: a package names the household's hardware, and the operator can always send it again.
 */
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createReadStream, createWriteStream, deleteDir, ensureDir, getLinkStatsIfPresent } from '#system/utils/FileIO.mjs';

const MOST_BYTES = 2_000_000_000;
const DIGEST = /^[0-9a-f]{64}$/;
const DEVICE = /^[a-z0-9][a-z0-9_-]{0,99}$/i;

export class DevicePackages {
  #folder;
  #keepMs;
  #clock;
  #writing = new Set();

  /** @param {{ folder: string, keepMs?: number, clock?: { now(): number } }} deps */
  constructor({ folder, keepMs = 3_600_000, clock = Date }) {
    this.#folder = folder;
    this.#keepMs = keepMs;
    this.#clock = clock;
  }

  #file(deviceId, digest) { return DEVICE.test(deviceId) && DIGEST.test(digest ?? '') ? join(this.#folder, deviceId, digest) : null; }

  /**
   * Adds the next part. `at` is how much was sent before it; a part that does not follow on is refused with the `size`
   * there is, so the sender can go on from there. 0 starts again.
   * @returns {Promise<{ ok: true, size: number } | { ok: false, error: string, size?: number }>}
   */
  async add(deviceId, digest, at, stream) {
    const file = this.#file(deviceId, digest);
    if (!file || !Number.isSafeInteger(at) || at < 0) return { ok: false, error: 'invalid' };
    if (this.#writing.has(deviceId)) return { ok: false, error: 'busy' };
    this.#writing.add(deviceId);
    try {
      if (at === 0) {
        deleteDir(join(this.#folder, deviceId));
        ensureDir(join(this.#folder, deviceId), { mode: 0o700 });
      }
      const size = getLinkStatsIfPresent(file)?.size ?? 0;
      if (size !== at) return { ok: false, error: 'not_next', size };
      let total = at;
      const limit = new Transform({ transform(part, _encoding, done) {
        total += part.length;
        done(total > MOST_BYTES ? new Error('The package is too big') : null, part);
      } });
      await pipeline(stream, limit, createWriteStream(file, { flags: 'a', mode: 0o600 }));
      return { ok: true, size: total };
    } finally { this.#writing.delete(deviceId); }
  }

  /** The package sent for this device, or null. */
  open(deviceId, digest) {
    const file = this.#file(deviceId, digest);
    const kept = file && !this.#writing.has(deviceId) ? getLinkStatsIfPresent(file) : null;
    if (!kept) return null;
    if (this.#clock.now() - kept.mtimeMs > this.#keepMs) {
      deleteDir(join(this.#folder, deviceId));
      return null;
    }
    return { size: kept.size, stream: createReadStream(file) };
  }
}
