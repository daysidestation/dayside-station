import { join } from 'node:path';
import { readBinaryFromPath } from '#system/utils/FileIO.mjs';

export function readStarterLibraryRelease(directory) {
  return {
    catalogBytes: readBinaryFromPath(join(directory, 'catalog.json')),
    signature: readBinaryFromPath(join(directory, 'catalog.sig')),
    review: JSON.parse(readBinaryFromPath(join(directory, 'review.json'))),
  };
}
