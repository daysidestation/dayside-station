import path from 'node:path';
import { Readable } from 'node:stream';
import { createReadStream, resolveRealPathStrict, getFileStats } from '#system/utils/FileIO.mjs';

const base = 'https://rehearsal.invalid/artifacts/';

/** Substitute only the artifact transport. Catalog, policy and installer stay unchanged. */
export function rehearsalOrigin(folder) {
  const root = path.resolve(folder) + path.sep;
  return {
    artifactOrigin: base,
    async artifactFetch(url, init) {
      if (!url.startsWith(base) || init.method !== 'GET' || init.credentials !== 'omit' || init.redirect !== 'error') {
        throw Error('Unexpected rehearsal request');
      }
      const segments = url.slice(base.length).split('/').map(decodeURIComponent);
      if (segments.some(value => !value || value === '.' || value === '..' || /[\\/]/.test(value))) throw Error('Invalid artifact');
      const file = path.resolve(root, ...segments);
      if (!file.startsWith(root) || resolveRealPathStrict(file) !== file) throw Error('Unexpected artifact path');
      const stat = getFileStats(file);
      if (!stat.isFile()) throw Error('Expected a regular file');
      return new Response(Readable.toWeb(createReadStream(file, { signal: init.signal })), {
        headers: { 'Content-Length': String(stat.size), 'Content-Type': init.headers.Accept },
      });
    },
  };
}
