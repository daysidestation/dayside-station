import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile, link, realpath } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { backend, browser, fitnessOutput, inventory, portable, warning } from './emit.mjs';

async function existing(root, path) {
  if ((path !== fitnessOutput && ![backend, browser, portable].includes(posix.dirname(path))) ||
      !/^[\w.-]+\.(mjs|jsx|json)$/.test(posix.basename(path)) || posix.normalize(path) !== path)
    throw new Error('Invalid registration artifact ' + path);
  let file = root;
  try {
    for (const part of path.split('/')) {
      file = join(file, part);
      if ((await lstat(file)).isSymbolicLink()) throw new Error('Unexpected symlink ' + file);
    }
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function publish(root, files, {check}) {
  root = await realpath(root);
  const previous = await existing(root, inventory);
  const owned = previous === undefined ? [] : JSON.parse(previous).files;
  if (!Array.isArray(owned)) throw new Error('Invalid registration inventory');
  const changes = [];
  for (const path of new Set([...owned, ...files.keys()])) {
    const before = await existing(root, path);
    const after = files.get(path);
    if (before === after) continue;
    if (check) throw new Error('Registration output stale: ' + path + '. Run npm run registration:generate');
    if (after === undefined && !before.startsWith(warning))
      throw new Error('Refusing to remove unrecognized file ' + path);
    const target = join(root, path);
    const temp = target + '.' + randomUUID();
    changes.push({target, temp, backup: before === undefined ? null : temp + '.bak', after});
  }

  // Keep the original accessible until its replacement is ready. Publish the inventory last.
  const applied = [];
  const recovery = new Set();
  try {
    for (const {target, temp, backup, after} of changes) {
      await mkdir(posix.dirname(target), {recursive:true});
      if (after !== undefined) await writeFile(temp, after, {flag:'wx'});
      if (backup) await link(target, backup);
    }
    for (const change of changes) {
      const {target, temp, after} = change;
      if (after === undefined) await rm(target);
      else await rename(temp, target);
      applied.push(change);
    }
  } catch (error) {
    for (const {target, backup} of applied.reverse()) {
      try {
        if (backup) await rename(backup, target);
        else await rm(target);
      } catch (rollbackError) {
        recovery.add(backup ?? target);
        error = new AggregateError([error, rollbackError], 'Rollback failed for ' + target);
      }
    }
    throw error;
  } finally {
    for (const {temp, backup} of changes) {
      await rm(temp, {force:true});
      if (backup && !recovery.has(backup)) await rm(backup, {force:true});
    }
  }
}
