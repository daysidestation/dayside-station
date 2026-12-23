import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';
import { getLinkStats, resolveRealPathStrict } from '#system/utils/FileIO.mjs';

export const privateWrite = { mode: 0o600, durable: true };

export function privateDirectoryIdentity(root) {
  const info = getLinkStats(root);
  if (!path.isAbsolute(root) || resolveRealPathStrict(root) !== root || !info.isDirectory()
    || info.uid !== BigInt(process.getuid()) || (info.mode & 0o077n) !== 0n) {
    throw new Error('Private recording storage required');
  }
  return `${info.dev}:${info.ino}`;
}

/** Wait briefly for another recording process to finish its transaction. */
export async function acquirePrivateLock(lockFile) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await acquireExclusiveFileLock(lockFile);
    } catch (error) {
      if (error.code !== 'FILE_LOCK_HELD' || attempt >= 40) throw error;
      await delay(25);
    }
  }
}
