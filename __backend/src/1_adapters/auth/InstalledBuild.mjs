import { createHash } from 'node:crypto';
import { fileExists, readBinaryFromPath, readDirectory } from '#system/utils/FileIO.mjs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const installed = fileURLToPath(new URL('../../../../', import.meta.url));

// Hash the installed execution surfaces once at boot. The operator runs
// iam-rollout build inside the same image before capturing the inventory.
export function installedBuild(root = installed) {
  const digest = createHash('sha256');
  const add = name => {
    const bytes = readBinaryFromPath(join(root, name));
    digest.update(JSON.stringify([name, bytes.length])).update(bytes);
  };
  function walk(dir) {
    const entries = readDirectory(join(root, dir), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const name = dir + '/' + entry.name;
      if (entry.isDirectory() && !['node_modules', '.git', 'tests', '__tests__'].includes(entry.name)) walk(name);
      if (entry.isFile() && /\.(?:[cm]?js|json|wasm|html)$/.test(name)) add(name);
    }
  }
  for (const file of ['package.json', 'package-lock.json', '__backend/index.js', '__backend/package.json', '__backend/package-lock.json']) add(file);
  for (const dir of ['__backend/src', '__app_modules', '__capabilities', 'shared', 'tools/cli']) walk(dir);
  if (fileExists(join(root, 'frontend/dist'))) walk('frontend/dist');
  return digest.digest('hex');
}
