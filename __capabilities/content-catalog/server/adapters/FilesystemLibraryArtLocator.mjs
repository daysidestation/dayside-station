import path from 'node:path';
import { fileExists, getFileStats } from '#system/utils/FileIO.mjs';
import { ILibraryArtLocator } from '../application/ports/ILibraryArtLocator.mjs';

/**
 * Library shelf art on disk, under the media image folder. A path is found as
 * written, or with an image extension added, the way the static image route
 * finds it. Nothing outside the folder is ever looked at.
 */
export class FilesystemLibraryArtLocator extends ILibraryArtLocator {
  #root;

  /** @param {{imgBasePath: string}} config */
  constructor({ imgBasePath }) {
    super();
    if (!imgBasePath) throw new TypeError('FilesystemLibraryArtLocator requires imgBasePath');
    this.#root = path.resolve(imgBasePath);
  }

  exists(relativePath) {
    if (typeof relativePath !== 'string' || !relativePath) return false;
    const exact = path.resolve(this.#root, relativePath);
    if (!exact.startsWith(`${this.#root}${path.sep}`)) return false;
    return [exact, ...['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif'].map((ext) => `${exact}.${ext}`)].some((candidate) => {
      if (!fileExists(candidate)) return false;
      try { return getFileStats(candidate).isFile(); } catch { return false; }
    });
  }
}

export default FilesystemLibraryArtLocator;
