/**
 * How the last start of the demo household went (tools/config/demo-moments.mjs).
 *
 * The command writes this record as it goes, and the server only reads it. It
 * lies in the retake folder, because that is the one place that stays through
 * all of a start: the rest of the data folder is exchanged, the server is
 * stopped, and the container itself may be replaced.
 *
 * The record alone is not believed. A command that was killed cannot say so,
 * so a start counts as running only while its process runs, and as done once
 * the retake folder says that the new household moved in.
 */
import path from 'node:path';
import { fileExists, getLinkStatsIfPresent, readBinaryFromPath, readFile, writeBinaryAtomic } from './FileIO.mjs';
import { commandOf } from './processCommand.mjs';

/** The folder inside the data folder that every retake leaves in place. */
export const DEMO_ROOM = '.demo-retake';
const RECORD = path.join(DEMO_ROOM, 'last-start.json');
/** Which moment a household was made for. It lies inside the household and moves with it. */
export const DEMO_MOMENT_FILE = 'system/demo-seed/moment.json';
/** Which filmed scenes were begun in this household. A new household has none, so setting a scene again clears it. */
const PLAYED_SCENES_FILE = 'system/demo-seed/played-scenes.json';

function readJson(file) {
  try { return JSON.parse(readFile(file)); } catch { return null; }
}

export function saveDemoStart(dataDir, record) {
  writeBinaryAtomic(path.join(dataDir, RECORD), Buffer.from(JSON.stringify(record)), { mode: 0o600 });
}

const isRunning = ({ pid }) => Number.isInteger(pid) && pid > 1 && /demo-moments\.mjs .*\bstart\b/.test(commandOf(pid));

function outcomeOf(dataDir, record) {
  const room = path.join(dataDir, DEMO_ROOM);
  if (['making', 'restarting'].includes(record.step) && isRunning(record)) return { state: record.step };
  if (record.step === 'ready' || (record.retake && fileExists(path.join(room, record.retake, 'done.json')))) {
    return { state: 'ready', next: record.next };
  }
  const waiting = record.retake && readJson(path.join(room, 'swap.json'))?.id === record.retake;
  return { state: 'off', reason: record.reason ?? (waiting
    ? 'The start was stopped half way. If the demo restarts soon, the new household still moves in.'
    : 'The start was stopped before it was finished.') };
}

/**
 * The last start: `{ id, pid, moment, title, startedAt, endedAt, state }`, or null.
 * `state` is `making`, `restarting`, `ready` (with `next`) or `off` (with
 * `reason`; the demo is as it was).
 */
export function readDemoStart(dataDir) {
  const record = readJson(path.join(dataDir, RECORD));
  if (!record?.id) return null;
  const { id, pid, moment, title, startedAt, endedAt = null } = record;
  return { id, pid, moment, title, startedAt, endedAt, ...outcomeOf(dataDir, record) };
}

/** The moment this household was started from. Null for one that no retake made. */
export const currentDemoMoment = (dataDir) => readJson(path.join(dataDir, DEMO_MOMENT_FILE))?.moment ?? null;

/** The scenes begun in this household: `has(id)` and `add(id)`. A restart of the server does not forget them. */
export function playedScenes(dataDir) {
  const file = path.join(dataDir, PLAYED_SCENES_FILE);
  function load() {
    const stat = getLinkStatsIfPresent(file);
    if (!stat) return new Set();
    if (!stat.isFile()) throw new Error('Expected a regular played-scenes file');
    const ids = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readBinaryFromPath(file)));
    if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) throw new Error('Invalid played scene history');
    return new Set(ids);
  }
  // Display is best effort. Refresh strictly before any write so a damaged
  // history cannot turn into a new, empty one.
  let played;
  try { played = load(); } catch { played = new Set(); }
  return {
    has: (id) => played.has(id),
    add(id) {
      const current = load();
      if (!current.has(id)) {
        current.add(id);
        writeBinaryAtomic(file, Buffer.from(JSON.stringify([...current])));
      }
      played = current;
    },
  };
}
