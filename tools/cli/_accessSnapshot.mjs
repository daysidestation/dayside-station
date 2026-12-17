import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

// Only run on a quiescent rehearsal installation. Keep names and hashes local.
export async function snapshotAccessData(root) {
  if (!root || !isAbsolute(root)) return null;
  const files = new Map();
  async function visit(path) {
    const stat = await lstat(path, { bigint: true });
    if (!stat.isFile() && !stat.isDirectory()) throw new Error('Unexpected rehearsal data entry');
    const hash = createHash('sha256').update([stat.ino, stat.ctimeNs, stat.size].join(':'));
    if (stat.isFile()) {
      for await (const chunk of createReadStream(path)) hash.update(chunk);
    } else {
      for (const name of await readdir(path)) await visit(join(path, name));
    }
    files.set(path, hash.digest('hex'));
  }
  try {
    for (const name of ['system', 'household', 'users']) {
      if (!(await lstat(join(root, name))).isDirectory()) return null;
    }
    await visit(root);
    return files;
  } catch {
    return null;
  }
}
