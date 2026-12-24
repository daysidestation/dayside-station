/**
 * Puts a prepared household in the place of the demo's current one.
 *
 * The data folder is a mount, so it cannot be renamed. What it holds is moved
 * one entry at a time instead, while no server runs, and a note in
 * `.demo-retake/swap.json` says how far to go. After a stop at any point the
 * next start reads the note and finishes, or puts everything back.
 *
 *   .demo-retake/<id>/retake.json   says that a retake made this folder
 *   .demo-retake/<id>/new/          the prepared household, until it is moved in
 *   .demo-retake/<id>/old/          the household it replaced
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import yaml from 'js-yaml';
import { DEMO_ID_FILE, demoHouseholdId } from '../../../__backend/src/0_system/config/demoHousehold.mjs';
import { syncDirectory, writeBinaryAtomic } from '../../../__backend/src/0_system/utils/FileIO.mjs';
import { acquireExclusiveFileLock } from '../../../__backend/src/0_system/utils/exclusiveFileLock.mjs';

const MARKER = 'demo-seed.marker';
const MARKER_TEXT = 'dayside-demo-seed-v1\n';
const ROOM = '.demo-retake';
const SEED_LOCK = 'demo-seed.lock';
export const REFRESH_LOCK = 'refresh.lock';
/** The same in every demo household, or in use while one is exchanged. */
const STAYS = new Set([ROOM, MARKER, SEED_LOCK]);
const MADE_BY = 'dayside-demo-retake-v1';
const RETAKE_ID = /^\d{8}T\d{6}-[0-9a-f]{8}$/;
/** A retake whose command died before stopping the server is dropped after this. */
const WAITS_MS = 10 * 60_000;

/** Something the person can read and act on. Nothing has been changed. */
export class Refusal extends Error {}

export const readYaml = (file) => yaml.load(fs.readFileSync(file, 'utf8'), { schema: yaml.JSON_SCHEMA });
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const save = (file, text) => writeBinaryAtomic(file, Buffer.from(text), { durable: true, mode: 0o600 });
const isThere = (file) => Boolean(fs.lstatSync(file, { throwIfNoEntry: false }));

/** The demo's data folder by its real path. Refuses every other folder. */
export function openDemo(folder) {
  let dataDir;
  try { dataDir = fs.realpathSync(folder); } catch { throw new Refusal(`There is no data folder at ${folder}.`); }
  const marker = path.join(dataDir, MARKER);
  if (!fs.lstatSync(marker, { throwIfNoEntry: false })?.isFile() || fs.readFileSync(marker, 'utf8') !== MARKER_TEXT) {
    throw new Refusal(`${dataDir} is not the demo household: its ${MARKER} is missing or different.`);
  }
  const room = path.join(dataDir, ROOM);
  if (isThere(room) && !fs.lstatSync(room).isDirectory()) throw new Refusal(`${room} is not a folder of ours.`);
  fs.mkdirSync(room, { recursive: true, mode: 0o700 });
  return { dataDir, room, note: path.join(room, 'swap.json') };
}

/** Gives a demo household its id, unless it has one. The server tells its pages apart by it. */
export function giveId(dataDir) {
  if (demoHouseholdId(dataDir)) return;
  fs.mkdirSync(path.join(dataDir, path.dirname(DEMO_ID_FILE)), { recursive: true });
  save(path.join(dataDir, DEMO_ID_FILE), randomBytes(16).toString('hex'));
}

/** The media folder by its real path. Refuses one with a link out of it, because generated files are written there. */
export function openMedia(folder, { dataDir }) {
  fs.mkdirSync(folder, { recursive: true });
  const mediaDir = fs.realpathSync(folder);
  const within = (inner, outer) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
  if (within(mediaDir, dataDir) || within(dataDir, mediaDir)) throw new Refusal('The media folder and the data folder have to be apart.');
  for (const entry of fs.readdirSync(mediaDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isSymbolicLink()) continue;
    const link = path.join(entry.parentPath, entry.name);
    let target = null;
    try { target = fs.realpathSync(link); } catch { /* it leads nowhere */ }
    if (!target || !within(target, mediaDir)) throw new Refusal(`${link} leads out of the media folder.`);
  }
  return mediaDir;
}

/** Holds a lock file, waiting for it at most `waitMs`. Null when somebody else keeps it. */
export async function holdLock(file, waitMs = 0) {
  for (const until = Date.now() + waitMs; ;) {
    try { return await acquireExclusiveFileLock(file); } catch (error) {
      if (error.code !== 'FILE_LOCK_HELD') throw error;
      if (Date.now() >= until) return null;
    }
    await delay(200);
  }
}

// ---- programs of the demo -------------------------------------------------

function commandOf(pid) {
  if (!fs.existsSync('/proc/self/cmdline')) return spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
  try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim(); } catch { return ''; }
}

