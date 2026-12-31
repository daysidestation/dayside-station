/**
 * Which picture files a print request from outside the server may name.
 * Symlinks are followed, so a link cannot lead out of an image folder.
 */
import path from 'node:path';
import { fileExists, resolveRealPath } from '#system/utils/FileIO.mjs';

const realOrResolved = file => resolveRealPath(file) ?? path.resolve(file);

const isBelow = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

export function createPrintImagePolicy({ roots }) {
  return (file) => {
    if (typeof file !== 'string' || !file || file.includes('\0')) return false;
    const resolved = path.resolve(file);
    return roots.filter(Boolean).some((root) => {
      // The name must sit in the folder, and so must whatever it really points to.
      const lexicalRoot = path.resolve(root);
      const realRoot = realOrResolved(lexicalRoot);
      if (!isBelow(lexicalRoot, resolved) && !isBelow(realRoot, resolved)) return false;
      return !fileExists(resolved) || isBelow(realRoot, realOrResolved(resolved));
    });
  };
}
