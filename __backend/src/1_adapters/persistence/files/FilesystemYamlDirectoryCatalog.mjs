import path from 'node:path';
import { getLinkStatsIfPresent, readDirectory } from '#system/utils/FileIO.mjs';

/** Lists YAML members of a contained household-relative directory deterministically. */
export class FilesystemYamlDirectoryCatalog {
  constructor({ root }) { this.root = root; }

  list(relativePath) {
    const directory = path.join(this.root, relativePath);
    try {
      return readDirectory(directory)
        .filter((filename) => /\.ya?ml$/i.test(filename))
        .sort();
    } catch (error) {
      // An empty listing selects the single-file writer. A broken link or
      // an unreadable directory may still own a complete grouped registry.
      if (error.code === 'ENOENT' && !getLinkStatsIfPresent(directory)) return [];
      throw error;
    }
  }
}

export default FilesystemYamlDirectoryCatalog;
