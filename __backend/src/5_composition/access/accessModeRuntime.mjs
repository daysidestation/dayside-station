import { ACTIVATION_PROCEDURE, enforceReadiness, liveSetting, readMode, releasePinned, setMode } from '#apps/auth/accessMode.mjs';

/**
 * The access mode of the running installation, read from the switch record on every
 * call. Reading writes nothing, so a start changes nothing. The pin and the session
 * kind are start-up settings, as they are for the rest of the server.
 * __docs/reference/iam/access-mode.md
 */
export function createAccessModeRuntime({ dataService, ids, iam, rollout, logger = null }) {
  const pinned = releasePinned({ iam, ids });
  const store = {
    read() {
      const { found, value } = dataService.system.readStrictEntry('auth/iam-rollout');
      return found ? value ?? {} : null;
    },
    write(record) {
      if (dataService.system.writeAtomic('auth/iam-rollout', record) !== true) throw new Error('Switch not saved');
    },
  };
  const households = ids.map(id => ({ id, sessions: iam?.households?.[id]?.sessions }));
  return {
    read() {
      const record = store.read();
      const release = { revision: iam?.release_revision, verified: Boolean(rollout?.required) && rollout.available() === true };
      return {
        mode: readMode({ record, pinned }),
        live: liveSetting(record),
        enforce: { ...enforceReadiness({ record, release, households }), procedure: ACTIVATION_PROCEDURE },
      };
    },
    set(command) {
      const from = readMode({ record: store.read(), pinned });
      const mode = setMode(command, store, { pinned });
      logger?.warn?.('iam.mode.changed', { from, mode });
      return mode;
    },
  };
}
