import { join } from 'node:path';
import { dirExists, readBinaryFromPath } from '#system/utils/FileIO.mjs';

export function readStarterLibraryRelease(directory) {
  return {
    catalogBytes: readBinaryFromPath(join(directory, 'catalog.json')),
    signature: readBinaryFromPath(join(directory, 'catalog.sig')),
    review: JSON.parse(readBinaryFromPath(join(directory, 'review.json'))),
  };
}

/** Whether this station has ever installed a pack. */
export function hasInstalledStarterLibrary(dataRoot) {
  return dirExists(join(dataRoot, 'system', 'starter-library'));
}
