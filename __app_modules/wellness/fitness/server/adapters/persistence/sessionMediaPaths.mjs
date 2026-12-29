import path from 'node:path';
import { InfrastructureError } from '#system/utils/errors/index.mjs';

/**
 * Where a session's camera frames and their manifest are kept. A session ID is
 * a start time, so two households can hold the same one: the household is part
 * of the key.
 *
 *   {mediaRoot}/fitness/households/{household}/sessions/{date}/{id}/screenshots/
 *   {mediaRoot}/fitness/households/{household}/sessions/{date}/{id}/snapshots.yml
 *   {mediaRoot}/fitness/households/{household}/_trash/{date}/{id}/
 */
export function sessionMediaPaths(mediaRoot, householdId, date, id) {
  const household = String(householdId ?? '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(household)) {
    throw new InfrastructureError('Household id cannot be used as a folder name', { code: 'INVALID_HOUSEHOLD_ID' });
  }
  const relative = `fitness/households/${household}`;
  return {
    ...mediaFolder(mediaRoot, `${relative}/sessions/${date}/${id}`),
    trashDir: path.join(mediaRoot, relative, '_trash', date, id),
  };
}

/** The shared folder older versions wrote to, keyed by date and ID only. Nothing new is written there. */
export function legacySessionMediaPaths(mediaRoot, date, id) {
  return mediaFolder(mediaRoot, `fitness/sessions/${date}/${id}`);
}

function mediaFolder(mediaRoot, relative) {
  const mediaDir = path.join(mediaRoot, relative);
  return {
    mediaDir,
    screenshotsDir: path.join(mediaDir, 'screenshots'),
    screenshotsRelativeBase: `${relative}/screenshots`,
    snapshotsFilePath: path.join(mediaDir, 'snapshots'),
  };
}
