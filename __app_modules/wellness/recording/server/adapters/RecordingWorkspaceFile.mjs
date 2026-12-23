import path from 'node:path';
import { getLinkStatsIfPresent, readOwnedPrivateFile, syncDirectory, writeBinaryAtomic, writeBinaryExclusive } from '#system/utils/FileIO.mjs';
import { acquirePrivateLock, privateDirectoryIdentity, privateWrite } from './privateStorage.mjs';

const ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const isId = value => typeof value === 'string' && ID.test(value);
const invalid = () => { throw new Error('Recording workspace unavailable'); };
const files = root => ({ stateFile: path.join(root, 'workspace.json'), lockFile: path.join(root, 'workspace.lock') });

const encode = ({ instanceId, generation, takeId, takeGrantId, pendingHandback }) => Buffer.from(JSON.stringify({
  version: 1, instanceId, generation, takeId, ...(takeGrantId && { takeGrantId }), ...(pendingHandback && { pendingHandback }),
}));

export function provisionRecordingWorkspaceFile(root, { instanceId, generation }) {
  privateDirectoryIdentity(root);
  if (!isId(instanceId) || !isId(generation)) invalid();
  const { stateFile, lockFile } = files(root);
  if (getLinkStatsIfPresent(stateFile)) throw new Error('Recording workspace already provisioned');
  writeBinaryExclusive(lockFile, Buffer.alloc(0), privateWrite);
  writeBinaryExclusive(stateFile, encode({ instanceId, generation, takeId: null }), privateWrite);
}

export function createRecordingWorkspaceFile(root) {
  const identity = privateDirectoryIdentity(root);
  const { stateFile, lockFile } = files(root);

  function read() {
    if (privateDirectoryIdentity(root) !== identity) invalid();
    const state = JSON.parse(readOwnedPrivateFile(stateFile, { maxBytes: 4096 }).bytes.toString('utf8'));
    const { version, instanceId, generation, takeId, takeGrantId, pendingHandback } = state;
    if (version !== 1 || !isId(instanceId) || !isId(generation) || takeId !== null && !isId(takeId)
      || takeGrantId !== undefined && (takeId === null || !isId(takeGrantId))
      || pendingHandback !== undefined && (takeId !== null || Object.keys(pendingHandback ?? {}).length !== 2
        || !isId(pendingHandback.grantId) || !isId(pendingHandback.takeId))) invalid();
    return Object.freeze(state);
  }
  const persist = state => writeBinaryAtomic(stateFile, encode(state), privateWrite);

  return Object.freeze({
    read,
    async exclusive(operation) {
      const pin = readOwnedPrivateFile(lockFile, { maxBytes: 0 }).identity;
      const lock = await acquirePrivateLock(lockFile);
      let lost = false;
      lock.onLost(() => { lost = true; });
      function assertLocked() {
        if (lost || privateDirectoryIdentity(root) !== identity) invalid();
        readOwnedPrivateFile(lockFile, { maxBytes: 0, identity: pin });
      }
      try {
        assertLocked();
        return await operation(Object.freeze({
          assertLocked,
          commit(state) {
            assertLocked();
            persist(state);
          },
          confirmCurrent() {
            assertLocked();
            syncDirectory(root);
          },
          finishHandback(prepared) {
            assertLocked();
            if (!prepared.pendingHandback || !encode(read()).equals(encode(prepared))) invalid();
            // The marker records the authorized close. Its durable publication
            // makes both the marker and the subsequent idle state recoverable.
            syncDirectory(root);
            const idle = { ...prepared, pendingHandback: undefined };
            try { persist(idle); }
            catch (error) {
              assertLocked();
              if (!encode(read()).equals(encode(idle))) throw error;
            }
          },
        }));
      } finally {
        lost = true;
        await lock.release();
      }
    },
  });
}
