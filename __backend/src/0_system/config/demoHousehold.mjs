import path from 'node:path';
import { readFile } from '../utils/FileIO.mjs';

const MARKER_NAME = 'demo-seed.marker';
const MARKER_VALUE = 'dayside-demo-seed-v1';
/** Which demo household this is. Made with it and moved with it, so a retake always brings another one. */
export const DEMO_ID_FILE = 'system/demo-seed/household-id';

/**
 * Whether this data folder is the made-up demo household. Only the demo
 * template carries the marker; the demo generator refuses to run without it
 * too. A missing, unreadable or different marker means a real household.
 */
export function isDemoHousehold(dataDir) {
  if (!dataDir) return false;
  return readFile(path.join(dataDir, MARKER_NAME))?.trim() === MARKER_VALUE;
}

/** The random id of this demo household. Null for every other household, and for a demo that has none yet. */
export function demoHouseholdId(dataDir) {
  if (!isDemoHousehold(dataDir)) return null;
  const id = readFile(path.join(dataDir, DEMO_ID_FILE))?.trim();
  return /^[0-9a-f]{32}$/.test(id ?? '') ? id : null;
}
