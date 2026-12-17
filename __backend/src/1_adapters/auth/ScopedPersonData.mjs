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
  constructor({ userData, ownsStorageKey, directory }) {
    super();
    this.directory = directory;
    this.userData = userData;
    this.ownsStorageKey = ownsStorageKey;
  }

  personalStore({ homeId, personId }, operation) {
    const storageKey = this.directory.member(homeId, personId)?.storageKey;
    const store = this.forStorageKey(homeId, storageKey);
    return Object.freeze({
      read: store.read, readEntry: store.readEntry, list: store.list, storageKey, personId,
      ...(operation.endsWith('.write') ? { write: store.write } : {}),
      cacheKey: path => JSON.stringify([personId, operation, store.cacheKey(path)]),
    });
  }

  forStorageKey(householdId, storageKey) {
    const assertOwner = () => {
      if (!isAccessIdentifier(householdId) || !isAccessIdentifier(storageKey) || !this.ownsStorageKey(householdId, storageKey)) {
        throw new EntityNotFoundError('Person storage', 'unresolved');
      }
    };
    assertOwner();
    const path = relativePath => {
      assertOwner();
      return safeRelativePath(relativePath);
    };
    const data = this.userData;
    return Object.freeze({
      cacheKey: relativePath => JSON.stringify([householdId, storageKey, path(relativePath)]),
      read: relativePath => data.readStrict(path(relativePath), storageKey),
      readEntry: relativePath => data.readStrictEntry(path(relativePath), storageKey),
      write: (relativePath, value) => data.writeAtomic(path(relativePath), value, storageKey),
      resolvePath: relativePath => data.resolvePath(path(relativePath), storageKey),
      list: (relativePath = '') => {
        assertOwner();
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
