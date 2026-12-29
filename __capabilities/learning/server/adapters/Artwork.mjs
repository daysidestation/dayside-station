import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { readBinaryFromPathAsync, writeBinaryAsync } from '#system/utils/FileIO.mjs';

/** @param {{beforeStore?:(id:string)=>Promise<void>}} [hooks] `beforeStore` must succeed before any bytes are written. */
export function createArtwork(directory, { beforeStore } = {}) {
  return {
    async normalize(base64) {
      const data = Buffer.from(base64, 'base64');
      if (data[0] !== 255 || data[1] !== 216 || data[2] !== 255) return null;
      const { Jimp } = await import('jimp');
      try {
        const image = await Jimp.fromBuffer(data, {
          'image/jpeg': { maxResolutionInMP: 6, maxMemoryUsageInMB: 128 },
        });
        return await image.getBuffer('image/jpeg', { quality: 88 });
      } catch {
        return null;
      }
    },
    async mark(id) {
      await writeBinaryAsync(join(directory,id),Buffer.from('1'));
    },
    async store(bytes) {
      const id = randomBytes(20).toString('hex');
      await beforeStore?.(id);
      await writeBinaryAsync(join(directory, id), bytes);
      return id;
    },
    async load(id) {
      try {
        return await readBinaryFromPathAsync(join(directory, id));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
  };
}
