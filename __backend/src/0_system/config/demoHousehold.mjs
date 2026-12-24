import path from 'node:path';
import { readFile } from '../utils/FileIO.mjs';

const MARKER_NAME = 'demo-seed.marker';
const MARKER_VALUE = 'dayside-demo-seed-v1';

/**
 * Whether this data folder is the made-up demo household. Only the demo
 * template carries the marker; the demo generator refuses to run without it
 * too. A missing, unreadable or different marker means a real household.
 */
export function isDemoHousehold(dataDir) {
  if (!dataDir) return false;
  return readFile(path.join(dataDir, MARKER_NAME))?.trim() === MARKER_VALUE;
}
