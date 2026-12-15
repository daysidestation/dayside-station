// Where a household's device files live. They describe one household, so they stay out of
// the repo: $DAYSIDE_ANDROID_DEVICES, else $DAYSIDE_BASE_PATH/data/household/android.
// The repo's devices/ holds only _example.yml. The Gradle build reads the same place
// (DeviceCatalog.devicesDir).
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function devicesDir(env = process.env) {
  if (env.DAYSIDE_ANDROID_DEVICES?.trim()) return env.DAYSIDE_ANDROID_DEVICES.trim();
  if (env.DAYSIDE_BASE_PATH?.trim()) return join(env.DAYSIDE_BASE_PATH.trim(), 'data/household/android');
  throw new Error('no device files: set DAYSIDE_BASE_PATH (device files in data/household/android) '
    + 'or DAYSIDE_ANDROID_DEVICES; devices/_example.yml is the template');
}

/** The folder, or null when none is configured or it is missing (a clone without household data). */
export function devicesDirIfPresent(env = process.env) {
  try { const d = devicesDir(env); return existsSync(d) ? d : null; } catch { return null; }
}
