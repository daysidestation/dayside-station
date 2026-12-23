import path from 'node:path';
import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';
import {
  getLinkStatsIfPresent, readOwnedPrivateFile, syncDirectory, writeBinaryAtomic, writeBinaryExclusive,
} from '#system/utils/FileIO.mjs';
import { acquirePrivateLock, privateDirectoryIdentity, privateWrite } from './privateStorage.mjs';

const ledgerLimit = 1024 * 1024;

function ledgerPaths(root) {
  return { lockFile: path.join(root, 'reservations.lock'), ledgerFile: path.join(root, 'reservations.json') };
}

function readLedgerFile(file, options) {
  try {
    return readOwnedPrivateFile(file, options);
  } catch (cause) {
    throw Object.assign(new Error('Recording ledger unavailable', { cause }), { code: 'RECORDING_LEDGER_UNAVAILABLE' });
  }
}

export function provisionRecordingGrantFile(root) {
  privateDirectoryIdentity(root);
  const { lockFile, ledgerFile } = ledgerPaths(root);
  if (getLinkStatsIfPresent(ledgerFile)) throw new Error('Recording ledger already provisioned');
  // The durable lock file also marks provisioning, even if publication
  // of the empty ledger fails. An initialized root is never reset here.
  writeBinaryExclusive(lockFile, Buffer.alloc(0), privateWrite);
  writeBinaryExclusive(ledgerFile, Buffer.from(JSON.stringify({ version: 1, grants: [] })), privateWrite);
}

export async function acquireRecordingRuntimeOwnership(root) {
  const identity = privateDirectoryIdentity(root);
  const lockFile = path.join(root, 'runtime.lock');
  try {
    if (!getLinkStatsIfPresent(lockFile)) writeBinaryExclusive(lockFile, Buffer.alloc(0), privateWrite);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const lockIdentity = readLedgerFile(lockFile, { maxBytes: 0 }).identity;
  const lock = await acquireExclusiveFileLock(lockFile);
  let lost = false;
  lock.onLost(() => { lost = true; });
  return Object.freeze({
    assertCurrent() {
      if (lost || privateDirectoryIdentity(root) !== identity) throw new Error('Recording runtime ownership lost');
      readLedgerFile(lockFile, { maxBytes: 0, identity: lockIdentity });
    },
    release: async () => { lost = true; await lock.release(); },
  });
}

export function readRecordingInput(file) {
  return readOwnedPrivateFile(file, { maxBytes: 64 * 1024 });
}

function publishInput(root, name, bytes) {
  return createRecordingGrantFile(root).exclusive(({ assertUnchanged }) => {
    assertUnchanged();
    writeBinaryAtomic(path.join(root, name), bytes, privateWrite);
  });
}

export const publishRecordingEquipment = (root, bytes) => publishInput(root, 'equipment.json', bytes);
export const publishRecordingPrograms = (root, bytes) => publishInput(root, 'programs.json', bytes);

export function publishRecordingReceiverTopology(root, bytes, receiverPort, prepareGrant) {
  return createRecordingGrantFile(root).exclusive(({ ledger, persist, assertUnchanged }) => {
    const update = receiverPort.prepareTopologyUpdate(ledger, bytes);
    if (!update) return;
    const grants = update.grants.map((grant, index) => prepareGrant(ledger.grants[index], grant));
    assertUnchanged();
    update.assertCurrent();
    // Until the ledger acknowledges this replacement, readers fail closed.
    writeBinaryAtomic(path.join(root, 'receiver-topology.json'), bytes, privateWrite);
    const receiverTopology = update.readPublishedStamp();
    persist({ ...ledger, receiverTopology, grants }, () => update.assertPublished(receiverTopology));
  });
}

export function createRecordingGrantFile(root) {
  const identity = privateDirectoryIdentity(root);
  const { lockFile, ledgerFile } = ledgerPaths(root);
  const decode = bytes => JSON.parse(bytes.toString('utf8'));

  function assertRoot() {
    if (privateDirectoryIdentity(root) !== identity) throw new Error('Recording storage changed');
  }

  function read() {
    assertRoot();
    readLedgerFile(lockFile, { maxBytes: 0 });
    return decode(readLedgerFile(ledgerFile, { maxBytes: ledgerLimit }).bytes);
  }

  return Object.freeze({
    read,
    async exclusive(operation) {
      assertRoot();
      const pin = readLedgerFile(lockFile, { maxBytes: 0 }).identity;
      const lock = await acquirePrivateLock(lockFile);
      let lost = false;
      lock.onLost(() => { lost = true; });
      function assertLock() {
        assertRoot();
        if (lost) throw new Error('Recording storage lock lost');
        readLedgerFile(lockFile, { maxBytes: 0, identity: pin });
      }
      try {
        assertLock();
        let ledger = readLedgerFile(ledgerFile, { maxBytes: ledgerLimit });
        function assertUnchanged() {
          assertLock();
          const current = readLedgerFile(ledgerFile, { maxBytes: ledgerLimit, identity: ledger.identity });
          if (!current.bytes.equals(ledger.bytes)) throw new Error('Recording ledger changed during the transaction');
        }
        return await operation({
          ledger: decode(ledger.bytes),
          assertUnchanged,
          confirmPublication() {
            assertUnchanged();
            try { syncDirectory(root); } catch { return false; }
            assertUnchanged();
            return true;
          },
          persist(state, beforePublish, { allowUnconfirmed = false } = {}) {
            const bytes = Buffer.from(JSON.stringify(state));
            if (bytes.length > ledgerLimit) throw new Error('Recording ledger is full');
            assertUnchanged();
            if (beforePublish) {
              beforePublish();
              assertUnchanged();
            }
            let writeFailure;
            try {
              writeBinaryAtomic(ledgerFile, bytes, privateWrite);
            } catch (error) {
              if (!allowUnconfirmed) throw error;
              writeFailure = error;
            }
            let published;
            try {
              assertLock();
              published = readLedgerFile(ledgerFile, { maxBytes: ledgerLimit });
            } catch (cause) {
              if (!allowUnconfirmed) throw cause;
              throw Object.assign(new Error('Recording publication could not be verified', { cause }), {
                code: 'RECORDING_PUBLICATION_UNCERTAIN',
              });
            }
            if (!published.bytes.equals(bytes)) {
              if (writeFailure && published.identity === ledger.identity && published.bytes.equals(ledger.bytes)) throw writeFailure;
              throw Object.assign(new Error('Recording ledger publication changed'), {
                code: 'RECORDING_PUBLICATION_UNCERTAIN',
              });
            }
            ledger = published;
            return !writeFailure;
          },
        });
      } finally {
        lost = true;
        await lock.release();
      }
    },
  });
}
