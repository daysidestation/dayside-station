import path from 'node:path';
import { loadYaml, readDirectory } from '#system/utils/FileIO.mjs';

/** Where setup builds a household before moving it into place. */
export const SETUP_WORK_DIR = '.setup';
/** Written once the folder was seen empty; the household folders that follow are setup's own. */
export const SETUP_MARKER = path.join(SETUP_WORK_DIR, 'publishing.yml');

const only = (names, allowed) => names.every(name => allowed.includes(name));

/**
 * True only for a data folder that holds nothing but a setup code and an
 * unfinished setup's own files. Anything else (a missing folder, a restored or
 * damaged household, a single unknown file, a read error) is false, and the
 * server starts the ordinary way with its ordinary errors.
 */
export function isEmptyInstall(dataDir) {
  try {
    const top = readDirectory(dataDir);
    const work = top.includes(SETUP_WORK_DIR) ? readDirectory(path.join(dataDir, SETUP_WORK_DIR)) : [];
    const publishing = work.includes(path.basename(SETUP_MARKER));
    if (!only(top, ['.DS_Store', SETUP_WORK_DIR, 'system', ...(publishing ? ['users', 'household'] : [])])) return false;
    if (!top.includes('system')) return true;
    const system = readDirectory(path.join(dataDir, 'system'));
    if (!only(system, ['.DS_Store', 'auth'])) return false;
    return !system.includes('auth') || only(readDirectory(path.join(dataDir, 'system', 'auth')), ['.DS_Store', 'setup-claim.yml']);
  } catch {
    return false;
  }
}

/** The time zone the new household chose, or null. */
export function readHouseholdTimezone(dataDir) {
  return loadYaml(path.join(dataDir, 'system', 'config', 'system'))?.timezone ?? null;
}