/** The process a pid file names, if it still is the program we think it is. */
export function runningProgram(pidFile, words) {
  let pid;
  try { pid = Number(fs.readFileSync(pidFile, 'utf8')); } catch { return null; }
  return Number.isInteger(pid) && pid > 1 && commandOf(pid).includes(words) ? { pid, words } : null;
}

/** Asks a program to stop, gives it time to save, then ends it. */
export async function stopProgram({ pid, words }, graceMs) {
  const runs = () => commandOf(pid).includes(words);
  for (const [signal, waitMs] of [['SIGTERM', graceMs], ['SIGKILL', 5000]]) {
    try { process.kill(pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    for (const until = Date.now() + waitMs; Date.now() < until;) {
      if (!runs()) return;
      await delay(100);
    }
  }
  throw new Error(`Process ${pid} does not stop.`);
}

// ---- a retake's own folder ------------------------------------------------

/** A new folder for one retake. */
export function newRetake({ room }, { id, moment }) {
  const folder = path.join(room, id);
  fs.mkdirSync(folder, { mode: 0o700 });
  save(path.join(folder, 'retake.json'), JSON.stringify({ made: MADE_BY, id, moment }));
  return { id, folder, household: path.join(folder, 'new') };
}

/** Whether a folder is one a retake made. Only those are ever removed. */
function isOurs(room, id) {
  const folder = path.join(room, id);
  if (!RETAKE_ID.test(id) || !fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return false;
  try { const made = readJson(path.join(folder, 'retake.json')); return made.made === MADE_BY && made.id === id; } catch { return false; }
}

/** Removes the folders of earlier retakes, except the latest one that was used: it holds the previous household. */
export function tidy({ room, note }) {
  if (isThere(note)) return;
  const ours = fs.readdirSync(room).filter((id) => isOurs(room, id)).sort();
  const keep = ours.findLast((id) => isThere(path.join(room, id, 'done.json')));
  for (const id of ours) if (id !== keep) fs.rmSync(path.join(room, id), { recursive: true });
}

export const announce = ({ note }, id, at = Date.now()) => save(note, JSON.stringify({ id, at, step: 'ready' }));

/** Drops a retake that has not begun to move anything. */
export function cancel({ note, room }) {
  if (!isThere(note)) return;
  const { id } = readJson(note);
  fs.renameSync(note, path.join(isOurs(room, id) ? path.join(room, id) : room, 'cancelled.json'));
}

/** Whether a retake is about to be moved in, or was stopped on the way. */
export function isPending(demo) {
  if (!isThere(demo.note)) return false;
  const { step, at } = readJson(demo.note);
  if (step === 'ready' && Date.now() - at > WAITS_MS) { cancel(demo); return false; }
  return true;
}

// ---- what a retake keeps --------------------------------------------------

/** A file of this household, or null. Never one that a link leads to elsewhere. */
function ownFile(dataDir, name) {
  const file = path.join(dataDir, name);
  if (!isThere(file)) return null;
  if (fs.realpathSync(file) !== file || !fs.lstatSync(file).isFile()) throw new Error(`${name} is a link or not a file.`);
  return file;
}
const ownYaml = (dataDir, name) => { const file = ownFile(dataDir, name); return file && readYaml(file); };

const AUTH = 'system/config/auth.yml';
const SYSTEM = 'system/config/system.yml';
const localSettings = (dataDir) => fs.readdirSync(path.join(dataDir, 'system/config')).filter((name) => /^system-local\.[^/]+\.yml$/.test(name)).map((name) => `system/config/${name}`);

/** Accounts of the newer kind are spread over several files that this does not carry over. */
export function checkAccounts({ dataDir }) {
  if (ownYaml(dataDir, AUTH)?.iam || isThere(path.join(dataDir, 'system/auth/home-registry.yml'))) {
    throw new Refusal('This demo uses household sign-in with separate accounts. A retake cannot keep those yet.');
  }
}

/** Every recording folder the station's settings name. */
export const recordingRoots = ({ dataDir }) => [SYSTEM, ...localSettings(dataDir)]
  .map((name) => ownYaml(dataDir, name)?.recording?.root).filter(Boolean);

/** The operator's account and sign-ins, the sign-in rules, and the station's own recording settings. Nobody else's sessions. */
function carryOver(dataDir, next) {
  const write = (name, value) => save(path.join(next, name), yaml.dump(value));
  const operator = readYaml(path.join(next, 'household/household.yml')).head;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(operator)) throw new Error('The household has no head.');

  const login = ownYaml(dataDir, `users/${operator}/account/login.yml`) ?? ownYaml(dataDir, `users/${operator}/auth/login.yml`);
  if (login?.password_hash) {
    write(`users/${operator}/account/login.yml`, { password_hash: login.password_hash, invite_token: null, invited_by: null, invited_at: null, last_login: login.last_login ?? null });
  }
  for (const name of [AUTH, ...localSettings(dataDir)]) {
    const file = ownFile(dataDir, name);
    if (file) save(path.join(next, name), fs.readFileSync(file));
  }
  const { sessions } = ownYaml(dataDir, 'system/state/auth-sessions.yml') ?? ownYaml(dataDir, 'system/auth/sessions.yml') ?? {};
  write('system/state/auth-sessions.yml', { sessions: (Array.isArray(sessions) ? sessions : []).filter((row) => row?.username === operator) });
  const recording = ownYaml(dataDir, SYSTEM)?.recording;
  if (recording) write(SYSTEM, { ...readYaml(path.join(next, SYSTEM)), recording });
}

// ---- moving in ------------------------------------------------------------

const contentsOf = (folder) => fs.readdirSync(folder).filter((name) => !STAYS.has(name));

/** Moves an entry to its place in the data. Whatever was written there while the household was away goes aside. */
function settle(from, place, folder, rename) {
  if (isThere(place)) {
    fs.mkdirSync(path.join(folder, 'stray'), { recursive: true });
    rename(place, path.join(folder, 'stray', `${path.basename(place)}-${Date.now()}`));
  }
  rename(from, place);
}

/**
 * Moves the old household out, then the new one in. A name still in place is the
 * old one until `old/` has it, so this can be run again from wherever it stopped.
 */
function moveIn(dataDir, folder, { out, into }, rename) {
  const [old, next] = [path.join(folder, 'old'), path.join(folder, 'new')];
  fs.mkdirSync(old, { recursive: true });
  for (const name of out) if (!isThere(path.join(old, name))) rename(path.join(dataDir, name), path.join(old, name));
  for (const name of into) if (isThere(path.join(next, name))) settle(path.join(next, name), path.join(dataDir, name), folder, rename);
  for (const each of [dataDir, old, next]) syncDirectory(each);
}

function moveBack(dataDir, folder, { out, into }, rename) {
  const [old, next] = [path.join(folder, 'old'), path.join(folder, 'new')];
  const allOut = out.every((name) => isThere(path.join(old, name)));
  for (const name of into) if (allOut && !isThere(path.join(next, name)) && isThere(path.join(dataDir, name))) rename(path.join(dataDir, name), path.join(next, name));
  for (const name of out) if (isThere(path.join(old, name))) settle(path.join(old, name), path.join(dataDir, name), folder, rename);
  for (const each of [dataDir, old, next]) syncDirectory(each);
}

/**
 * Runs before every start of the server, when no server is running. Moves a
 * prepared household in, or finishes one that was stopped half way. Gives the
 * retake's id, or null when there was nothing to do or it was called off. An
 * error means that the folder may be half moved: no server may start on it.
 */
export async function finishRetake(folder, { runDir, helpers = [], lockWaitMs = 120_000, rename = fs.renameSync, log = console.error }) {
  const demo = openDemo(folder);
  if (!isPending(demo)) return null;
  const { dataDir, room, note } = demo;
  let plan = readJson(note);
  const locks = [];
  try {
    // The 15-minute refresh holds the first of these, and the generator the second.
    for (const file of [path.join(room, REFRESH_LOCK), path.join(dataDir, SEED_LOCK)]) {
      const lock = await holdLock(file, lockWaitMs);
      if (!lock) throw new Error('The demo generator is still writing.');
      locks.push(lock);
    }
    if (!isPending(demo)) return null; // another start has just done it
    plan = readJson(note);
    if (!isOurs(room, plan.id)) throw new Error(`${note} names a folder that no retake made.`);
    const own = path.join(room, plan.id);
    for (const helper of helpers) {
      const program = runningProgram(path.join(runDir, `${helper}.pid`), helper);
      if (program) await stopProgram(program, 2000);
    }
    if (plan.step === 'ready') {
      carryOver(dataDir, path.join(own, 'new'));
      plan = { ...plan, step: 'moving', out: contentsOf(dataDir), into: contentsOf(path.join(own, 'new')) };
      save(note, JSON.stringify(plan));
    }
    try { moveIn(dataDir, own, plan, rename); } catch (error) {
      moveBack(dataDir, own, plan, rename);
      plan = { ...plan, step: 'ready' };
      throw error;
    }
    fs.renameSync(note, path.join(own, 'done.json'));
    syncDirectory(room);
    return plan.id;
  } catch (error) {
    if (plan.step !== 'ready') throw error;
    log(`[Demo] The retake was called off and the demo is as it was: ${error.message}`);
    cancel(demo);
    return null;
  } finally { for (const lock of locks) await lock.release(); }
}
