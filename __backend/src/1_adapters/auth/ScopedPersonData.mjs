import { IPersonDataLocator } from '#apps/auth/ports/IPersonDataLocator.mjs';
import { EntityNotFoundError, ValidationError } from '#domains/core/errors/index.mjs';
import { isAccessIdentifier } from '#domains/access/value-objects/Membership.mjs';
import { readDirectory } from '#system/utils/FileIO.mjs';
import { safeSegment } from '#system/utils/safePathSegment.mjs';

function safeRelativePath(value) {
  try {
    return value.split('/').map(segment => {
      if (segment === '.') throw new Error('Dot segment');
      return safeSegment(segment, { dot: true });
    }).join('/');
  } catch {
    throw new ValidationError('Invalid personal storage location', { code: 'invalid_personal_path' });
  }
}

export class ScopedPersonData extends IPersonDataLocator {
  constructor({ userData, ownsStorageKey }) {
    super();
    this.userData = userData;
    this.ownsStorageKey = ownsStorageKey;
  }

  forStorageKey(householdId, storageKey) {
    if (!isAccessIdentifier(householdId) || !isAccessIdentifier(storageKey) || !this.ownsStorageKey(householdId, storageKey)) {
      throw new EntityNotFoundError('Person storage', 'unresolved');
    }
    const data = this.userData;
    return Object.freeze({
      read: relativePath => data.readStrict(safeRelativePath(relativePath), storageKey),
      readEntry: relativePath => data.readStrictEntry(safeRelativePath(relativePath), storageKey),
      write: (relativePath, value) => data.writeAtomic(safeRelativePath(relativePath), value, storageKey),
      resolvePath: relativePath => data.resolvePath(safeRelativePath(relativePath), storageKey),
      list: (relativePath = '') => {
        const dir = data.resolveDir(relativePath ? safeRelativePath(relativePath) : '', storageKey);
        try {
          return readDirectory(dir);
        } catch (error) {
          if (error.code === 'ENOENT') return [];
          throw error;
        }
      },
    });
  }
}
