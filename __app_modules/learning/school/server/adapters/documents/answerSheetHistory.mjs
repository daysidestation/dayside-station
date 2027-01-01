import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ensureDir, getLinkStatsIfPresent, loadYamlForUpdate } from '#system/utils/FileIO.mjs';
import { acquireExclusiveFileLock } from '#system/utils/exclusiveFileLock.mjs';
import { InfrastructureError } from '#system/utils/errors/index.mjs';
import { readSchoolRecord } from '../persistence/readSchoolRecord.mjs';

const writers = new Map();

// The server and CLI each construct their own stores. Lock the whole card
// directory because selecting a new card or sealing a rollover reads more
// than one card. Held scans have a separate lock. Injected in-memory I/O
// never acquires a real file or creates the named test directory.
export function answerSheetHistory(directory, io, label, validate) {
  const lockFile = path.resolve(directory, '.writer.lock');
  let snapshots;
  const invalid = () => new InfrastructureError(`Invalid ${label}. Restore a verified copy.`, {
    code: 'YAML_WRONG_SHAPE',
  });

  function read(file) {
    return readSchoolRecord(label, () => {
      const valid = value => validate(value, file, { writing: Boolean(snapshots) });
      if (io.load) {
        const value = io.load(file);
        if (value == null) return null;
        if (!valid(value)) throw invalid();
        return structuredClone(value);
      }
      // Both the CLI and the scanner use the exact .yml name. A second
      // spelling could own these rows or already hold the scan fingerprint.
      if (getLinkStatsIfPresent(file.replace(/\.yml$/, '.yaml'))) throw invalid();
      const entry = loadYamlForUpdate(file, valid);
      if (!entry.found) return null;
      // Atomic rename would detach a readable link from its target.
      if (snapshots && !getLinkStatsIfPresent(file)?.isFile()) throw invalid();
      return entry.value;
    });
  }

  async function mutate(task) {
    let lock;
    try {
      if (!io.load) {
        ensureDir(directory);
        lock = await acquireExclusiveFileLock(lockFile);
      }
      snapshots = new Map();
      return await task();
    } finally {
      snapshots = null;
      await lock?.release();
    }
  }

  return {
    enqueue(task) {
      const previous = writers.get(lockFile) ?? Promise.resolve();
      const operation = previous.then(() => mutate(task));
      const finished = () => { if (writers.get(lockFile) === next) writers.delete(lockFile); };
      const next = operation.then(finished, finished);
      writers.set(lockFile, next);
      return operation;
    },
    load(file) {
      const value = read(file);
      if (!snapshots) return value ?? [];
      snapshots.set(file, value);
      return structuredClone(value ?? []);
    },
    beforeSave(file, records) {
      if (!validate(records, file, { writing: true })) throw invalid();
      if (!snapshots?.has(file) || !isDeepStrictEqual(snapshots.get(file), read(file))) {
        throw new InfrastructureError(`Concurrent change to ${label}. Reload before retrying.`, {
          code: 'ANSWER_SHEET_STALE',
        });
      }
    },
  };
}
