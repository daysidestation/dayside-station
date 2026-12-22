import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveRealPathStrict } from '../utils/FileIO.mjs';

// Resolve relative specifiers at the caller. Check the canonical target before
// import so a symlink or an encoded path cannot select a device implementation.
export async function importHostModule(resolved) {
  const url = new URL(resolved);
  const file = resolveRealPathStrict(fileURLToPath(url));
  if (/\/(?:_extensions|__platforms|(?:__app_modules\/[^/]+\/[^/]+|__capabilities\/[^/]+)\/(?:satellites|services|integrations|android|esp32|macos|chromium))\//i.test(file.replaceAll('\\', '/'))) {
    throw new Error('Host loader cannot import a device implementation');
  }
  const target = pathToFileURL(file);
  target.search = url.search;
  target.hash = url.hash;
  return import(target.href);
}
