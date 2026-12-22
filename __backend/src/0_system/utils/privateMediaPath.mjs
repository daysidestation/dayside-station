import { resolve, sep } from 'node:path';
import { getLinkStatsIfPresent, resolveRealPath } from './FileIO.mjs';

const identitySources = new Map();

/** Associate a Starter Library's file identities with its data and media roots. */
export function registerPrivateMediaIdentitySource(dataRoot, mediaRoot, source) {
  const roots = resolve(dataRoot) + '\0' + resolve(mediaRoot);
  identitySources.set(roots, new WeakRef(source));
}

function containsReservedDirectory(path) {
  const segments = path.toLowerCase().split(sep);
  return segments.some((segment, index) => segment === '.daylight-starter'
    || (segment === 'starter-library' && segments[index - 1] === 'system'));
}

/**
 * Starter Library storage stays outside the general media readers, so a pack
 * that was withdrawn or turned off cannot be reached through another URL.
 * A station without a library pays for a string check only: media folders are
 * often network mounts, where resolving every path would slow each listing.
 */
export function isPrivateMediaPath(path) {
  if (!path) return false;
  if (containsReservedDirectory(resolve(path))) return true;
  if (!identitySources.size) return false;
  const actual = resolveRealPath(path);
  if (!actual) return false;
  if (containsReservedDirectory(actual)) return true;
  const stat = getLinkStatsIfPresent(actual, { bigint: true });
  if (!stat?.isFile()) return false;
  for (const [roots, reference] of identitySources) {
    const source = reference.deref();
    if (!source) identitySources.delete(roots);
    else if (source.hasPrivateMediaIdentity(stat)) return true;
  }
  return false;
}
