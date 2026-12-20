import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AtomicWriteSyncError, closeFileDescriptor, deleteFile, fileExists, openFileExclusive, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { authFilePath } from './authTree.mjs';

// Synchronous, file-first conditional write. Only cooperating enrollment writers
// take this lock. Refuse stale snapshots, unreadable and ambiguous auth files.
export function commitHouseholdAuthFile({ dataDir, householdId, service, expected, read, cached, encode, publish }) {
  if (![householdId, service].every(id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(id))) return false;
  const relative = key => authFilePath('household', { householdId, service: key });
  const file = path.join(dataDir, relative(service));
  const lock = file + '.lock';
  const fd = openFileExclusive(lock);
  try {
    closeFileDescriptor(fd);
    const checks = service === 'otp' ? ['otp', 'otp-policy', 'dayside-android']
      : service === 'otp-assignments' ? [service, 'otp', 'otp-policy'] : [service];
    for (const key of checks) {
      const full = path.join(dataDir, relative(key));
      if (fileExists(full.replace(/\.yml$/, '.yaml'))) return false;
      const current = read(relative(key));
      if ((fileExists(full) && current == null) || !isDeepStrictEqual(current, cached(key))
        || (key === service && !isDeepStrictEqual(current, expected))) return false;
    }
    const document = encode(relative(service));
    let outcome = true;
    try {
      saveYamlToPathAtomic(file, document, { durable: true, fileMode: 0o600 });
    } catch (error) {
      if (!(error instanceof AtomicWriteSyncError)) throw error;
      // The rename already made this document visible to fresh readers. Publish
      // the same snapshot under the lock even though it may not survive a crash.
      outcome = 'uncertain';
    }
    publish();
    return outcome;
  } finally {
    deleteFile(lock);
  }
}
