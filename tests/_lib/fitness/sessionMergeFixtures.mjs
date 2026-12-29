// Synthetic fixtures for the session merge and strength-run tests. Temp dirs only.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { SessionService } from '../../../__app_modules/wellness/fitness/server/application/services/SessionService.mjs';
import { YamlSessionDatastore } from '../../../__app_modules/wellness/fitness/server/adapters/persistence/YamlSessionDatastore.mjs';
import { saveYaml, loadYamlSafe } from '#system/utils/FileIO.mjs';

export const HH = 'test-house';
export const TZ = 'UTC';
export const DATE = '2026-10-10';
export const SRC = '20261010020000';
export const TGT = '20261010021500';
export const at = (clock) => Date.parse(`${DATE}T${clock}Z`);
// Five minutes after the later session ended: inside the merge window for both.
export const NOW = at('02:30:00');

export function sessionRecord(id, startClock, endClock, overrides = {}) {
  const seconds = Math.round((at(endClock) - at(startClock)) / 1000);
  return {
    version: 3,
    sessionId: id,
    session: { id, date: DATE, start: `${DATE} ${startClock}`, end: `${DATE} ${endClock}`, duration_seconds: seconds },
    timezone: TZ,
    participants: { [`rider-${id.slice(-4)}`]: { display_name: `Rider ${id.slice(-4)}`, is_primary: true } },
    timeline: {
      interval_seconds: 5, tick_count: 3, encoding: 'rle',
      series: { [`rider-${id.slice(-4)}:hr`]: '[[120,3]]' },
      events: [{ type: 'session_start', timestamp: at(startClock) }],
    },
    ...overrides,
  };
}

export const strengthRun = (workoutId, completedAt, setsCompleted = 2) => ({
  workoutId, title: `Workout ${workoutId}`, completedAt, setsCompleted, setsPlanned: 4,
  groups: [{ index: 0, kind: 'sets', exercises: [{ slug: 'goblet-squat', setsCompleted, setsPlanned: 4 }] }],
});

/** A real YAML store and service over a temp directory, with save and delete counted. */
export function makeHarness({ now = () => NOW } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitness-merge-'));
  const warnings = [];
  const logger = { warn: (event, data) => warnings.push({ event, data }), info() {}, debug() {}, error() {} };
  const store = new YamlSessionDatastore({
    configService: { getHouseholdPath: (p) => path.join(tmpDir, 'data', p) },
    mediaRoot: path.join(tmpDir, 'media'),
    logger,
  });
  const calls = { save: 0, delete: 0 };
  const realSave = store.save.bind(store);
  const realDelete = store.delete.bind(store);
  store.save = (...args) => { calls.save += 1; return realSave(...args); };
  store.delete = (...args) => { calls.delete += 1; return realDelete(...args); };
  const service = new SessionService({ sessionStore: store, defaultHouseholdId: HH, logger, now });
  const paths = (id) => store.getStoragePaths(id, HH);

  return {
    tmpDir, store, service, calls, warnings, paths,
    seed(record) { saveYaml(paths(record.sessionId).sessionFilePath, record); },
    /** Write frame files and their manifest for a session. `frames`: { filename: text }. */
    seedFrames(id, frames, { role = 'camera', startAt = at('02:00:00') } = {}) {
      const p = paths(id);
      fs.mkdirSync(p.screenshotsDir, { recursive: true });
      const captures = Object.entries(frames).map(([filename, text], index) => {
        fs.writeFileSync(path.join(p.screenshotsDir, filename), text);
        return {
          index, filename, path: `${p.screenshotsRelativeBase}/${filename}`,
          timestamp: startAt + index * 1000, size: Buffer.byteLength(text), role,
        };
      });
      saveYaml(p.snapshotsFilePath, { updatedAt: startAt, captures });
      return captures;
    },
    onDisk: (id) => loadYamlSafe(paths(id).sessionFilePath),
    manifest: (id) => loadYamlSafe(paths(id).snapshotsFilePath),
    recordBytes: (id) => fs.readFileSync(`${paths(id).sessionFilePath}.yml`, 'utf8'),
    frameFiles: (id) => (fs.existsSync(paths(id).screenshotsDir) ? fs.readdirSync(paths(id).screenshotsDir).sort() : null),
    readFrame: (id, filename) => fs.readFileSync(path.join(paths(id).screenshotsDir, filename), 'utf8'),
    mediaDirExists: (id) => fs.existsSync(path.dirname(paths(id).screenshotsDir)),
    cleanup() { fs.rmSync(tmpDir, { recursive: true, force: true }); },
  };
}
