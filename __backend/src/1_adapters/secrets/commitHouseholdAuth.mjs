import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { closeFileDescriptor, deleteFile, fileExists, openFileExclusive, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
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
    for (const key of service === 'otp' ? ['otp', 'otp-policy', 'dayside-android'] : [service]) {
      const full = path.join(dataDir, relative(key));
      if (fileExists(full.replace(/\.yml$/, '.yaml'))) return false;
      const current = read(relative(key));
      if ((fileExists(full) && current == null) || !isDeepStrictEqual(current, cached(key))
        || (key === service && !isDeepStrictEqual(current, expected))) return false;
    }
    saveYamlToPathAtomic(file, encode(relative(service)), { durable: true, fileMode: 0o600 });
    publish();
    return true;
  } finally {
    deleteFile(lock);
  }
}
