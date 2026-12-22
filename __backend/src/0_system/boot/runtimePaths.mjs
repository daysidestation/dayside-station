import path from 'node:path';
import { fileExists } from '#system/utils/FileIO.mjs';

export function backendModulePaths(moduleUrl) {
  const backendRoot = path.join(path.dirname(new URL(moduleUrl).pathname), '..', '..');
  return { backendRoot, envFile: path.join(backendRoot, '..', '.env'), repoRoot: path.join(backendRoot, '..') };
}

/** The file that marks a data directory as a shadow copy, relative to that directory. */
export const SHADOW_MARKER = path.join('system', 'config', 'shadow.yml');

/** The file only the demo template carries (__docs/configuration/demo). */
export const isDemoHousehold = (dataDir) => fileExists(path.join(dataDir, 'demo-seed.marker'));

/**
 * Where the server reads its data. `DAYSIDE_BASE_PATH` (or the container's
 * own tree) is the household's data: `dataRoot: 'household'`. Only outside a
 * container, with no base path, does `DAYSIDE_DATA_PATH` name the data
 * directory itself; it is a shadow tree, `dataRoot: 'shadow'`, only when that
 * directory also holds `system/config/shadow.yml`. The live tests require
 * 'shadow' before they write anything. Decided once, at boot.
 */
export function resolveRuntimeDataPaths({ isDocker = fileExists('/.dockerenv'), basePath, dataPath } = {}) {
  let baseDir = null;
  let dataDir = null;
  let dataRoot = 'household';
  if (isDocker) {
    baseDir = '/usr/src/app';
  } else if (basePath) {
    baseDir = basePath;
  } else if (dataPath) {
    dataDir = path.resolve(dataPath);
    baseDir = path.dirname(dataDir);
    if (fileExists(path.join(dataDir, SHADOW_MARKER))) dataRoot = 'shadow';
  }
  if (!baseDir) return { isDocker, baseDir: null, dataRoot: null };
  dataDir = dataDir ?? path.join(baseDir, 'data');
  const configDir = path.join(dataDir, 'system', 'config');
  let source = 'env';
  if (isDocker) source = 'docker';
  else if (!basePath && dataPath) source = 'data-path';
  return {
    isDocker,
    baseDir,
    dataDir,
    dataRoot,
    configDir,
    configPaths: { configDir, dataDir, dataRoot, source },
    configExists: fileExists(path.join(configDir, 'system.yml')) || fileExists(path.join(configDir, 'app.yml')),
  };
}

export const runtimeLogDirectory = (mediaDir) => path.join(mediaDir, 'logs');
