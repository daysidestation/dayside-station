import { join } from 'node:path';
import { fileMtimeMs, readDirectoryAsync, deleteFileStrictAsync } from '#system/utils/FileIO.mjs';

// Run offline on a backed-up household root. An unreadable draft or publication
// stops the inventory before any deletion. Never infer usage from age alone.
export async function orphanedFiles(root, repository, { now = Date.now(), remove = false } = {}) {
  const retained = new Set();
  function keep(doc) {
    for (const card of doc.pendingCards ?? []) retained.add(card.scan);
    for (const b of [...doc.beats, ...(doc.assignment?.media ?? [])]) {
      for (const src of [b.with?.src, b.narration, b.src]) {
        if (typeof src === 'string') retained.add(src.split('/').at(-1));
      }
    }
  }
  for (const { id } of await repository.list()) {
    const state = await repository.read(id);
    keep(state.draft);
    for (const entry of state.publications) keep(await repository.publication(id, entry));
  }
  const files = [];
  for (const folder of ['.scans', '.voice', '.images']) {
    const dir = join(root, folder);
    const entries = await readDirectoryAsync(dir, { withFileTypes: true }).catch((e) => {
      if (e.code === 'ENOENT') return [];
      throw e;
    });
    for (const entry of entries) {
      if (!entry.isFile() || !/^[a-f0-9]{40}$/.test(entry.name) || retained.has(entry.name)) continue;
      const path = join(dir, entry.name);
      const modified = fileMtimeMs(path);
      if (modified && now - modified > 30 * 86400000) files.push(path);
    }
  }
  if (remove) for (const file of files) await deleteFileStrictAsync(file);
  return files.length;
}
